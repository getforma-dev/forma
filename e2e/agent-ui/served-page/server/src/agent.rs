//! The surface of the shopping list, and what its scripted agent does. Nothing here is about a page that is loaded
//! in the middle of a run, a second tab or a second person: the conversation holds those.

use std::sync::{Arc, OnceLock};

use axum::http::header::CONTENT_TYPE;
use axum::response::IntoResponse;
use forma_a2ui::conversation::{Failed, Turn};
use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};
use serde_json::{json, Value};
use tokio::sync::Semaphore;

use crate::{Shop, Shopping};

/// The builders of the catalog. Yours come from your build script: see `forma_a2ui::build`.
pub(crate) mod basic {
    include!("../../../../../crates/forma-a2ui/examples/builders/basic.rs");
}

/// The most that the agent puts on one list, and the longest name, in characters. They are the agent's own rule.
/// No page sends the list, so no visitor decides how large it is: and whatever an agent stores, a state or a
/// surface that is larger than a page reads is refused when it is shown.
pub(crate) const MAX_ITEMS: usize = 500;
pub(crate) const MAX_NAME: usize = 200;

/// The words that the agent asks about before it does what they say.
pub(crate) const CLEAR: &str = "clear the list";

/// The words that the agent answers in words, in two parts with a step between them.
const COUNT: &str = "how many";

/// The surface for a state. `draft` is what stands in the field.
pub(crate) fn screen(
    catalogs: &[Arc<Catalog>],
    shopping: &Shopping,
    draft: &str,
) -> Result<Surface, Vec<Problem>> {
    use basic::{Button, Column, Image, List, Text, TextField};

    let rows: Vec<Value> = shopping
        .items
        .iter()
        .map(|name| json!({ "name": name }))
        .collect();
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .add(
            "root",
            Column::new().children(["basket", "items", "draft", "add"]),
        )?
        // A relative address continues the address of the page: `Setup::path`.
        .add(
            "basket",
            Image::new().url("/basket.svg").description("A basket"),
        )?
        .add("items", List::new().children(path("/items").each("item")))?
        .add("item", Text::new().text(path("name")))?
        .add(
            "draft",
            TextField::new().label("To buy").value(path("/draft")),
        )?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/items", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that a request says what was typed
    Ok(surface)
}

/// The picture of the surface. Its address is relative, and the page's own origin is where media may come from.
pub(crate) async fn basket() -> impl IntoResponse {
    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 32" width="96" height="64"><path d="M6 12h36l-4 16H10z" fill="#d9c7a3" stroke="#6b5b3e" stroke-width="2"/><path d="M14 12c0-8 20-8 20 0" fill="none" stroke="#6b5b3e" stroke-width="2"/></svg>"##;
    ([(CONTENT_TYPE, "image/svg+xml")], SVG)
}

/// With `STEP=1` the agent takes a step for each line of the standard input, so you can load the page in the middle
/// of a run.
pub(crate) fn step_at_each_line(clock: &OnceLock<Arc<Semaphore>>) {
    let steps = Arc::clone(clock.get_or_init(|| Arc::new(Semaphore::new(0))));
    // The thread ends with the process, or with the input.
    let lines = || std::io::stdin().lines().map_while(Result::ok);
    std::thread::spawn(move || lines().for_each(|_| steps.add_permits(1)));
}

/// Waits for the next step, where somebody else is the clock.
async fn step(steps: Option<&Arc<Semaphore>>) {
    if let Some(steps) = steps {
        if let Ok(step) = steps.acquire().await {
            step.forget();
        }
    }
}

/// The script. An answer to what was asked before comes first.
pub(crate) async fn reply(
    turn: &mut Turn<'_, Shop>,
    steps: Option<&Arc<Semaphore>>,
) -> Result<(), Failed> {
    if turn.said() == Some(COUNT) {
        let id = format!("{}/count", turn.input.run_id());
        let count = turn.state.items.len();
        turn.run.text_start(id.clone()).await?;
        let first = format!("There are {count} things on ");
        turn.run.text_content(id.clone(), first).await?;
        step(steps).await;
        turn.run.text_content(id.clone(), "the list.").await?;
        return Ok(turn.run.text_end(id).await?);
    }
    // An answer that comes again, as from an older tab, has been acted on or was lost with its run. The state is
    // the server's, so nothing is done for it twice: the page is shown the list, and the person asks again.
    let mut answers = turn.input.answers().iter();
    if answers.any(|answer| answer.entry.status == ResumeEntryStatus::Resolved) {
        turn.state.items.clear();
    }
    // What a person adds with the button, or says in words.
    let pressed = turn.pressed("add");
    let is_press = pressed.is_some();
    let typed = pressed.as_ref().map(|add| add.text("name"));
    let said = turn.said().filter(|words| *words != CLEAR);
    let name = typed
        .or(said)
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let name: Option<String> = name.map(|name| name.chars().take(MAX_NAME).collect());
    let asks = turn.said() == Some(CLEAR);
    if name.is_some() && turn.state.items.len() >= MAX_ITEMS {
        // The page has words for this code, and keeps what the person typed.
        turn.refuse("LIST_FULL");
    } else {
        turn.state.items.extend(name);
        if is_press {
            turn.entered.set("shopping", "draft", json!(""));
        }
    }
    step(steps).await;
    turn.show().await?;
    step(steps).await;
    if asks {
        turn.ask([Interrupt {
            id: format!("{}/clear", turn.input.run_id()),
            reason: "approval".to_owned(),
            message: Some("Clear the list?".to_owned()),
            ..Interrupt::default()
        }]);
    }
    Ok(())
}
