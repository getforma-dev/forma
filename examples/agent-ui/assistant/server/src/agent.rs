//! The assistant, by rules: it looks after what a person pays for every month.
//!
//! | The person | The agent |
//! |---|---|
//! | presses **Cancel**, or says `cancel the gym` | Asks first, because it cannot be undone, and cancels in the run that brings a yes |
//! | presses **Pause**, or says `pause the gym` | Asks until which day, and why, and asks again when it cannot take the day |
//! | says `what does a year cost` | Writes a second screen piece by piece, while the first one stays |
//! | says `check the prices` | Takes its time, and then says what it found |

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::basic::{self, Button, ButtonVariant, Column, List, Row, RowAlign, Text};
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::typed::{path, Accessibility, Event, Live};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::rfc3339;
use forma_ag_ui::types::{Interrupt, ResumeEntry, ResumeEntryStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::Assistant;

/// What a model is told that this application is for, when a model writes the second screen.
#[cfg(feature = "model")]
pub(crate) const ABOUT: &str = "You help a person look after their monthly subscriptions. When they ask what a year costs, draw a short summary: a List with a line for each of the subscriptions, what all of them cost, and a Button that says Done, with the event year_done. The names and the sums are placed for you. The page has its title already, so begin headings with ##.";

/// What a thread remembers: the subscriptions.
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct Plans {
    plans: Vec<Plan>,
    /// The question that was answered last. Its answer can come a second time, and is then not acted on again.
    answered: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct Plan {
    name: String,
    cents: u64,
    /// The day until which it was paused, or nothing. It stays here when that day has come, and then says nothing.
    paused: String,
}

/// The longest pause, in days.
const YEAR: u64 = 365;
const REASONS: [&str; 3] = ["I am away", "It costs too much", "I do not use it"];

impl Default for Plans {
    fn default() -> Self {
        let plans = [("Gym", 29_00), ("Films", 13_99), ("Music", 10_99), ("News", 8_00), ("Cloud storage", 2_99)];
        let plans = plans.map(|(name, cents)| Plan { name: name.into(), cents, paused: String::new() }).into();
        Self { plans, answered: String::new() }
    }
}

fn money(cents: u64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

/// The day that is so many days ahead, in UTC, as a form sends a day: `2027-01-14`.
fn day(now: SystemTime, ahead: u64) -> String {
    rfc3339(now + Duration::from_secs(86_400 * ahead)).chars().take(10).collect()
}

/// How many days ahead this day is, if it is one of the next `YEAR`. What is over, or no day at all, is none of them.
fn days_until(now: SystemTime, until: &str) -> Option<u64> {
    (1..=YEAR).find(|&ahead| day(now, ahead) == until)
}

/// What a month costs, without what is paused.
fn month(plans: &Plans, now: SystemTime) -> String {
    money(plans.plans.iter().filter(|plan| days_until(now, &plan.paused).is_none()).map(|plan| plan.cents).sum())
}

/// The first screen: every subscription with its price, or the day until which it is paused, and two buttons.
pub(crate) fn screen(plans: &Plans, now: SystemTime, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let row = |plan: &Plan| {
        let paused = days_until(now, &plan.paused).map(|_| format!("paused until {}", plan.paused));
        let price = paused.unwrap_or_else(|| money(plan.cents));
        let (pause, cancel) = (format!("Pause {}", plan.name), format!("Cancel {}", plan.name));
        json!({ "name": plan.name, "price": price, "pause": pause, "cancel": cancel })
    };
    let rows: Vec<Value> = plans.plans.iter().map(row).collect();
    // The line that an answer changes. Whoever does not see the page hears each new one.
    let sum = Text::new().text(format!("{} subscriptions, {} a month", rows.len(), month(plans, now)));
    let mut surface = Surface::new("plans", catalogs)?;
    surface
        .add("root", Column::new().children(["sum", "rows"]))?
        .add("sum", sum.accessibility(Accessibility::new().live(Live::Polite)))?
        .add("rows", List::new().children(path("/plans").each("row")))?
        .add("row", Row::new().children(["name", "price", "buttons"]).align(RowAlign::Center))?
        .add("name", Text::new().text(path("name")).weight(1))?
        .add("price", Text::new().text(path("price")))?
        // In a row of their own: where a phone has no room for all of it, both go to the next line, and not one alone.
        .add("buttons", Row::new().children(["pause", "cancel"]))?
        .data("/plans", json!(rows))?;
    // The button of a row says which row: its context is bound to the row's own data, and so is the name that a
    // screen reader says, where five buttons with the word "Cancel" would sound the same.
    for (event, word) in [("pause", "Pause"), ("cancel", "Cancel")] {
        let label = format!("{event}_label");
        let action = Event::new(event).context("name", path("name"));
        let button = Button::new().child(&*label).action(action).accessibility(Accessibility::new().label(path(event)));
        surface.add(event, button.variant(ButtonVariant::Borderless))?.add(&label, Text::new().text(word))?;
    }
    Ok(surface)
}

/// A question about one subscription. Which one is kept with it on this server, and the answer acts on that.
fn question(run: &str, reason: &str, name: &str, message: String) -> Interrupt {
    Interrupt {
        id: format!("{run}/{reason}"),
        reason: reason.to_owned(),
        message: Some(message),
        metadata: Some([("name".to_owned(), json!(name))].into()),
        ..Interrupt::default()
    }
}

/// The question with two fields, as a schema. What was `entered` stands in them when it is asked once more.
fn until_when(run: &str, name: &str, now: SystemTime, entered: (&str, Option<&str>)) -> Interrupt {
    // By their names, because "tomorrow" is another day for a person whose calendar is not at UTC.
    let (first, last) = (day(now, 1), day(now, YEAR));
    let why = if entered.0.is_empty() { "" } else { &format!("Only a day from {first} to {last} can be taken. ") };
    let days = format!("From {first} to {last}");
    let schema = json!({
        "type": "object",
        "required": ["day"],
        "properties": {
            "day": { "type": "string", "format": "date", "title": "Until", "description": days, "default": entered.0 },
            "reason": { "enum": REASONS, "title": "Why", "default": entered.1 },
        },
    });
    Interrupt {
        response_schema: serde_json::from_value(schema).ok(),
        ..question(run, "input", name, format!("{why}Pause {name} until which day?"))
    }
}

/// Whether an answer to a question without fields is a yes. By the standard `resolved` only says that it was answered.
/// A page of ours sends it for a yes alone, and nothing with it. Another client can send its no as `resolved` too, with
/// `{"approved": false}`. So with a payload only an `approved` that is true is a yes: this cannot be undone.
pub(crate) fn is_yes(entry: &ResumeEntry) -> bool {
    let agreed = |payload: &Value| payload["approved"] == true;
    entry.status == ResumeEntryStatus::Resolved && entry.payload.as_ref().is_none_or(agreed)
}

/// What the agent does with one request. An answer to what it asked before comes first.
pub(crate) async fn reply(turn: &mut Turn<'_, Assistant>, assistant: &Assistant) -> Result<(), Failed> {
    let now = assistant.now();
    // An answer comes a second time when its page did not hear of the run which took it, as from an older tab. That
    // run may have done its work or not. What it saved says which: when it did, nothing is said or done again, and the
    // page is shown the screen as it is.
    let answer = turn.answers().into_iter().next().cloned();
    if let Some(answer) = answer.filter(|answer| turn.state.answered != answer.interrupt.id) {
        let name = answer.interrupt.metadata.as_ref().and_then(|kept| kept.get("name")?.as_str()).unwrap_or_default();
        let resolved = match answer.interrupt.reason.as_str() {
            "approval" => is_yes(&answer.entry),
            _ => answer.entry.status == ResumeEntryStatus::Resolved,
        };
        let words = match answer.interrupt.reason.as_str() {
            // Also for one that is paused: the pause stays too.
            _ if !resolved => format!("{name} stays as it is."),
            "approval" => {
                turn.state.plans.retain(|plan| plan.name != name);
                format!("{name} is cancelled. You pay {} a month now.", month(&turn.state, now))
            }
            _ => {
                // No form holds what a page sends: the day is any short text, and the reason is one of ours or none.
                let sent = answer.entry.payload.as_ref().unwrap_or(&Value::Null);
                let until = sent["day"].as_str().filter(|day| day.len() <= 10).unwrap_or_default();
                let reason = REASONS.into_iter().find(|&reason| sent["reason"] == reason);
                if days_until(now, until).is_none() {
                    turn.ask([until_when(turn.input.run_id(), name, now, (until, reason))]);
                    return Ok(());
                }
                for plan in turn.state.plans.iter_mut().filter(|plan| plan.name == name) {
                    plan.paused = until.to_owned();
                }
                let why = reason.map(|reason| format!(" The reason: {reason}.")).unwrap_or_default();
                format!("{name} is paused until {until}.{why} You pay {} a month now.", month(&turn.state, now))
            }
        };
        turn.state.answered.clone_from(&answer.interrupt.id);
        turn.show().await?;
        if resolved && turn.shown().surface("year").is_some() {
            turn.remove("year").await?; // its sums are those from before the answer
        }
        turn.say(words).await?;
        // And on: a sentence can come with the answer, from a page that did not know of the question when it was said.
    }

    let said = turn.said().map(str::to_lowercase).unwrap_or_default();
    // A press counts from the surface that has its button. With a model the second screen is a model's, which may
    // raise any name behind any label.
    let pressed = |what: &str, on: &str| turn.pressed(what).filter(|press| press.surface_id == on);
    // By the name that the thread has, and never by what a page sent: a press can name anything.
    let about = |what: &str| {
        let pressed = pressed(what, "plans").map(|press| press.text("name").to_lowercase());
        let words = pressed.or_else(|| said.contains(what).then(|| said.clone()))?;
        Some(turn.state.plans.iter().find(|plan| words.contains(&plan.name.to_lowercase()))?.name.clone())
    };
    if let Some(name) = about("cancel") {
        let message = format!("Cancel {name}? It ends today and cannot be brought back.");
        turn.ask([question(turn.input.run_id(), "approval", &name, message)]);
    } else if let Some(name) = about("pause") {
        turn.ask([until_when(turn.input.run_id(), &name, now, ("", None))]);
    } else if pressed("year_done", "year").is_some() {
        turn.remove("year").await?;
    } else if said.contains("year") {
        year(turn, assistant).await?;
    } else if said.contains("price") {
        // An agent that takes long: nothing is sent while it works.
        for _ in 0..12 {
            assistant.pace.step().await;
        }
        turn.say("No price has changed this month.").await?;
    } else if !said.is_empty() {
        turn.say("I can cancel a subscription, pause one, say what a year costs, or check the prices.").await?;
    }
    Ok(())
}

/// The second screen, which is written while the run is open: the page shows each part as it comes, and the first
/// screen stays. It is the thread's and not the screen's, so a page that is loaded later asks for it.
async fn year(turn: &mut Turn<'_, Assistant>, assistant: &Assistant) -> Result<(), Failed> {
    turn.show().await?; // the first screen, in this run
    let mut page = turn.shown();
    if page.surface("year").is_some() {
        turn.remove("year").await?; // asked a second time: it is written anew
        page = turn.shown();
    }
    let (lines, all) = costs(&turn.state, assistant.now());
    #[cfg(feature = "model")]
    if let Some(model) = &assistant.model {
        // The application places the names and the sums. The model is told the shape of these, and no value. What was
        // said in the thread it does read, also the sentences of this file that name a subscription or a sum.
        let lines: Vec<Value> = lines.iter().map(|(name, year)| json!({ "name": name, "year": year })).collect();
        let placed = json!({ "subscriptions": lines, "all_of_them": all });
        let drawing = forma_a2ui::agent::Drawing::new("year", turn.asked()).with_data(placed);
        return turn.draw(&model.kit, &model.api, &drawing).await;
    }
    for part in parts(&lines, &all) {
        page.check(&part)?;
        turn.write("year", &page, &[part]).await?;
        assistant.pace.step().await;
    }
    // Written to its end: only now can its button be used.
    turn.written("year", &page).await
}

/// What each subscription costs in a year from now, by its name, and what all of them do. Paused it costs nothing.
fn costs(plans: &Plans, now: SystemTime) -> (Vec<(String, String)>, String) {
    let year = |plan: &Plan| plan.cents * 12 * (YEAR - days_until(now, &plan.paused).unwrap_or(0)) / YEAR;
    let lines = plans.plans.iter().map(|plan| (plan.name.clone(), money(year(plan)))).collect();
    (lines, money(plans.plans.iter().map(year).sum()))
}

/// The second screen as the messages of the standard, in the order that shows something early: the surface with its
/// heading, then a line for each subscription, the sum, and the button. A model writes it in the same order.
fn parts(costs: &[(String, String)], all: &str) -> Vec<Value> {
    let line = |id: &str, text: String| json!({ "id": id, "component": "Text", "text": text });
    let ids: Vec<String> = (0..costs.len()).map(|at| format!("line_{at}")).collect();
    let children: Vec<&str> =
        ["title"].into_iter().chain(ids.iter().map(String::as_str)).chain(["sum", "done"]).collect();
    let start = json!({ "surfaceId": "year", "catalogId": basic::CATALOG_ID, "components": [
        { "id": "root", "component": "Column", "children": children },
        line("title", "What a year costs".to_owned()),
    ] });
    let later = |components: Value| json!({ "version": "1.0", "updateComponents": { "surfaceId": "year", "components": components } });
    let lines = costs.iter().zip(&ids).map(|((name, year), id)| later(json!([line(id, format!("{name}: {year}"))])));
    let end = [
        later(json!([line("sum", format!("All of them: {all}"))])),
        later(json!([
            { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": "year_done" } } },
            line("done_label", "Done".to_owned()),
        ])),
    ];
    [json!({ "version": "1.0", "createSurface": start })].into_iter().chain(lines).chain(end).collect()
}
