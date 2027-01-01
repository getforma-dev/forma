//! The assistant, by rules: it looks after what a person pays for every month.
//!
//! | The person | The agent |
//! |---|---|
//! | presses **Cancel**, or says `cancel the gym` | Asks first, because it cannot be undone, and cancels in the run that brings a yes |
//! | says `what does a year cost` | Writes a second screen piece by piece, while the first one stays |
//! | says `check the prices` | Takes its time, and then says what it found |

use std::sync::Arc;

use forma_a2ui::basic::{self, Button, ButtonVariant, Column, List, Row, RowAlign, Text};
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::typed::{path, Accessibility, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::Assistant;

/// What a model is told that this application is for, when a model writes the second screen.
#[cfg(feature = "model")]
pub(crate) const ABOUT: &str = "You help a person look after their monthly subscriptions. When they ask what a year costs, draw a short summary: a List with a line for each of the subscriptions, what all of them cost, and a Button that says Done, with the event year_done. The names and the sums are placed for you. The page has its title already, so begin headings with ##.";

/// What a thread remembers: the subscriptions, and the one that the agent has asked about and not heard of yet.
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct Plans {
    plans: Vec<Plan>,
    asked: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Plan {
    name: String,
    cents: u64,
}

impl Default for Plans {
    fn default() -> Self {
        let plans = [("Gym", 29_00), ("Films", 13_99), ("Music", 10_99), ("News", 8_00), ("Cloud storage", 2_99)];
        let plans = plans.map(|(name, cents)| Plan { name: name.to_owned(), cents });
        Self { plans: plans.into(), asked: None }
    }
}

fn money(cents: u64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

/// The first screen: every subscription with its price and a button.
pub(crate) fn screen(plans: &Plans, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let month: u64 = plans.plans.iter().map(|plan| plan.cents).sum();
    let rows: Vec<Value> = plans
        .plans
        .iter()
        .map(|plan| json!({ "name": plan.name, "price": money(plan.cents), "cancel": format!("Cancel {}", plan.name) }))
        .collect();
    // The button of a row says which row: its context is bound to the row's own data, and so is the name that a
    // screen reader says, where five buttons with the word "Cancel" would sound the same.
    let cancel = Button::new().child("cancel_label").action(Event::new("cancel").context("name", path("name")));
    let named = Accessibility::new().label(path("cancel"));
    let mut surface = Surface::new("plans", catalogs)?;
    surface
        .add("root", Column::new().children(["sum", "rows"]))?
        .add("sum", Text::new().text(format!("{} subscriptions, {} a month", rows.len(), money(month))))?
        .add("rows", List::new().children(path("/plans").each("row")))?
        .add("row", Row::new().children(["name", "price", "cancel"]).align(RowAlign::Center))?
        .add("name", Text::new().text(path("name")).weight(1))?
        .add("price", Text::new().text(path("price")))?
        .add("cancel", cancel.variant(ButtonVariant::Borderless).accessibility(named))?
        .add("cancel_label", Text::new().text("Cancel"))?
        .data("/plans", json!(rows))?;
    Ok(surface)
}

/// What the agent does with one request. An answer to what it asked before comes first.
pub(crate) async fn reply(turn: &mut Turn<'_, Assistant>, assistant: &Assistant) -> Result<(), Failed> {
    // An answer acts on what the thread remembers, so one that comes a second time, as from an older tab, finds
    // nothing asked: the page is shown the screen as it is, and nothing is done twice.
    let answer = turn.input.answers().first().map(|answer| answer.entry.status == ResumeEntryStatus::Resolved);
    if answer.is_some() || !turn.input.repeated_answers().is_empty() {
        let asked = turn.state.asked.take();
        if let (Some(true), Some(name)) = (answer, &asked) {
            turn.state.plans.retain(|plan| &plan.name != name);
        }
        turn.show().await?;
        let month: u64 = turn.state.plans.iter().map(|plan| plan.cents).sum();
        match (answer, asked) {
            (Some(true), Some(name)) => {
                turn.say(format!("{name} is cancelled. You pay {} a month now.", money(month))).await?;
            }
            (Some(false), Some(name)) => turn.say(format!("{name} stays.")).await?,
            _ => {}
        }
        // And on: a sentence can come with the answer, from a page that did not know of the question when it was said.
    }

    let said = turn.said().map(str::to_lowercase).unwrap_or_default();
    let pressed = turn.pressed("cancel").map(|press| press.text("name").to_lowercase());
    // By the name that the thread has, and never by what a page sent: a press can name anything.
    let named = |words: &str| {
        turn.state.plans.iter().find(|plan| words.contains(&plan.name.to_lowercase())).map(|plan| plan.name.clone())
    };
    let cancels =
        pressed.as_deref().and_then(named).or_else(|| said.contains("cancel").then(|| named(&said)).flatten());
    if let Some(name) = cancels {
        // Remembered before it is asked: the run ends with the question, and the next one brings the answer.
        turn.state.asked = Some(name.clone());
        turn.show().await?;
        turn.ask([Interrupt {
            id: format!("{}/cancel", turn.input.run_id()),
            reason: "approval".to_owned(),
            message: Some(format!("Cancel {name}? It ends today and cannot be brought back.")),
            ..Interrupt::default()
        }]);
    } else if turn.pressed("year_done").is_some() {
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
        turn.say("I can cancel a subscription, say what a year costs, or check the prices.").await?;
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
    let (lines, all) = costs(&turn.state);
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

/// What each subscription costs in a year, by its name, and what all of them do.
fn costs(plans: &Plans) -> (Vec<(String, String)>, String) {
    let lines = plans.plans.iter().map(|plan| (plan.name.clone(), money(plan.cents * 12))).collect();
    (lines, money(plans.plans.iter().map(|plan| plan.cents * 12).sum()))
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
