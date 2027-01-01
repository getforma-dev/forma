//! The agent, by rules: it splits a bill. `Bill` is what a thread remembers, `screen` draws it, and `reply` is what
//! the agent does when a person presses the button or says something. Change any of the three and run it again.

use std::sync::Arc;

use forma_a2ui::basic::{
    Button, ButtonVariant, Column, Divider, Slider, Text, TextField, TextFieldVariant, TextVariant,
};
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::typed::{path, Accessibility, Event, Live};
use forma_a2ui::{Catalog, Problem, Surface};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::Agent;

/// What a model is told that this application is for, when a model stands in for the rules.
#[cfg(feature = "model")]
pub const ABOUT: &str = "You help people split a bill between friends. Show the sums on a screen that they can change, and do the arithmetic yourself. The page has its title already, so begin headings with ##.";

/// What a thread remembers: the bill in cents, the tip in percent, and how many people share it. It is the
/// server's, and no page sends it.
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Bill {
    cents: u64,
    tip: u64,
    people: u64,
}

/// The most that the sliders and the rules take.
const MOST_TIP: u64 = 30;
const MOST_PEOPLE: u64 = 12;
const MOST_CENTS: u64 = 100_000_000;

impl Default for Bill {
    fn default() -> Self {
        Self { cents: 84_00, tip: 15, people: 4 }
    }
}

impl Bill {
    fn with_tip(&self) -> u64 {
        self.cents + (self.cents * self.tip + 50) / 100
    }

    /// Rounded up, so that the shares cover the bill.
    fn each(&self) -> u64 {
        self.with_tip().div_ceil(self.people)
    }
}

fn money(cents: u64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

/// The screen for a bill, of components of the Basic Catalog. The fields are bound to the data of the surface,
/// and `send_data_model` has each request say what stands in them.
pub fn screen(bill: &Bill, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let sum =
        format!("{} and {} % tip is {}, between {}", money(bill.cents), bill.tip, money(bill.with_tip()), bill.people);
    let split = Button::new().child("split_label").action(Event::new("split"));
    // `steps` is how many steps there are from one end to the other: here each is one percent, and one person.
    let tip = Slider::new().label("Tip, in percent").min(0).max(MOST_TIP).steps(MOST_TIP);
    let people = Slider::new().label("People").min(1).max(MOST_PEOPLE).steps(MOST_PEOPLE - 1);
    // The line that answers the press. Whoever does not see the page hears each new one.
    let each = Text::new().text(format!("{} each", money(bill.each())));
    let mut surface = Surface::new("bill", catalogs)?;
    surface
        .add("root", Column::new().children(["each", "sum", "line", "amount", "tip", "people", "split"]))?
        .add("each", each.accessibility(Accessibility::new().live(Live::Polite)))?
        .add("sum", Text::new().text(sum).variant(TextVariant::Caption))?
        .add("line", Divider::new())?
        .add("amount", TextField::new().label("The bill").value(path("/amount")).variant(TextFieldVariant::Number))?
        .add("tip", tip.value(path("/tip")))?
        .add("people", people.value(path("/people")))?
        .add("split", split.variant(ButtonVariant::Primary))?
        .add("split_label", Text::new().text("Split it"))?
        .data("/amount", json!(money(bill.cents)))?
        .data("/tip", json!(bill.tip))?
        .data("/people", json!(bill.people))?
        .send_data_model();
    Ok(surface)
}

/// What the agent does with one request. The run ends when this returns.
pub async fn reply(turn: &mut Turn<'_, Agent>) -> Result<(), Failed> {
    let said = turn.said().map(str::to_lowercase);
    let bill = &mut turn.state;
    // What stands in the fields counts, whether the button was pressed or something was said. A person typed it,
    // so each number is held to what a bill can be.
    let field = |name| turn.entered.get("bill", name);
    let amount = field("amount").and_then(Value::as_str).and_then(|text| text.parse().ok());
    bill.cents = amount.map_or(bill.cents, |amount: f64| within(amount * 100.0, 0, MOST_CENTS));
    bill.tip = field("tip").and_then(Value::as_f64).map_or(bill.tip, |tip| within(tip, 0, MOST_TIP));
    bill.people = field("people").and_then(Value::as_f64).map_or(bill.people, |people| within(people, 1, MOST_PEOPLE));
    let heard = said.as_deref().map(|words| hear(bill, words));
    if let Some(Some(told)) = &heard {
        *bill = told.clone();
    }
    let answer =
        format!("{} with the tip, between {}: {} each.", money(bill.with_tip()), bill.people, money(bill.each()));
    // The one way from the state to the page: it saves the bill with the thread, and then sends what changed.
    turn.show().await?;
    match heard {
        Some(Some(_)) => turn.say(answer).await,
        Some(None) => turn.say("Tell me the bill, as in \u{201c}94 for 3 with 20% tip\u{201d}.").await,
        None => Ok(()),
    }
}

/// With a model in place of the rules: it draws the surface `answer` from what was said in this thread, with a press
/// as one more sentence.
#[cfg(feature = "model")]
pub async fn ask(turn: &mut Turn<'_, Agent>, model: &crate::model::Model) -> Result<(), Failed> {
    let asked = turn.asked();
    if asked.is_empty() {
        return Ok(()); // nothing was said or pressed
    }
    // `.with_data(..)` gives the model records of yours. It can show them, and is told no value.
    let drawing = forma_a2ui::agent::Drawing::new("answer", asked);
    turn.draw(&model.kit, &model.api, &drawing).await
}

/// The rules for a sentence: a number before "%" or "percent" is the tip, one after "for" or "between" or before
/// "people" is how many share, and any other number is the bill. Gives the bill that was told, and nothing when there
/// is no number, or one that these rules cannot read, such as "1,200": a guess would be a wrong sum.
fn hear(bill: &Bill, words: &str) -> Option<Bill> {
    let mut bill = bill.clone();
    let words = words.replace('%', " percent");
    let words: Vec<&str> = words.split_whitespace().collect();
    let mut heard = false;
    for (at, word) in words.iter().enumerate() {
        let digits = word.trim_matches(|letter: char| !letter.is_ascii_digit());
        if digits.is_empty() {
            continue;
        }
        let number: f64 = digits.parse().ok()?;
        let before = at.checked_sub(1).and_then(|at| words.get(at)).copied().unwrap_or_default();
        let after = words.get(at + 1).copied().unwrap_or_default();
        if after.starts_with("percent") {
            bill.tip = within(number, 0, MOST_TIP);
        } else if ["for", "between", "among"].contains(&before) || after.starts_with("people") {
            bill.people = within(number, 1, MOST_PEOPLE);
        } else {
            bill.cents = within(number * 100.0, 0, MOST_CENTS);
        }
        heard = true;
    }
    heard.then_some(bill)
}

/// A number that a person gave, as a whole one between two bounds.
fn within(number: f64, least: u64, most: u64) -> u64 {
    // A cast from a float saturates, and makes 0 of what is no number.
    (number.round() as u64).clamp(least, most)
}
