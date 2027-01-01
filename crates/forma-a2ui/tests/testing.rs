//! The page of the testing kit against the example server: a whole conversation with a surface, without a browser.

#[allow(dead_code)] // its `main` runs in the example
#[path = "../examples/surface_server.rs"]
mod server;

use std::sync::Arc;
use std::time::Duration;

use axum::response::IntoResponse;
use axum::routing::post;
use axum::Router;
use forma_a2ui::testing::SurfacePage;
use forma_a2ui::{decode_action, Catalog, IssuedActions};
use forma_ag_ui::testing::TestPage;
use forma_ag_ui::types::{Event, ResumeEntryStatus, RunAgentInput};
use serde_json::{json, Value};

fn basic() -> Arc<Catalog> {
    let document = serde_json::from_str(server::CATALOG).expect("JSON");
    Arc::new(Catalog::from_json(&document).expect("a catalog"))
}

fn app() -> Router {
    server::router(server::Clock::Every(Duration::ZERO)).expect("the example starts")
}

/// The test of the README, and that it is.
#[rustfmt::skip] // as the README has it
mod readme {
    use super::*;

    #[tokio::test]
    async fn what_a_person_types_and_presses_is_on_the_list() {
        let page = TestPage::new(app(), "/agent").header("cookie", "visitor=ada").with_state(json!({}));
        let mut page = SurfacePage::new(page, vec![basic()]);

        page.run(page.saying("milk")).await.unwrap();
        page.write("shopping", "/draft", "bread");
        page.run(page.pressing("shopping", "add")).await.unwrap();
        assert_eq!(page.surface("shopping").data()["items"], json!([{"name": "milk"}, {"name": "bread"}]));
        assert_eq!(page.last_words(), "bread is on the list.");
    }

    #[test]
    fn the_readme_has_this_test() {
        let words = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
        let section = include_str!("../README.md").split("## Test a handler that draws").nth(1);
        let test = section.and_then(|it| it.split("```rust\n").nth(1)?.split("```").next());
        assert!(words(include_str!("testing.rs")).contains(&words(test.expect("a test"))));
    }
}

/// The page of a visitor of the shopping list.
fn shop() -> SurfacePage {
    let page = TestPage::new(app(), "/agent")
        .header("cookie", "visitor=ada")
        .tool("locate")
        .with_state(json!({}));
    SurfacePage::new(page, vec![basic()])
}

fn items(page: &SurfacePage) -> Vec<String> {
    let data = page.surface("shopping").data();
    let items = data["items"].as_array().expect("a list").iter();
    let name = |item: &Value| item["name"].as_str().expect("a name").to_owned();
    items.map(name).collect()
}

fn is_change(events: &[Event]) -> bool {
    let full = |event: &Event| matches!(event, Event::ActivitySnapshot(_));
    let change = |event: &Event| matches!(event, Event::ActivityDelta(_));
    !events.iter().any(full) && events.iter().any(change)
}

#[tokio::test]
async fn what_a_person_types_and_presses_reaches_the_handler_and_the_surface_follows() {
    let mut page = shop();
    page.run(page.saying("milk")).await.expect("a run");
    assert_eq!(page.last_words(), "milk is on the list.");
    assert_eq!(items(&page), ["milk"]);

    page.write("shopping", "/draft", "bread");
    let events = page.run(page.pressing("shopping", "add")).await;
    // The page said what it shows, so it gets what is new and no more.
    assert!(is_change(&events.expect("a run")));
    assert_eq!(items(&page), ["milk", "bread"]);
    assert_eq!(page.surface("shopping").data()["draft"], "");

    // What stands in the field stays when the person says something else: the page returns the data.
    page.write("shopping", "/draft", "egg");
    page.run(page.saying("jam")).await.expect("a run");
    assert_eq!(items(&page), ["milk", "bread", "jam"]);
    assert_eq!(page.surface("shopping").data()["draft"], "egg");

    page.run(page.saying("clear the list"))
        .await
        .expect("a run");
    let no = page.answering(&ResumeEntryStatus::Cancelled, None);
    page.run(no).await.expect("a run");
    assert_eq!(items(&page).len(), 3);
    page.run(page.saying("clear the list"))
        .await
        .expect("a run");
    let yes = page.answering(&ResumeEntryStatus::Resolved, None);
    page.run(yes).await.expect("a run");
    assert_eq!(items(&page), [""; 0]);
}

#[tokio::test]
async fn a_second_surface_comes_and_goes_and_a_page_that_is_loaded_again_has_the_same() {
    let mut page = shop();
    page.run(page.saying("milk")).await.expect("a run");
    page.run(page.saying("plan the week")).await.expect("a run");
    assert_eq!(page.surface_ids().collect::<Vec<_>>(), ["plan", "shopping"]);
    let plan = page.surface("plan").data();
    page.reload().await.expect("a run");
    assert_eq!(page.surface("plan").data(), plan);
    assert_eq!(items(&page), ["milk"]);
    page.run(page.pressing("plan", "done"))
        .await
        .expect("a run");
    assert_eq!(page.surface_ids().collect::<Vec<_>>(), ["shopping"]);
}

/// The page that the browser's inspector recorded had another server. This one takes its requests all the same: the file
/// has stand-ins for what was said, and what the page can draw is in it as the page said it.
#[tokio::test]
async fn a_recording_of_a_page_with_surfaces_is_sent_again() {
    let file = include_str!("../../../packages/a2ui/tests/fixtures/orders.json");
    let mut page = TestPage::new(app(), "/agent").header("cookie", "visitor=ada");
    let answers = page.replay(file).await;
    assert_eq!(answers.len(), 2);
    let surfaces = page.activities().map(|it| it.activity_type.as_str());
    assert_eq!(surfaces.collect::<Vec<_>>(), ["a2ui-surface"]);
}

/// A page whose agent draws these messages, whatever it is asked.
fn drawn(messages: Value) -> SurfacePage {
    drawn_with(messages, vec![basic()])
}

fn drawn_with(messages: Value, catalogs: Vec<Arc<Catalog>>) -> SurfacePage {
    let answer = move |body: String| async move {
        let input: RunAgentInput = serde_json::from_str(&body).expect("a request");
        let ids = json!({"threadId": input.thread_id, "runId": input.run_id});
        let with = |mut event: Value| {
            for (name, value) in ids.as_object().expect("ids") {
                event[name] = value.clone();
            }
            event
        };
        let events = [
            with(json!({"type": "RUN_STARTED", "protocolVersion": "1.0"})),
            json!({"type": "ACTIVITY_SNAPSHOT", "messageId": "a", "activityType": "a2ui-surface", "replace": true, "content": {"a2ui_operations": messages}}),
            with(json!({"type": "RUN_FINISHED"})),
        ];
        let body: String = events.iter().map(|it| format!("data: {it}\n\n")).collect();
        ([("content-type", "text/event-stream")], body).into_response()
    };
    let router = Router::new().route("/", post(answer));
    SurfacePage::new(TestPage::new(router, "/"), catalogs)
}

fn screen(components: Value, data: Value) -> Value {
    json!([{"version": "1.0", "createSurface": {
        "surfaceId": "s", "catalogId": basic().id(), "components": components, "dataModel": data,
    }}])
}

async fn panic_of<T: Send + 'static>(
    work: impl std::future::Future<Output = T> + Send + 'static,
) -> String {
    let error = tokio::spawn(work).await.err().expect("nothing was wrong");
    let panic = error.into_panic();
    *panic.downcast::<String>().expect("a message")
}

#[tokio::test]
async fn a_message_that_a_page_refuses_fails_the_test_with_its_place() {
    let refused = |messages: Value| async move {
        let mut page = drawn(messages);
        panic_of(async move { drop(page.run(page.saying("hello")).await) }).await
    };
    let wrong = json!([{"id": "root", "component": "Text", "text": 5}]);
    let text = refused(screen(wrong, json!({}))).await;
    assert!(
        text.starts_with("a page refuses a message of \"a\"\n  "),
        "{text}"
    );
    assert!(
        text.contains("At \"/components/0/text\", component root"),
        "{text}"
    );
    let missing = json!([{"id": "root", "component": "Column", "children": ["late"]}]);
    let text = refused(screen(missing, json!({}))).await;
    assert!(
        text.starts_with("the surface \"s\" is not whole\n  "),
        "{text}"
    );
    assert!(text.contains("late"), "{text}");
}

#[tokio::test]
async fn what_the_test_sends_itself_goes_beside_what_the_page_says() {
    let mut page = shop();
    page.run(page.saying("milk")).await.expect("a run");
    let mut input = page.saying("bread");
    input.forwarded_props = Some(json!({"mine": 1, "forma": {"paint": {"version": 1}}}));
    let events = page.run(input).await.expect("a run");
    // A paint is no question, so nothing is bought.
    assert_eq!(items(&page), ["milk"]);
    let dropped = serde_json::to_value(&events[1]).expect("JSON");
    assert_eq!(dropped["value"]["dropped"][0]["name"], "mine");
}

/// `packages/a2ui/tests/testing/screen.test.ts` presses the same buttons in the page.
#[tokio::test]
async fn a_press_sends_what_the_page_sends_for_it() {
    let file = include_str!("../../../packages/a2ui/tests/fixtures/presses.json");
    let mut file: Value = serde_json::from_str(file).expect("JSON");
    let mut other: Value = serde_json::from_str(server::CATALOG).expect("JSON");
    other["catalogId"] = file["other"].take();
    let catalogs = vec![
        basic(),
        Arc::new(Catalog::from_json(&other).expect("a catalog")),
    ];
    let mut messages = screen(file["components"].take(), file["dataModel"].take());
    messages[0]["createSurface"]["surfaceId"] = json!("surface");
    let mut page = drawn_with(messages, catalogs.clone());
    page.run(page.saying("hello")).await.expect("a run");
    let mut issued = IssuedActions::default();
    issued.issue_state("surface", page.surface("surface"), false);

    let actions = file["actions"].as_array().expect("a list");
    assert_eq!(actions.len(), 8);
    for expected in actions {
        let id = expected["sourceComponentId"].as_str().expect("an id");
        let mut sent = action_of(&page.pressing("surface", id));
        decode_action(&sent, &issued, &catalogs).unwrap_or_else(|why| panic!("{id}: {why}"));
        let time = sent.as_object_mut().expect("an action").remove("timestamp");
        assert!(time.is_some_and(|time| time.is_string()), "{id}");
        assert_eq!(&sent, expected);
    }
}

fn action_of(input: &RunAgentInput) -> Value {
    let props = input.forwarded_props.as_ref().expect("an action");
    props["a2uiAction"]["userAction"].clone()
}

#[tokio::test]
async fn a_press_is_what_a_person_could_do_and_nothing_else() {
    let send = |context: Value| json!({"event": {"name": "send", "context": context}});
    let rule = json!({"condition": {"@call": "required", "args": {"value": {"@path": "/name"}}}, "message": "Say who you are."});
    let components = json!([
        {"id": "root", "component": "Column", "children": ["list", "go", "sum", "say"]},
        {"id": "list", "component": "List", "children": {"path": "/rows", "componentId": "buy"}},
        {"id": "buy", "component": "Button", "child": "word", "action": send(json!({"what": {"@path": "id"}}))},
        {"id": "word", "component": "Text", "text": "Buy"},
        {"id": "go", "component": "Button", "child": "go_word", "action": send(json!({"name": {"@path": "/name"}})), "@checks": [rule]},
        {"id": "go_word", "component": "Text", "text": "Go"},
        {"id": "sum", "component": "Button", "child": "sum_word", "action": send(json!({"sum": {"@call": "formatNumber", "args": {"value": 1.5}}}))},
        {"id": "sum_word", "component": "Text", "text": "Sum"},
        {"id": "say", "component": "Button", "child": "say_word", "action": {"event": {"name": "send", "userMessage": {"@path": "/rows"}}}},
        {"id": "say_word", "component": "Text", "text": "Say"},
    ]);
    let data = json!({"rows": [{"id": "one"}, {"id": "two"}], "name": ""});
    let open = || async {
        let mut page = drawn(screen(components.clone(), data.clone()));
        page.run(page.saying("hello")).await.expect("a run");
        page
    };
    let mut page = open().await;
    let bought = action_of(&page.raising("s", "buy", "action", "/rows/1"));
    assert_eq!(bought["context"], json!({"what": "two"}));
    assert_eq!(
        (
            &bought["name"],
            &bought["sourceComponentId"],
            &bought["surfaceId"]
        ),
        (&json!("send"), &json!("buy"), &json!("s"))
    );
    page.write("s", "/name", "Ada");
    let went = action_of(&page.pressing("s", "go"));
    assert_eq!(went["context"], json!({"name": "Ada"}));

    type Press = fn(&SurfacePage) -> RunAgentInput;
    let refused: [(Press, &str); 7] = [
        (|page| page.pressing("s", "go"), "a person cannot use \"go\": "),
        (|page| page.pressing("s", "word"), "\"word\" has the actions []."),
        (|page| page.pressing("s", "gone"), "there is no component \"gone\" on \"s\". It has ["),
        (|page| page.pressing("t", "go"), "there is no surface \"t\". The page has [\"s\"]"),
        (|page| page.raising("s", "buy", "action", "/rows/2"), "there is no row at \"/rows/2\""),
        (|page| page.pressing("s", "sum"), "\"sum\" of the action of \"sum\" is not known: It reaches a function that only the page computes."),
        (|page| page.pressing("s", "say"), "the userMessage of \"say\" is no text: [{\"id\":\"one\"}"),
    ];
    for (press, expected) in refused {
        let page = open().await;
        let text = panic_of(async move { press(&page) }).await;
        assert!(text.starts_with(expected), "{text}");
    }
}
