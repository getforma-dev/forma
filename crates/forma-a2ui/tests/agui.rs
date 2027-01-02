//! The server's half of the bridge between A2UI and AG-UI, `docs/design/agent-ui/BRIDGE.md`.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use axum::body::{to_bytes, Body};
use axum::extract::{FromRef, FromRequestParts, State};
use axum::http::{request::Parts, Request, StatusCode};
use axum::routing::post;
use axum::Router;
use forma_a2ui::agui::{allow_surfaces, Asks, PageRequest, PageSurfaces, SurfaceUpdate};
use forma_a2ui::{
    check_message, ActionError, CapabilitiesError, Catalog, Problem, Scope, ServedCatalogs,
    Surface, ValidationConfig, Validator,
};
use forma_ag_ui::sse::frame;
use forma_ag_ui::types::Event;
use forma_ag_ui::{
    count_values, Audit, AuditRecord, AuditSink, DefaultTrustPolicy, Limits, MemoryThreadStore,
    Owner, Rejection, Run, RunEndpoint, RunError, RunIds, RunRequest, RunStream, SequenceError,
    TrustedInput,
};
use serde_json::{json, Value};
use tower::ServiceExt;

#[path = "support/pairs.rs"]
#[allow(unreachable_pub, dead_code)] // the example uses the rest of it
mod pairs;
#[cfg(feature = "ssr")]
#[path = "ssr/support.rs"]
#[allow(dead_code)]
mod support;

/// The eight JSON objects of section 7, by their number.
fn examples() -> Vec<Value> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/design/agent-ui/BRIDGE.md"
    );
    let text = std::fs::read_to_string(path).expect("the contract is there");
    let parts = text.split("**Example ").skip(1).enumerate();
    let read = |(index, part): (usize, &str)| {
        assert!(part.starts_with(&format!("{}.", index + 1)), "{part}");
        let block = part
            .split("```json")
            .nth(1)
            .and_then(|it| it.split("```").next());
        serde_json::from_str(block.expect("a block")).expect("JSON")
    };
    parts.map(read).collect()
}

#[derive(Clone)]
struct App {
    endpoint: RunEndpoint,
    served: Arc<ServedCatalogs>,
    surfaces: PageSurfaces,
    read: Arc<Mutex<Option<PageRequest>>>,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.endpoint.clone()
    }
}

struct Ada;

impl<S: Sync> FromRequestParts<S> for Ada {
    type Rejection = StatusCode;

    async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
        Ok(Self)
    }
}

impl Owner for Ada {
    fn owner_key(&self) -> String {
        "ada".to_owned()
    }
}

async fn agent(State(app): State<App>, request: RunRequest<Ada>) -> Result<RunStream, Rejection> {
    let page = PageRequest::read(
        request.input(),
        &app.served,
        &app.surfaces,
        SystemTime::now(),
    )?;
    *app.read.lock().expect("the lock") = Some(page);
    let work = |_: TrustedInput, run: Run<_>| async move {
        run.complete().await.expect("it ends");
    };
    request.respond(work).await
}

/// One request through the endpoint, and what the bridge read of it, or the refusal.
async fn sent(
    request: &Value,
    surfaces: &PageSurfaces,
    served: ServedCatalogs,
) -> Result<PageRequest, (u16, Value)> {
    sent_to(
        RunEndpoint::new(MemoryThreadStore::new()),
        request,
        surfaces,
        served,
    )
    .await
}

async fn sent_to(
    endpoint: RunEndpoint,
    request: &Value,
    surfaces: &PageSurfaces,
    served: ServedCatalogs,
) -> Result<PageRequest, (u16, Value)> {
    let policy = allow_surfaces(DefaultTrustPolicy::new().allow_state(|_| true));
    let app = App {
        endpoint: endpoint.policy(policy).allow_requests_without_origin(),
        served: Arc::new(served),
        surfaces: surfaces.clone(),
        read: Arc::default(),
    };
    let read = Arc::clone(&app.read);
    let router = Router::new().route("/agent", post(agent)).with_state(app);
    let request = Request::post("/agent")
        .header("content-type", "application/json")
        .body(Body::from(request.to_string()))
        .expect("a request");
    let response = router.oneshot(request).await.expect("an answer");
    let status = response.status().as_u16();
    let body = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body");
    if status != 200 {
        return Err((status, serde_json::from_slice(&body).expect("JSON")));
    }
    assert!(
        String::from_utf8_lossy(&body).contains("RUN_FINISHED"),
        "the run goes on"
    );
    let page = read.lock().expect("the lock").take();
    Ok(page.expect("the request was read"))
}

fn served() -> ServedCatalogs {
    ServedCatalogs::new(vec![pairs::basic()])
}

async fn read(request: &Value, surfaces: &PageSurfaces) -> PageRequest {
    let page = sent(request, surfaces, served()).await;
    page.unwrap_or_else(|refusal| panic!("{refusal:?}"))
}

/// A request with these `forwardedProps`.
fn asking(props: &Value) -> Value {
    json!({ "threadId": "t1", "runId": "r1", "messages": [], "state": { "range": "today" }, "forwardedProps": props })
}

fn capabilities(ids: &[&str]) -> Value {
    json!({ "1.0": { "supportedCatalogIds": ids } })
}

/// The surface of the first example.
fn orders(total: &str) -> Surface {
    let build = || -> Result<Surface, Vec<Problem>> {
        let send = json!({ "name": "send_order", "context": { "note": { "@path": "/note" } } });
        let mut surface = Surface::new("orders", &[pairs::basic()])?;
        surface
            .component(
                "root",
                "Column",
                json!({ "children": ["total", "note", "send"] }),
            )?
            .component("total", "Text", json!({ "text": { "@path": "/total" } }))?
            .component(
                "note",
                "TextField",
                json!({ "label": "Note", "value": { "@path": "/note" } }),
            )?
            .component(
                "send",
                "Button",
                json!({ "child": "send_label", "action": { "event": send } }),
            )?
            .component("send_label", "Text", json!({ "text": "Send" }))?
            .data("/total", json!(total))?
            .data("/note", json!(""))?
            .send_data_model();
        Ok(surface)
    };
    build().expect("the surface is right")
}

fn event(update: &SurfaceUpdate) -> Value {
    json!(update.event().expect("something to send"))
}

/// A thread whose page has the surface of the first example.
fn painted() -> PageSurfaces {
    let mut surfaces = PageSurfaces::default();
    let _ = surfaces
        .show(None, &orders("3 orders"))
        .expect("it can be painted");
    surfaces
}

#[tokio::test]
async fn the_examples_of_the_bridge_contract_are_read_and_written_as_shown() {
    let examples = examples();
    let [paint, change, status, press, report, undo, call, answer] = examples.as_slice() else {
        panic!("{} examples", examples.len());
    };
    for sent in [paint, change, status, call] {
        let event: Event = serde_json::from_value(sent.clone()).expect("an event of the standard");
        assert_eq!(json!(event), *sent);
    }

    // 1 and 2: what this server writes.
    let mut surfaces = PageSurfaces::default();
    let old = orders("3 orders");
    let update = surfaces.show(None, &old).expect("it can be painted");
    assert_eq!(event(&update), *paint);
    let update = surfaces.show(Some(&old), &orders("4 orders"));
    assert_eq!(event(&update.expect("it can be changed")), *change);
    // 3 comes from upstream's middleware, for the page. This server never sends one.

    // 4: an action from a trusted page.
    let page = read(press, &surfaces).await;
    let Asks::Action(action) = &page.asks else {
        panic!("{:?}", page.asks);
    };
    assert_eq!(
        (action.name.as_str(), action.component_id.as_str()),
        ("send_order", "send")
    );
    assert_eq!(
        json!(action.context),
        json!({ "note": "Leave at the desk" })
    );
    assert_eq!(page.catalogs[0].id(), pairs::basic().id());
    // It names no state, so the surface was drawn from the state of the request.
    assert_eq!(page.shown("orders"), Some(&json!({ "range": "today" })));
    assert_eq!(page.shown("another"), None);
    let data = json!(page.data.as_ref().expect("the data came back").surfaces);
    assert_eq!(
        data,
        json!({ "orders": { "total": "4 orders", "note": "Leave at the desk" } })
    );
    assert!(
        page.errors.is_empty() && page.ignored.is_empty(),
        "{:?}",
        page.ignored
    );

    // 5: a report, and no claim about the surface.
    let page = read(report, &surfaces).await;
    assert_eq!(page.asks, Asks::Question);
    assert_eq!(
        json!(page.errors),
        json!([{ "code": "INTEGRITY_ERROR", "surfaceId": "orders", "message": "Surface not found for message: orders." }])
    );
    assert_eq!(page.shown("orders"), None);

    // 6: undo. The page shows another state than the one it wants.
    let page = read(undo, &surfaces).await;
    assert_eq!(page.asks, Asks::Paint);
    assert_eq!(page.shown("orders"), Some(&json!({ "range": "week" })));

    // 7 and 8 are reserved. The message is a right one, and the answer to it is passed over.
    let catalogs = [pairs::basic()];
    let scope = Scope::new(&catalogs, None);
    assert_eq!(check_message(&call["value"]["messages"][0], &scope), []);
    let page = read(answer, &surfaces).await;
    assert_eq!(page.asks, Asks::Paint);
    assert_eq!(
        page.ignored,
        ["message 0: function calls are not supported"]
    );
}

#[tokio::test]
async fn an_addition_of_another_version_is_passed_over_and_nothing_else_is() {
    let surfaces = painted();
    let forma = |version: Value| {
        json!({ "forma": {
            "surface": { "version": version, "surfaceId": "orders" },
            "paint": { "version": version },
            "a2ui": { "version": version, "a2uiRendererCapabilities": capabilities(&["urn:unknown"]) },
        } })
    };
    for version in [json!(2), json!(0), json!("1"), json!(null)] {
        let mut request = asking(&forma(version.clone()));
        request["messages"] = json!([{ "id": "m1", "role": "user", "content": "Show this week" }]);
        let page = read(&request, &surfaces).await;
        // Without `surface` the page gets a full paint. Without `paint` the last message counts. Without `a2ui`
        // the server draws with its own first catalog.
        assert_eq!(page.shown("orders"), None, "{version}");
        assert_eq!(page.asks, Asks::Question);
        assert_eq!(page.catalogs[0].id(), pairs::basic().id());
        assert_eq!(page.ignored.len(), 3, "{:?}", page.ignored);
    }

    // The version stands for one member. The others count, and so does the press, which has no version.
    let mut mixed = forma(json!(1));
    mixed["forma"]["surface"]["version"] = json!(2);
    mixed["forma"]["a2ui"]["a2uiRendererCapabilities"] = capabilities(&[pairs::basic().id()]);
    mixed["forma"]["future"] = json!({ "version": 1 });
    let page = read(&asking(&mixed), &surfaces).await;
    assert_eq!((page.shown("orders"), &page.asks), (None, &Asks::Paint));
    assert_eq!(
        page.ignored,
        ["forma.surface: not of a version this server reads"]
    );

    for odd in [
        json!("x"),
        json!([]),
        json!({ "surface": 1, "paint": [], "a2ui": "x" }),
    ] {
        let page = read(&asking(&json!({ "forma": odd })), &surfaces).await;
        assert_eq!((page.shown("orders"), &page.asks), (None, &Asks::Paint));
    }
}

#[tokio::test]
async fn a_request_is_an_action_then_a_paint_then_a_question() {
    let surfaces = painted();
    let press = json!({ "userAction": { "name": "send_order", "surfaceId": "orders", "sourceComponentId": "send",
        "timestamp": "2026-12-23T10:00:00Z", "context": { "note": "x" } } });
    let paint = json!({ "paint": { "version": 1 } });
    let mut request = asking(&json!({ "a2uiAction": press, "forma": paint }));
    request["messages"] = json!([{ "id": "m1", "role": "user", "content": "Show this week" }]);
    assert!(matches!(
        read(&request, &surfaces).await.asks,
        Asks::Action(_)
    ));

    // On a thread that never sent the surface the same press is not taken, and says why.
    let page = read(&request, &PageSurfaces::default()).await;
    assert_eq!(page.asks, Asks::Refused(ActionError::NotIssued));

    for nothing in [json!({}), json!({ "userAction": null }), json!(null)] {
        request["forwardedProps"]["a2uiAction"] = nothing;
        assert_eq!(read(&request, &surfaces).await.asks, Asks::Paint);
    }
    request["forwardedProps"] = json!({});
    assert_eq!(read(&request, &surfaces).await.asks, Asks::Question);
    request["messages"] = json!([]);
    assert_eq!(read(&request, &surfaces).await.asks, Asks::Paint);
}

#[tokio::test]
async fn a_page_without_a_common_catalog_is_refused_before_the_stream() {
    let surfaces = PageSurfaces::default();
    let own = |ids: &[&str]| json!({ "version": 1, "a2uiRendererCapabilities": capabilities(ids) });
    let described = |id: &str| {
        let value = json!({ "catalogId": id, "protocolVersion": "1.0", "components": {} });
        json!([{ "description": examples()[3]["context"][0]["description"], "value": value.to_string() }])
    };
    let refused = Err((422, "A2UI_CATALOG_MISMATCH"));
    let basic = pairs::basic();
    let ask = |a2ui: Option<Value>, context: Value| {
        let mut request =
            asking(&json!({ "forma": { "a2ui": a2ui.unwrap_or(json!({ "version": 1 })) } }));
        request["context"] = context;
        let surfaces = &surfaces;
        async move {
            let page = sent(&request, surfaces, served()).await;
            page.map(|page| page.catalogs[0].id().to_owned())
        }
    };
    let short = |got: &Result<String, (u16, Value)>| match got {
        Ok(id) => {
            assert_eq!(id, pairs::basic().id());
            Ok(())
        }
        Err((status, body)) => {
            assert!(!body["error"].as_str().unwrap_or_default().contains("urn:"));
            assert_eq!(body["code"], "A2UI_CATALOG_MISMATCH");
            Err((*status, "A2UI_CATALOG_MISMATCH"))
        }
    };

    assert_eq!(
        short(&ask(Some(own(&["urn:page", basic.id()])), json!([])).await),
        Ok(())
    );
    assert_eq!(
        short(&ask(Some(own(&["urn:page"])), json!([])).await),
        refused
    );
    // Capabilities count before the entry that upstream's middleware reads.
    assert_eq!(
        short(&ask(Some(own(&["urn:page"])), described(basic.id())).await),
        refused
    );
    assert_eq!(short(&ask(None, described("urn:page")).await), refused);
    assert_eq!(short(&ask(None, described(basic.id())).await), Ok(()));
    // A page that says nothing gets the server's first, and so does one whose entry nobody can read.
    let unreadable =
        json!([{ "description": examples()[3]["context"][0]["description"], "value": "{" }]);
    for context in [json!([]), unreadable] {
        assert_eq!(short(&ask(None, context).await), Ok(()));
    }

    // What `?` makes of it in a handler says nothing of what the page wrote.
    let error: CapabilitiesError = served()
        .agree(Some(&capabilities(&["urn:page"])), SystemTime::now())
        .expect_err("nothing in common");
    assert_eq!(Rejection::from(error).status(), 422);
}

/// BRIDGE.md 3.3 (FORMA-691).
#[tokio::test]
async fn a_page_that_names_no_catalog_is_taken_to_have_the_first_one_of_the_server_alone() {
    let surfaces = PageSurfaces::default();
    let (basic, own) = (pairs::basic(), grid());
    let given = |catalogs: [&Arc<Catalog>; 2], props: Value| {
        let served = ServedCatalogs::new(catalogs.map(Arc::clone).to_vec());
        let surfaces = &surfaces;
        async move {
            let page = sent(&asking(&props), surfaces, served).await.expect("read");
            let ids = page.catalogs.iter().map(|it| it.id().to_owned());
            ids.collect::<Vec<_>>()
        }
    };
    // A standard client, one that returns its data and no more, and one whose additions are of a later version.
    let names = |version: u8| {
        let capabilities = capabilities(&[own.id(), basic.id()]);
        json!({ "forma": { "a2ui": { "version": version, "a2uiRendererCapabilities": capabilities } } })
    };
    let silent = [
        json!({}),
        json!({ "forma": { "a2ui": { "version": 1 } } }),
        names(2),
    ];
    for props in silent {
        assert_eq!(given([&basic, &own], props.clone()).await, [basic.id()]);
        assert_eq!(given([&own, &basic], props).await, [own.id()]);
    }
    // One that names them gets what it names.
    assert_eq!(
        given([&basic, &own], names(1)).await,
        [own.id(), basic.id()]
    );
}

#[tokio::test]
async fn data_that_is_refused_is_dropped_and_the_run_goes_on() {
    let surfaces = painted();
    let returned = |of: &Value| {
        let data = json!({ "version": "1.0", "surfaces": of });
        asking(&json!({ "forma": { "a2ui": { "version": 1, "a2uiRendererDataModel": data } } }))
    };
    let page = read(
        &returned(&json!({ "orders": { "note": "typed" } })),
        &surfaces,
    )
    .await;
    assert_eq!(
        json!(page.data.expect("it is taken").surfaces),
        json!({ "orders": { "note": "typed" } })
    );

    // After a cut run the page may still have a surface that is gone here. The others count all the same.
    let mut surfaces = surfaces;
    let _ = surfaces
        .show(None, &screen("report", &json!(["p"]), &[]))
        .expect("shown");
    let mixed =
        json!({ "gone": { "note": "old" }, "orders": { "note": "typed" }, "report": { "x": 1 } });
    let page = read(&returned(&mixed), &surfaces).await;
    assert_eq!(
        json!(page.data.expect("one is taken").surfaces),
        json!({ "orders": { "note": "typed" } })
    );
    assert_eq!(
        page.ignored,
        [
            "the data model: Surface not found for the returned data: gone.",
            "the data model: Surface report was not created to return its data."
        ]
    );
    assert_eq!(page.asks, Asks::Paint);

    // The log is not the page's to fill.
    let many: BTreeMap<String, Value> = (0..1000).map(|id| (format!("s{id}"), json!({}))).collect();
    let page = read(&returned(&json!(many)), &surfaces).await;
    assert_eq!(page.ignored.len(), 32);

    // What is no data model at all is refused as a whole.
    let page = read(&returned(&json!({ "orders": [1] })), &surfaces).await;
    assert_eq!((page.data, page.ignored.len()), (None, 1));
}

/// What a page has after a run that brought it these.
fn take(page: &mut Validator, updates: &[SurfaceUpdate]) {
    for update in updates {
        let event = event(update);
        let id = event["messageId"].as_str().expect("an id");
        let id = id.strip_prefix("a2ui-surface-").expect("a surface");
        // A full paint, over what is there.
        let gone = json!({ "version": "1.0", "deleteSurface": { "surfaceId": id } });
        assert_eq!(page.check(&gone), Ok(()));
        for message in event["content"]["a2ui_operations"]
            .as_array()
            .expect("a list")
        {
            assert_eq!(page.check(message), Ok(()));
        }
    }
}

#[tokio::test]
async fn a_removal_is_sent_again_until_a_page_says_that_it_has_all_of_its_last_run() {
    let ids = |page: &Validator| page.surface_ids().map(str::to_owned).collect::<Vec<_>>();
    let extra = || screen("extra", &json!(["p"]), &[]);
    let mut surfaces = PageSurfaces::default();
    let mut shown = page_of(&[pairs::basic(), grid()]);
    let first = [
        surfaces.show(None, &orders("3 orders")).expect("shown"),
        surfaces.show(None, &extra()).expect("shown"),
    ];
    take(&mut shown, &first);

    // The run that takes one away is lost, and the thread is saved.
    let _lost = surfaces.remove("extra");
    let mut surfaces: PageSurfaces =
        serde_json::from_value(json!(surfaces)).expect("it is plain data");
    assert_eq!(ids(&shown), ["extra", "orders"]);

    // The page names no surface, so it is told again, and so it is when that run is lost too.
    let doubting = asking(&json!({}));
    for _ in 0..2 {
        let page = read(&doubting, &surfaces).await;
        let again = surfaces.remove_again(&page);
        assert_eq!(again, [PageSurfaces::default().remove("extra")]);
    }
    let page = read(&doubting, &surfaces).await;
    take(&mut shown, &surfaces.remove_again(&page));
    assert_eq!(ids(&shown), ["orders"]);

    // Now it has everything and says so, also with a press that is not taken.
    let mut press = examples()[3].clone();
    press["forwardedProps"]["a2uiAction"]["userAction"]["name"] = json!("another");
    let page = read(&press, &surfaces).await;
    assert_eq!(page.asks, Asks::Refused(ActionError::NotIssued));
    assert_eq!(surfaces.remove_again(&page), []);
    let page = read(&doubting, &surfaces).await;
    assert_eq!(surfaces.remove_again(&page), []);

    // One that was drawn again is there, and stays.
    let _lost = surfaces.remove("extra");
    let _drawn = surfaces.show(None, &extra()).expect("shown");
    assert_eq!(surfaces.remove_again(&page), []);

    // A client that never says what it has gets the last 32, each once.
    for index in (0..40).chain([39]) {
        let _lost = surfaces.remove(&format!("s{index}"));
    }
    let again = surfaces.remove_again(&page);
    let expected: Vec<_> = (8..40)
        .map(|index| PageSurfaces::default().remove(&format!("s{index}")))
        .collect();
    assert_eq!(again, expected);
}

/// What an audit log is given.
struct Records(Arc<Mutex<Vec<Value>>>);

impl AuditSink for Records {
    fn record(&mut self, record: &AuditRecord) -> std::io::Result<()> {
        let mut records = self.0.lock().expect("the lock");
        records.push(serde_json::to_value(record)?);
        Ok(())
    }
}

#[tokio::test]
async fn a_press_is_on_record_as_taken_or_refused_without_what_the_page_wrote() {
    let records = Arc::new(Mutex::new(Vec::new()));
    let audit = Audit::new(Records(Arc::clone(&records))).names(&["send_order"]);
    let mut pressed = Vec::new();
    let mut press = examples()[3].clone();
    let context = json!({ "note": "Leave at the desk" });
    for name in ["send_order", "Ada Lovelace"] {
        press["forwardedProps"]["a2uiAction"]["userAction"]["name"] = json!(name);
        let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
        let page = sent_to(endpoint, &press, &painted(), served()).await;
        page.expect("it is read");
        assert!(audit.flush(std::time::Duration::from_secs(20)));
        let all = std::mem::take(&mut *records.lock().expect("the lock"));
        assert!(!json!(all).to_string().contains("Lovelace"));
        assert!(!json!(all).to_string().contains("desk"));
        let events: Vec<_> = all.iter().map(|it| it["event"].clone()).collect();
        // Read before the run began, and on record after it did.
        assert_eq!((&events[0], events.len()), (&json!("run.began"), 3));
        pressed.push(all[1].clone());
    }
    let [taken, refused] = &pressed[..] else {
        panic!("two presses")
    };
    assert_eq!(
        [
            &taken["event"],
            &taken["name"],
            &taken["surface"],
            &taken["component"],
            &taken["owner"]
        ],
        ["action.taken", "send_order", "orders", "send", "ada"]
    );
    assert_eq!(
        taken["context"],
        json!({ "bytes": context.to_string().len() })
    );
    assert_eq!(taken["pressed"], "2026-12-23T10:00:00Z");
    assert_eq!(
        [&refused["event"], &refused["code"]],
        ["action.refused", "ACTION_NOT_ISSUED"]
    );
}

#[tokio::test]
async fn a_press_that_is_refused_on_a_known_surface_gets_all_of_it() {
    let surfaces = painted();
    let mut press = examples()[3].clone();
    let state = json!({ "range": "today" });
    // Taken, so nothing says that the page has another surface than this server drew.
    assert_eq!(read(&press, &surfaces).await.shown("orders"), Some(&state));

    press["forwardedProps"]["a2uiAction"]["userAction"]["name"] = json!("send_all");
    let page = read(&press, &surfaces).await;
    assert_eq!(page.asks, Asks::Refused(ActionError::NotIssued));
    assert_eq!(page.shown("orders"), None);

    // After a restart the thread does not know the surface. The page keeps what a person typed.
    let page = read(&press, &PageSurfaces::default()).await;
    assert_eq!(page.asks, Asks::Refused(ActionError::NotIssued));
    assert_eq!(page.shown("orders"), Some(&state));

    // The press was on another surface than the one the page names.
    press["forwardedProps"]["a2uiAction"]["userAction"]["surfaceId"] = json!("gone");
    let page = read(&press, &surfaces).await;
    assert_eq!(page.shown("orders"), Some(&state));
}

/// A request that names this surface, and these beside it.
fn naming(others: &Value) -> Value {
    let surface = json!({ "version": 1, "surfaceId": "first", "others": others });
    asking(&json!({ "forma": { "surface": surface } }))
}

/// BRIDGE.md 4.1 (FORMA-647).
#[tokio::test]
async fn the_other_surfaces_that_a_page_names_are_sent_changes_and_a_list_that_is_none_is_passed_over(
) {
    let long = |bytes: usize| "x".repeat(bytes);
    let many = |count: usize| {
        (1..count)
            .map(|n| json!(n.to_string()))
            .chain([json!("orders")])
    };
    let many = |count: usize| many(count).collect::<Value>();
    for (others, is_taken) in [
        (json!(["orders"]), true),
        (
            json!(["gone", "", "__proto__", "orders", "orders", "first"]),
            true,
        ),
        (json!([]), true),
        (many(16), true),
        (many(17), false),
        (json!([long(1_018), "orders"]), true),
        (json!([long(1_019), "orders"]), false),
        (json!(["é".repeat(509), "orders"]), true),
        (json!(["é".repeat(510), "orders"]), false),
        (json!(["orders", 7]), false),
        (json!("orders"), false),
        (json!({ "orders": true }), false),
        (json!(null), false),
    ] {
        let mut surfaces = painted();
        let page = read(&naming(&others), &surfaces).await;
        let names_it = others
            .as_array()
            .is_some_and(|all| all.contains(&json!("orders")));
        let shown = surfaces.shown(&page, "orders");
        assert_eq!(shown.is_some(), is_taken && names_it, "{others}");
        assert_eq!(
            page.ignored.is_empty(),
            is_taken,
            "{others}: {:?}",
            page.ignored
        );
        // The first one counts whatever stands beside it. What the thread does not have is painted.
        assert!(page.shown("first").is_some(), "{others}");
        assert!(surfaces.shown(&page, "first").is_none());
        // A page does not say from which state the others were drawn, so nobody is told one.
        assert!(page.shown("orders").is_none());

        let update = surfaces
            .show(shown.as_ref(), &orders("4 orders"))
            .expect("shown");
        let kind = if shown.is_some() {
            "ACTIVITY_DELTA"
        } else {
            "ACTIVITY_SNAPSHOT"
        };
        assert_eq!(event(&update)["type"], kind, "{others}");
        if shown.is_some() {
            let same = surfaces
                .show(shown.as_ref(), &orders("3 orders"))
                .expect("shown");
            assert_eq!(same.event(), None, "what did not change is not sent");
        }
    }
    // The same press on the same button, refused: that surface is painted, whoever names it.
    let mut surfaces = painted();
    let mut press = examples()[3].clone();
    press["forwardedProps"]["a2uiAction"]["userAction"]["name"] = json!("send_all");
    press["forwardedProps"]["forma"]["surface"] =
        json!({ "version": 1, "surfaceId": "first", "others": ["orders"] });
    let page = read(&press, &surfaces).await;
    assert_eq!(page.asks, Asks::Refused(ActionError::NotIssued));
    assert!(surfaces.shown(&page, "orders").is_none());
}

/// BRIDGE.md 4.1. Here the state is the page's. Before its first run a thread has no surface, so a name that is read
/// does nothing. After it none is read, whatever state the page has.
#[tokio::test]
async fn where_the_state_is_the_pages_no_other_name_is_read_once_the_thread_had_a_run() {
    for state in [None, Some(json!({})), Some(json!({ "range": "today" }))] {
        let store = Arc::new(MemoryThreadStore::new());
        for (run, is_read) in [("r1", true), ("r2", false)] {
            let mut request = naming(&json!(["orders"]));
            request["runId"] = json!(run);
            match &state {
                Some(state) => request["state"] = state.clone(),
                None => drop(request.as_object_mut().expect("members").remove("state")),
            }
            let endpoint = RunEndpoint::new(Arc::clone(&store));
            let page = sent_to(endpoint, &request, &painted(), served()).await;
            let page = page.unwrap_or_else(|refusal| panic!("{refusal:?}"));
            // The first surface counts both times: the page has the state that the last run left.
            assert!(page.shown("first").is_some(), "{state:?}, {run}");
            let other = painted().shown(&page, "orders");
            assert_eq!(other.is_some(), is_read, "{state:?}, {run}");
        }
    }
}

#[tokio::test]
async fn only_error_reports_are_taken_from_the_messages_and_only_so_many() {
    let surfaces = painted();
    let error = |code: &str| json!({ "version": "1.0", "error": { "code": code, "surfaceId": "", "message": "m" } });
    let press = json!({ "version": "1.0", "action": { "name": "send_order", "surfaceId": "orders",
        "sourceComponentId": "send", "timestamp": "2026-12-23T10:00:00Z", "context": { "note": "x" } } });
    let asked = |messages: Value| {
        asking(&json!({ "forma": { "a2ui": { "version": 1, "messages": messages } } }))
    };

    let mixed = json!([error("A"), press, { "version": "0.9", "error": {} }, 7, error("B")]);
    let page = read(&asked(mixed), &surfaces).await;
    let codes: Vec<Value> = page
        .errors
        .iter()
        .map(|error| json!(error)["code"].clone())
        .collect();
    assert_eq!(codes, ["A", "B"]);
    assert_eq!(page.asks, Asks::Paint, "a press in the list does nothing");
    assert_eq!(page.ignored.len(), 3, "{:?}", page.ignored);

    let many: Value = (0..40).map(|_| error("A")).collect();
    let page = read(&asked(many), &surfaces).await;
    assert_eq!((page.errors.len(), page.ignored.len()), (32, 1));
    let page = read(&asked(json!({ "messages": [] })), &surfaces).await;
    assert_eq!((page.errors.len(), page.ignored.len()), (0, 1));
}

/// The list of messages that the activity holds after an event, as a client keeps it.
fn follow(content: &mut Vec<Value>, event: &Value) {
    if event["type"] == "ACTIVITY_SNAPSHOT" {
        *content = event["content"]["a2ui_operations"]
            .as_array()
            .expect("a list")
            .clone();
        return;
    }
    assert_eq!(event["type"], "ACTIVITY_DELTA");
    for operation in event["patch"].as_array().expect("a patch") {
        assert_eq!(
            (&operation["op"], &operation["path"]),
            (&json!("add"), &json!("/a2ui_operations/-"))
        );
        content.push(operation["value"].clone());
    }
}

fn page_of(catalogs: &[Arc<Catalog>]) -> Validator {
    Validator::new(catalogs.to_vec(), ValidationConfig::strict())
}

/// What a page shows of a surface.
fn drawn(page: &Validator, surface: &Surface) -> Value {
    let paint = json!(surface.paint().expect("it can be painted"));
    let body = &paint["createSurface"];
    let state = page
        .surface(body["surfaceId"].as_str().expect("an id"))
        .expect("it is there");
    let ids = body["components"].as_array().expect("components").iter();
    let components: BTreeMap<&str, Option<&Value>> = ids
        .map(|component| component["id"].as_str().expect("an id"))
        .map(|id| (id, state.component(id)))
        .collect();
    json!({ "components": components, "data": state.data() })
}

/// The content draws the surface on its own, whatever was sent before: a client may replay it in a new renderer.
#[test]
fn the_log_of_an_activity_draws_the_last_surface_in_a_fresh_page() {
    let (mut changes, mut paints) = (0, 0);
    for seed in 0..40 {
        let mut surfaces = PageSurfaces::default();
        let mut content = Vec::new();
        let mut before: Option<Surface> = None;
        for (index, surface) in pairs::sequence(seed, 12).into_iter().enumerate() {
            // Now and then the page is in doubt and asks for everything.
            let old = before.as_ref().filter(|_| index % 5 != 4);
            let update = surfaces.show(old, &surface).expect("it can be shown");
            if let Some(event) = update.event().map(|event| json!(event)) {
                *(if event["type"] == "ACTIVITY_DELTA" {
                    &mut changes
                } else {
                    &mut paints
                }) += 1;
                follow(&mut content, &event);
            }
            let mut fresh = Validator::new(vec![pairs::basic()], ValidationConfig::outgoing());
            for message in &content {
                assert_eq!(fresh.check(message), Ok(()), "seed {seed}, surface {index}");
            }
            let mut painted = page_of(&[pairs::basic()]);
            painted
                .check(&json!(surface.paint().expect("it can be painted")))
                .expect("a page takes it");
            assert_eq!(
                drawn(&fresh, &surface),
                drawn(&painted, &surface),
                "seed {seed}, surface {index}"
            );
            before = Some(surface);
        }
    }
    assert!(
        changes > 100 && paints > 80,
        "{changes} changes, {paints} paints"
    );
}

/// Boxes, texts, and a grid that takes nothing but cells.
fn grid() -> Arc<Catalog> {
    let children = json!({ "$ref": "common_types.json#/$defs/ChildList" });
    let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
    let catalog = Catalog::from_json(&json!({
        "protocolVersion": "1.0", "catalogId": "own", "components": {
            "Box": { "type": "object", "properties": { "children": children } },
            "Text": { "type": "object", "properties": { "text": text } },
            "Grid": { "type": "object", "allowedChildren": ["Cell"], "properties": { "children": children } },
            "Cell": { "type": "object" } }
    }));
    Arc::new(catalog.expect("the catalog loads"))
}

/// A surface that is long enough for a full paint to be no choice.
fn screen(id: &str, children: &Value, more: &[(&str, &str, Value)]) -> Surface {
    let mut surface = Surface::new(id, &[grid()]).expect("the id is right");
    let long = ("p", "Text", json!({ "text": "x".repeat(900) }));
    let root = ("root", "Box", json!({ "children": children }));
    for (id, component, settings) in [&[root, long], more].concat() {
        surface
            .component(id, component, settings)
            .expect("the component is right");
    }
    surface
}

/// The differ knows the surface before and none before that. What was left behind earlier is in the way of the third.
fn three() -> [Surface; 3] {
    let cells = [
        ("g", "Grid", json!({ "children": ["c"] })),
        ("c", "Cell", json!({})),
    ];
    [
        screen("s", &json!(["g", "p"]), &cells),
        screen("s", &json!(["p"]), &[]),
        screen(
            "s",
            &json!(["c", "p"]),
            &[("c", "Text", json!({ "text": "x" }))],
        ),
    ]
}

#[test]
fn a_change_that_the_page_would_refuse_is_sent_as_a_full_paint() {
    let kind = |update: &SurfaceUpdate| event(update)["type"].clone();
    let [first, second, third] = three();
    let mut surfaces = PageSurfaces::default();
    assert_eq!(
        kind(&surfaces.show(None, &first).expect("shown")),
        "ACTIVITY_SNAPSHOT"
    );
    assert_eq!(
        kind(&surfaces.show(Some(&first), &second).expect("shown")),
        "ACTIVITY_DELTA"
    );
    // From here one server goes on with what it holds, and one with what it saved.
    let mut saved: PageSurfaces =
        serde_json::from_value(json!(surfaces)).expect("it is plain data");
    let repaint = surfaces.show(Some(&second), &third).expect("shown");
    assert_eq!(kind(&repaint), "ACTIVITY_SNAPSHOT");
    let mut page = page_of(&[grid()]);
    assert_eq!(
        page.check(&event(&repaint)["content"]["a2ui_operations"][0]),
        Ok(())
    );
    // After it the page is known again, so the next change is a change.
    assert_eq!(
        kind(&surfaces.show(Some(&third), &second).expect("shown")),
        "ACTIVITY_DELTA"
    );

    // Without the page in memory the change goes out. The page then reports it and asks for a full paint.
    assert_eq!(
        kind(&saved.show(Some(&second), &third).expect("shown")),
        "ACTIVITY_DELTA"
    );
}

#[test]
fn a_full_paint_of_one_surface_leaves_what_is_known_of_another() {
    let two = |id: &str, more: &str| {
        let text = ("c", "Text", json!({ "text": more }));
        screen(id, &json!(["p", "c"]), &[text])
    };
    let mut surfaces = PageSurfaces::default();
    for id in ["one", "two", "one"] {
        let update = surfaces.show(None, &two(id, "old")).expect("shown");
        assert_eq!(event(&update)["type"], "ACTIVITY_SNAPSHOT");
    }
    let update = surfaces.show(Some(&two("two", "old")), &two("two", "new"));
    assert_eq!(event(&update.expect("shown"))["type"], "ACTIVITY_DELTA");
}

#[test]
fn a_page_that_was_loaded_again_with_other_catalogs_can_always_be_painted() {
    let mut surfaces = PageSurfaces::default();
    for index in 0..40 {
        // More than a page holds: they are those of a page that is gone.
        let other = screen(&format!("s{index}"), &json!(["p"]), &[]);
        assert!(surfaces
            .show(None, &other)
            .expect("shown")
            .event()
            .is_some());
    }
    let update = surfaces.show(None, &orders("3 orders")).expect("shown");
    assert_eq!(event(&update), examples()[0]);
    let update = surfaces.show(Some(&orders("3 orders")), &orders("4 orders"));
    assert_eq!(event(&update.expect("shown")), examples()[1]);
}

#[tokio::test]
async fn a_change_goes_out_in_a_later_run_and_nothing_goes_out_for_no_change() {
    let start = || Run::start(Vec::new(), RunIds::new("t1", "r2"), &[], None);
    let mut surfaces = painted();
    let (old, new) = (orders("3 orders"), orders("4 orders"));

    let mut run = start().await.expect("it starts");
    let update = surfaces.show(Some(&old), &new).expect("shown");
    update
        .clone()
        .send(&mut run)
        .await
        .expect("the page has the activity");
    // Two in one run: the second changes what the first left.
    let update_again = surfaces
        .show(Some(&new), &orders("5 orders"))
        .expect("shown");
    update_again
        .send(&mut run)
        .await
        .expect("the page has the activity");
    let events = run.complete().await.expect("it ends");
    let sent: Vec<Value> = events.iter().map(|event| json!(event)).collect();
    assert_eq!(sent.len(), 4);
    assert_eq!(sent[1], examples()[1]);
    assert_eq!(
        sent[2]["patch"][0]["value"]["updateDataModel"]["value"],
        "5 orders"
    );

    // Only the bridge knows that the page has it: the run by itself refuses the change.
    let mut run = start().await.expect("it starts");
    let refused = run.emit(update.event().expect("a change").clone()).await;
    assert!(
        matches!(
            refused,
            Err(RunError::Sequence(SequenceError::NoActivity { .. }))
        ),
        "{refused:?}"
    );

    let update = surfaces.show(Some(&new), &new).expect("shown");
    assert_eq!(update.event(), None);
    update.send(&mut run).await.expect("nothing to send");
    assert_eq!(run.complete().await.expect("it ends").len(), 2);
}

#[tokio::test]
async fn what_a_removed_or_replaced_surface_offered_cannot_be_used() {
    let mut surfaces = painted();
    let press = &examples()[3];
    assert!(matches!(read(press, &surfaces).await.asks, Asks::Action(_)));

    let update = surfaces.remove("orders");
    assert_eq!(
        read(press, &surfaces).await.asks,
        Asks::Refused(ActionError::NotIssued)
    );
    // It leaves nothing on a page that has the surface, and nothing on one that does not.
    let content = event(&update)["content"]["a2ui_operations"].clone();
    // A page refuses a deletion in an activity that did not make the surface, and a client may replay it alone.
    assert_eq!(
        content,
        json!([
            { "version": "1.0", "createSurface": { "surfaceId": "orders" } },
            { "version": "1.0", "deleteSurface": { "surfaceId": "orders" } },
        ])
    );
    let mut page = page_of(&[pairs::basic()]);
    for message in content.as_array().expect("a list") {
        assert_eq!(page.check(message), Ok(()));
    }
    assert_eq!(page.surface_ids().count(), 0);

    let mut done = Surface::new("orders", &[pairs::basic()]).expect("the id is right");
    done.component("root", "Text", json!({ "text": "It is sent." }))
        .expect("the component is right");
    let mut surfaces = painted();
    let _ = surfaces
        .show(Some(&orders("3 orders")), &done)
        .expect("shown");
    assert_eq!(
        read(press, &surfaces).await.asks,
        Asks::Refused(ActionError::NotIssued)
    );
}

#[test]
fn a_surface_that_cannot_be_painted_changes_nothing() {
    let mut surfaces = painted();
    let before = json!(surfaces);
    let mut broken = Surface::new("orders", &[pairs::basic()]).expect("the id is right");
    broken
        .component(
            "root",
            "Button",
            json!({ "child": "gone", "action": { "event": { "name": "x" } } }),
        )
        .expect("one component is right");
    for old in [None, Some(orders("3 orders"))] {
        assert!(surfaces.show(old.as_ref(), &broken).is_err());
    }
    assert_eq!(json!(surfaces), before);
}

/// A page reads no line over 1,048,576 bytes, so a larger event would end this run and every one after it.
#[test]
fn a_surface_that_does_not_fit_into_one_event_is_refused_and_changes_nothing() {
    let sized = |bytes: usize| {
        let text = ("c", "Text", json!({ "text": "y".repeat(bytes) }));
        screen("s", &json!(["p", "c"]), &[text])
    };
    let length = |update: &SurfaceUpdate| {
        let event = update.event().expect("there is something to send");
        frame(event).expect("it nests as deep as it may").len()
    };
    let mut surfaces = PageSurfaces::default();
    let small = sized(1);
    let around = length(&surfaces.show(None, &small).expect("shown")) - 1;

    let most = 1_048_576 - around;
    for old in [None, Some(&small)] {
        let before = json!(surfaces);
        let problems = surfaces.show(old, &sized(most + 1)).expect_err("too large");
        assert_eq!(problems.len(), 1);
        assert_eq!(problems[0].surface_id, "s");
        assert!(
            problems[0].message.contains("1048576 bytes"),
            "{problems:?}"
        );
        assert_eq!(json!(surfaces), before);
        // The page still has the small one, and goes on from it.
        let next = surfaces.show(Some(&small), &sized(2)).expect("shown");
        assert_eq!(event(&next)["type"], "ACTIVITY_DELTA");
        let _back = surfaces.show(Some(&sized(2)), &small).expect("shown");
    }
    let largest = surfaces.show(None, &sized(most)).expect("it fits");
    assert_eq!(length(&largest), 1_048_576);
}

/// A surface with this many numbers in its data, all the same.
fn table(numbers: usize, number: u8) -> Surface {
    let mut surface = Surface::new("s", &[grid()]).expect("the id is right");
    surface
        .component("root", "Box", json!({ "children": [] }))
        .expect("the component is right")
        .data("/rows", json!(vec![number; numbers]))
        .expect("the data is right");
    surface
}

/// A page names a surface while its activity holds 50,000 values, and refuses a change that makes them more than
/// 100,000 (2.4).
#[test]
fn a_change_goes_out_only_while_the_page_has_room_for_its_values() {
    let is_change = |update: &SurfaceUpdate| event(update)["type"] == "ACTIVITY_DELTA";
    // The message, its version, its body, two texts in it and the list are 6.
    for (numbers, fits) in [(49_994, true), (49_995, false)] {
        let mut surfaces = PageSurfaces::default();
        let update = surfaces.show(Some(&table(numbers, 1)), &table(numbers, 2));
        let update = update.expect("shown");
        assert_eq!(is_change(&update), fits, "{numbers}");
        if fits {
            assert_eq!(count_values(&event(&update)["patch"][0]["value"]), 50_000);
        }
    }
    // A text is one value more for every 16 characters.
    let long = |length: usize, letter: &str| orders(&letter.repeat(length * 16));
    for (length, fits) in [(49_994, true), (49_995, false)] {
        let mut surfaces = PageSurfaces::default();
        let update = surfaces.show(Some(&long(length, "a")), &long(length, "b"));
        assert_eq!(is_change(&update.expect("shown")), fits, "{length}");
    }
    // After a paint over that half, what it is over counts too, and so do the content and its list.
    for (numbers, fits) in [(39_980, true), (39_981, false)] {
        let mut surfaces = PageSurfaces::default();
        let whole = table(60_000, 1);
        let paint = event(&surfaces.show(None, &whole).expect("shown"));
        let update = surfaces.show(Some(&whole), &table(numbers, 2));
        let update = update.expect("shown");
        assert_eq!(is_change(&update), fits, "{numbers}");
        if fits {
            let added = count_values(&event(&update)["patch"][0]["value"]);
            assert_eq!(count_values(&paint["content"]) + added, 100_000);
        }
    }
}

/// A page that is loaded again gets the activity as one event, and a thread keeps none that is longer than 1,047,552
/// bytes (2.4).
#[test]
fn a_change_goes_out_only_while_the_thread_can_keep_the_activity_with_it() {
    let text = |letter: &str, bytes: usize| orders(&letter.repeat(bytes));
    let sent = |bytes: usize| {
        let mut surfaces = PageSurfaces::default();
        let (first, second) = (text("a", 500_000), text("b", bytes));
        let paint = surfaces.show(None, &first).expect("shown");
        let change = surfaces.show(Some(&first), &second).expect("shown");
        (event(&paint), event(&change))
    };
    // What the activity holds when the change is at its end, as the event that gives all of it.
    let whole = |(mut paint, change): (Value, Value)| {
        let log = paint["content"]["a2ui_operations"].as_array_mut();
        let added = change["patch"].as_array().expect("a change").iter();
        log.expect("a log")
            .extend(added.map(|it| it["value"].clone()));
        let event = serde_json::from_value(paint).expect("an event");
        frame(&event).expect("it has a frame").len()
    };
    let around = whole(sent(1)) - 1;
    let most = 1_047_552 - around;
    assert_eq!(whole(sent(most)), 1_047_552);
    assert!(is_paint(&sent(most + 1).1));
}

/// What the paint says of a component that was left behind is a value of the content too.
#[test]
fn what_a_paint_says_beside_its_messages_takes_room_like_any_other_value() {
    let left = |numbers, number| {
        let mut whole = json!(table(numbers, number).paint().expect("it is whole"));
        let components = whole["createSurface"]["components"].as_array_mut();
        let more = json!({ "id": "left", "component": "Text", "text": "x" });
        components.expect("components").push(more);
        Surface::from_messages(&[whole], &[grid()]).expect("a surface")
    };
    for (numbers, fits) in [(39_975, true), (39_976, false)] {
        let mut surfaces = PageSurfaces::default();
        let whole = left(60_000, 1);
        let paint = event(&surfaces.show(None, &whole).expect("shown"));
        let update = surfaces.show(Some(&whole), &left(numbers, 2));
        let sent = event(&update.expect("shown"));
        assert_eq!(sent["type"] == "ACTIVITY_DELTA", fits, "{numbers}");
        if fits {
            let added = count_values(&sent["patch"][0]["value"]);
            assert_eq!(count_values(&paint["content"]) + added, 100_000);
        }
    }
}

/// In one run the page cannot ask for a full paint, so the server counts what it adds.
#[test]
fn the_changes_of_one_run_never_fill_an_activity_past_what_a_page_takes() {
    // The page starts with what it may name at most, or with a paint of any size.
    for first in [None, Some(20_000), Some(70_000)] {
        let mut surfaces = PageSurfaces::default();
        let mut held = 50_000;
        let mut before = table(first.unwrap_or(20_000), 0);
        if first.is_some() {
            let paint = surfaces.show(None, &before).expect("shown");
            held = count_values(&event(&paint)["content"]);
        }
        let (mut changes, mut paints) = (0, 0);
        for number in 1..=12 {
            let next = table(20_000, number);
            let update = surfaces.show(Some(&before), &next).expect("shown");
            let sent = event(&update);
            if is_paint(&sent) {
                held = count_values(&sent["content"]);
                paints += 1;
            } else {
                held += count_values(&sent["patch"][0]["value"]);
                assert!(held <= 100_000, "{first:?}, {number}: {held}");
                changes += 1;
            }
            // Nothing new is nothing to send, however full the activity is.
            let again = surfaces.show(Some(&next), &next).expect("shown");
            assert_eq!(again.event(), None);
            before = next;
        }
        assert!(
            changes >= 8 && paints >= 3,
            "{first:?}: {changes}, {paints}"
        );
    }
}

fn is_paint(event: &Value) -> bool {
    event["type"] == "ACTIVITY_SNAPSHOT"
}

/// During a release two versions read one store, and a release can be taken back.
#[tokio::test]
async fn what_a_later_version_saved_is_read() {
    let mut saved = json!(painted());
    let issued = &mut saved["issued"];
    issued["taken"] = json!([{
        "surfaceId": "orders", "componentId": "send", "name": "send_order", "timestamp": "2026-12-23T10:00:00Z", "later": 1
    }]);
    issued["later"] = json!(1);
    issued["surfaces"]["orders"]["later"] = json!(1);
    issued["surfaces"]["orders"]["actions"][0]["later"] = json!(1);
    saved["later"] = json!(1);
    let mut surfaces: PageSurfaces = serde_json::from_value(saved).expect("it reads");
    // And it still knows what was offered, and what was taken.
    let page = read(&examples()[3], &surfaces).await;
    let Asks::Action(action) = &page.asks else {
        panic!("{:?}", page.asks);
    };
    assert_eq!(
        surfaces.issued().take_once(action),
        Err(ActionError::Repeated)
    );
}

/// An endpoint whose agent shows the surface of the state, and what its last run and its page made of that.
mod kept {
    use super::*;
    use forma_ag_ui::ThreadStore;

    type Seen = Arc<std::sync::Mutex<Vec<(PageRequest, PageSurfaces)>>>;

    #[derive(Clone)]
    struct Shop {
        endpoint: RunEndpoint,
        seen: Seen,
    }
    impl FromRef<Shop> for RunEndpoint {
        fn from_ref(shop: &Shop) -> Self {
            shop.endpoint.clone()
        }
    }

    fn total(state: &Value) -> String {
        state["total"].as_str().unwrap_or("nothing").to_owned()
    }

    /// The screen for a total. `45000 rows of 1` brings as many numbers with it: many values in few bytes.
    fn screen_for(total: &str) -> Surface {
        let mut screen = orders(total);
        if let Some((rows, number)) = total.split_once(" rows of ") {
            let [rows, number]: [usize; 2] = [rows, number].map(|it| it.parse().expect("a number"));
            let rows = json!(vec![number; rows]);
            screen.data("/rows", rows).expect("the data is right");
        }
        screen
    }

    fn note() -> Surface {
        let mut note = Surface::new("note", &[pairs::basic()]).expect("the id is right");
        note.component("root", "Text", json!({ "text": "A note" }))
            .expect("the component is right");
        note
    }

    async fn agent(
        State(shop): State<Shop>,
        request: RunRequest<Ada>,
    ) -> Result<RunStream, Rejection> {
        let surfaces = PageSurfaces::of(request.input());
        let page = PageRequest::read(request.input(), &served(), &surfaces, SystemTime::now())?;
        request
            .respond(|input, mut run| async move {
                let mut surfaces = surfaces;
                shop.seen
                    .lock()
                    .expect("no panic")
                    .push((page.clone(), surfaces.clone()));
                let mut old = page.shown("orders").map(|shown| screen_for(&total(shown)));
                let again = surfaces.remove_again(&page);
                let question = input.question().filter(|_| page.asks != Asks::Paint);
                let asked = question.map(|question| json!(question.content));
                let asked = asked.unwrap_or(input.state()["total"].clone());
                // Each line is a surface of its own, and the last one is the state.
                let lines = asked.as_str().unwrap_or("nothing").lines();
                run.state_snapshot(json!({ "total": lines.clone().last() }))
                    .await
                    .expect("sent");
                for gone in again {
                    gone.send(&mut run).await.expect("sent");
                }
                for line in lines {
                    // Two of them are about a second surface.
                    let update = match line {
                        "a note" => Some(surfaces.show(None, &note()).expect("shown")),
                        "no note" => Some(surfaces.remove("note")),
                        _ => None,
                    };
                    if let Some(update) = update {
                        surfaces.keep(&mut run);
                        update.send(&mut run).await.expect("sent");
                        continue;
                    }
                    let new = screen_for(line);
                    let update = surfaces.show(old.as_ref(), &new).expect("shown");
                    surfaces.keep(&mut run);
                    update.send(&mut run).await.expect("sent");
                    old = Some(new);
                }
                run.complete().await.expect("it ends");
            })
            .await
    }

    pub(super) struct Server {
        router: Router,
        seen: Seen,
        pub(super) store: Arc<MemoryThreadStore>,
    }

    impl Server {
        pub(super) fn new() -> Self {
            let store = Arc::new(MemoryThreadStore::new());
            let policy = allow_surfaces(DefaultTrustPolicy::new().allow_state(|_| true));
            let limits = Limits {
                requests_per_minute: usize::MAX,
                ..Limits::default()
            };
            let endpoint = RunEndpoint::new(Arc::clone(&store))
                .policy(policy)
                .limits(limits);
            let seen = Seen::default();
            let shop = Shop {
                endpoint,
                seen: Arc::clone(&seen),
            };
            let router = Router::new().route("/", post(agent)).with_state(shop);
            Self {
                router,
                seen,
                store,
            }
        }

        pub(super) async fn run(&self, run_id: &str, members: Value) -> Vec<Value> {
            let mut input = json!({ "threadId": "t", "runId": run_id, "messages": [] });
            for (name, value) in members.as_object().expect("members") {
                input[name] = value.clone();
            }
            let request = Request::post("/")
                .header("host", "app.example")
                .header("origin", "https://app.example")
                .header("content-type", "application/json")
                .body(Body::from(input.to_string()))
                .expect("a request");
            let response = self.router.clone().oneshot(request).await.expect("served");
            assert_eq!(response.status(), StatusCode::OK);
            let body = to_bytes(response.into_body(), usize::MAX).await;
            let body = body.expect("whole");
            let text = std::str::from_utf8(&body).expect("text");
            let data = text.lines().filter_map(|line| line.strip_prefix("data: "));
            data.map(|json| serde_json::from_str(json).expect("an event"))
                .collect()
        }

        pub(super) fn last(&self) -> (PageRequest, PageSurfaces) {
            let seen = self.seen.lock().expect("no panic");
            seen.last().expect("a run").clone()
        }
    }

    pub(super) fn says(id: &str, words: &str) -> Value {
        json!([{ "id": id, "role": "user", "content": words }])
    }
    fn shows(state: Value) -> Value {
        json!({ "forma": { "surface": { "version": 1, "surfaceId": "orders" } }, "state": state })
    }
    fn is_activity(event: &Value) -> bool {
        let kind = event["type"].as_str();
        kind.is_some_and(|kind| kind.starts_with("ACTIVITY"))
    }
    fn kinds(events: &[Value]) -> Vec<&str> {
        let kinds = events.iter().filter_map(|event| event["type"].as_str());
        kinds.filter(|kind| kind.starts_with("ACTIVITY")).collect()
    }
    fn asking_with(state: Value, messages: Value) -> Value {
        let forma = shows(state.clone())["forma"].clone();
        json!({ "messages": messages, "state": state, "forwardedProps": { "forma": forma } })
    }

    #[tokio::test]
    async fn after_a_replay_the_server_knows_the_page_and_the_next_change_is_small() {
        let server = Server::new();
        server
            .run("r1", json!({ "messages": says("q1", "3 orders") }))
            .await;
        server
            .run(
                "r2",
                asking_with(json!({ "total": "3 orders" }), says("q2", "4 orders")),
            )
            .await;

        let ask = json!({ "forwardedProps": { "forma": { "replay": { "version": 1 } } } });
        let replayed = server.run("r3", ask).await;
        assert_eq!(
            server.seen.lock().expect("no panic").len(),
            2,
            "no agent ran"
        );
        let messages = replayed[2]["messages"].as_array().expect("messages");
        let activity = messages.iter().find(|it| it["role"] == "activity");
        let content = activity.expect("the surface")["content"]["a2ui_operations"].clone();
        let content = content.as_array().expect("a list");
        assert_eq!(content.len(), 2, "a paint and one change");
        let mut page = page_of(&[pairs::basic()]);
        for message in content {
            assert_eq!(page.check(message), Ok(()));
        }
        let mut painted = page_of(&[pairs::basic()]);
        let paint = orders("4 orders").paint().expect("it can be painted");
        assert_eq!(painted.check(&json!(paint)), Ok(()));
        assert_eq!(
            drawn(&page, &orders("4 orders")),
            drawn(&painted, &orders("4 orders"))
        );

        // The page names the surface, with the state that it was given.
        let state = replayed[1]["snapshot"].clone();
        let next = server
            .run("r4", asking_with(state, says("q4", "5 orders")))
            .await;
        assert_eq!(kinds(&next), ["ACTIVITY_DELTA"]);
        // The server holds that page again, and not only what it offers: a change of what is not there does not go out.
        let other = |text: &str| {
            let mut other = Surface::new("other", &[pairs::basic()]).expect("the id is right");
            let settings = json!({ "text": format!("{text}{}", "x".repeat(400)) });
            other
                .component("root", "Text", settings)
                .expect("the component is right");
            other
        };
        let (_, mut surfaces) = server.last();
        let mut saved: PageSurfaces = serde_json::from_value(json!(surfaces)).expect("plain data");
        for (surfaces, kind) in [
            (&mut surfaces, "ACTIVITY_SNAPSHOT"),
            (&mut saved, "ACTIVITY_DELTA"),
        ] {
            let mut two = other("one");
            two.data("/n", json!(1)).expect("data");
            let update = surfaces.show(Some(&other("one")), &two).expect("shown");
            assert_eq!(event(&update)["type"], kind);
        }
    }

    #[tokio::test]
    async fn a_page_with_another_copy_than_the_thread_has_is_painted_in_full() {
        let server = Server::new();
        server
            .run("r1", json!({ "messages": says("q1", "3 orders") }))
            .await;
        // Another tab, whose run says nothing that this one could miss.
        server
            .run(
                "r2",
                asking_with(json!({ "total": "3 orders" }), says("q2", "4 orders")),
            )
            .await;
        for (run, state, kind) in [
            ("r3", "3 orders", "ACTIVITY_SNAPSHOT"),
            ("r4", "5 orders", "ACTIVITY_DELTA"),
            ("r5", "6 orders", "ACTIVITY_DELTA"),
        ] {
            let next: u32 = run[1..].parse().expect("a number");
            let words = says(run, &format!("{} orders", next + 2));
            let state = json!({ "total": state });
            let events = server.run(run, asking_with(state.clone(), words)).await;
            assert_eq!(kinds(&events), [kind], "{run}");
            let (page, _) = server.last();
            assert_eq!(page.shown("orders").is_some(), kind == "ACTIVITY_DELTA");
        }
    }

    /// BRIDGE.md 4.1 and 4.6. Here the page holds the state, and no run has to draw what it changed of it. So what the
    /// page names beside the first surface may have been drawn from another state, and is painted.
    #[tokio::test]
    async fn where_the_state_is_the_pages_only_the_surface_with_its_state_is_sent_changes() {
        let server = Server::new();
        let words = says("q1", "a note\n3 orders");
        server.run("r1", json!({ "messages": words })).await;
        let mut next = asking_with(json!({ "total": "3 orders" }), says("q2", "4 orders"));
        next["forwardedProps"]["forma"]["surface"]["others"] = json!(["note"]);
        assert_eq!(kinds(&server.run("r2", next).await), ["ACTIVITY_DELTA"]);
        let (page, mut surfaces) = server.last();
        assert!(page.ignored.is_empty(), "{:?}", page.ignored);
        assert!(surfaces.shown(&page, "orders").is_some());
        assert!(surfaces.shown(&page, "note").is_none());
    }

    /// What a page that applies these events shows: its activities by their id, and the surfaces they draw.
    #[derive(Default)]
    struct Tab(BTreeMap<String, Vec<Value>>);

    impl Tab {
        fn take(&mut self, events: &[Value]) {
            for event in events {
                if event["type"] == "MESSAGES_SNAPSHOT" {
                    // What a snapshot leaves out goes, and the activities of the page with it.
                    let messages = event["messages"].as_array().expect("messages");
                    let shown = messages.iter().filter(|it| it["role"] == "activity");
                    self.0 = shown
                        .map(|it| {
                            let id = it["id"].as_str().expect("an id").to_owned();
                            let content = it["content"]["a2ui_operations"].as_array();
                            (id, content.expect("a list").clone())
                        })
                        .collect();
                } else if is_activity(event) {
                    let id = event["messageId"].as_str().expect("an id").to_owned();
                    follow(self.0.entry(id).or_default(), event);
                }
            }
        }

        fn surfaces(&self) -> Vec<String> {
            let mut page = page_of(&[pairs::basic()]);
            for message in self.0.values().flatten() {
                assert_eq!(page.check(message), Ok(()));
            }
            page.surface_ids().map(str::to_owned).collect()
        }
    }

    /// BRIDGE.md 2.7. The first tab has said that it has everything, so no removal is sent again.
    #[tokio::test]
    async fn a_surface_that_another_tab_took_away_goes_with_the_next_run_after_one_with_words() {
        let orders = |number: u32| json!({ "total": format!("{number} orders") });
        let replay = json!({ "forwardedProps": { "forma": { "replay": { "version": 1 } } } });
        let taking = "no note\n3 orders";
        let paint = json!({ "forma": { "paint": { "version": 1 } } });
        for (removal, says_something) in [
            (json!({ "messages": says("q2", taking) }), true),
            (
                json!({ "state": { "total": taking }, "forwardedProps": paint }),
                false,
            ),
        ] {
            let server = Server::new();
            server
                .run("r1", json!({ "messages": says("q1", "a note\n3 orders") }))
                .await;
            let mut second = Tab::default();
            second.take(&server.run("r2", replay.clone()).await);
            assert_eq!(second.surfaces(), ["note", "orders"]);

            server.run("r3", removal).await;
            let mut nothing_new = asking_with(orders(3), json!([]));
            nothing_new["forwardedProps"]["forma"]["paint"] = paint["forma"]["paint"].clone();
            let sure = server.run("r4", nothing_new).await;
            assert_eq!(kinds(&sure), [""; 0]);

            // The second tab names what it has: the first words, and now its own.
            let words = json!([says("q1", "a note\n3 orders")[0], says("q5", "4 orders")[0]]);
            let next = server
                .run("r5", asking_with(orders(3), words.clone()))
                .await;
            second.take(&next);
            let brought = next.iter().any(|it| it["type"] == "MESSAGES_SNAPSHOT");
            assert_eq!(brought, says_something);
            if !says_something {
                // Nothing showed that it missed a run. The next words of the first tab do.
                assert_eq!(second.surfaces(), ["note", "orders"]);
                server
                    .run("r6", json!({ "messages": says("q6", "5 orders") }))
                    .await;
                let words = json!([words[0], words[1], says("q7", "6 orders")[0]]);
                second.take(&server.run("r7", asking_with(orders(4), words)).await);
            }
            assert_eq!(second.surfaces(), ["orders"]);
        }
    }

    #[tokio::test]
    async fn the_log_of_a_surface_stays_under_its_bound_after_10_000_changes() {
        let mut surfaces = PageSurfaces::default();
        let mut content = Vec::new();
        let mut before = None;
        let (mut paints, mut longest) = (0, 0);
        for n in 0..10_000 {
            let surface = orders(&format!("{n} orders"));
            let update = surfaces.show(before.as_ref(), &surface).expect("shown");
            let event = event(&update);
            paints += usize::from(event["type"] == "ACTIVITY_SNAPSHOT");
            follow(&mut content, &event);
            longest = longest.max(content.len());
            before = Some(surface);
            if n % 1_000 == 999 {
                // Read back in between, as from a store.
                surfaces = serde_json::from_value(json!(surfaces)).expect("it is plain data");
                let mut page = page_of(&[pairs::basic()]);
                assert!(content.iter().all(|message| page.check(message).is_ok()));
                assert_eq!(
                    page.surface("orders").expect("there").data()["total"],
                    json!(format!("{n} orders"))
                );
            }
        }
        // One snapshot and 256 changes.
        assert_eq!((longest, paints), (257, 10_000_usize.div_ceil(257)));
        assert!(json!(surfaces).to_string().len() < 2_000);
    }

    /// Such a page does not follow BRIDGE.md 2.4, or is of another release. A change would end its run.
    #[tokio::test]
    async fn a_page_that_names_a_surface_with_too_many_values_gets_all_of_it() {
        for (rows, kind) in [(60_000, "ACTIVITY_SNAPSHOT"), (45_000, "ACTIVITY_DELTA")] {
            let server = Server::new();
            let (first, second) = (format!("{rows} rows of 1"), "45000 rows of 2".to_owned());
            let mut content = Vec::new();
            let painted = server
                .run("r1", json!({ "messages": says("q1", &first) }))
                .await;
            let next = server
                .run(
                    "r2",
                    asking_with(json!({ "total": first }), says("q2", &second)),
                )
                .await;
            assert_eq!(kinds(&next), [kind]);
            for event in painted.iter().chain(&next).filter(|it| is_activity(it)) {
                follow(&mut content, event);
            }
            assert!(count_values(&json!({ "a2ui_operations": content })) <= 100_000);
        }
    }

    /// All that bounds an activity holds together, in a thread that is read back for each run.
    #[tokio::test]
    async fn a_long_conversation_of_small_and_large_changes_never_goes_past_what_a_page_takes() {
        let server = Server::new();
        let mut seed = 7_u64;
        let mut next = |below: u64| {
            seed = (seed * 1_103_515 + 12_345) % 2_147_483;
            usize::try_from(seed % below).expect("it is small")
        };
        let mut content: Vec<Value> = Vec::new();
        let (mut held, mut state) = (0, json!({}));
        // Of the paints that the page did not ask for: how many were due for the values, and how many for the messages.
        let (mut changes, mut asked, mut full, mut long) = (0, 0, 0, 0);
        for run in 0..24 {
            // One run is long, and some have long lists.
            let is_large = run % 6 == 0;
            let updates = match run {
                10 => 280,
                _ if is_large => 4,
                _ => 1 + next(4),
            };
            let sizes = (0..updates).map(|_| match is_large {
                true => 7_990 + next(16_000),
                false => next(4),
            });
            let lines: Vec<String> = sizes
                .enumerate()
                .map(|(n, size)| match is_large {
                    true => format!("{size} rows of {n}"),
                    false => format!("{run}.{n} {}", "x".repeat(size * 16)),
                })
                .collect();
            let words = says(&format!("q{run}"), &lines.join("\n"));
            // As the bridge of the page does.
            let names = !content.is_empty() && content.len() <= 200 && held <= 50_000;
            let request = if names {
                asking_with(state.clone(), words)
            } else {
                json!({ "messages": words, "state": state })
            };
            let events = server.run(&format!("r{run}"), request).await;
            assert_eq!(events.last().expect("an end")["type"], "RUN_FINISHED");

            let updates: Vec<&Value> = events.iter().filter(|it| is_activity(it)).collect();
            assert_eq!(updates.len(), lines.len(), "run {run}");
            for (n, (event, line)) in updates.into_iter().zip(&lines).enumerate() {
                let (messages, values) = (content.len(), held);
                follow(&mut content, event);
                held = if is_paint(event) {
                    count_values(&event["content"])
                } else {
                    let added = event["patch"].as_array().expect("a change").iter();
                    values + added.map(|it| count_values(&it["value"])).sum::<usize>()
                };
                if !is_paint(event) {
                    changes += 1;
                    assert!(content.len() <= 257 && held <= 100_000, "run {run}");
                } else if n == 0 && !names {
                    asked += 1;
                } else if messages > 256 {
                    long += 1;
                } else {
                    // The messages of the change, and what the page held, are over the half that is left for changes.
                    let rows = line.split_once(" rows of ");
                    let rows = rows.map_or(0, |(rows, _)| rows.parse().expect("a number"));
                    let added = 6 + line.len() / 16 + 6 + rows;
                    assert!(values + added > 50_000, "run {run}, {n}");
                    full += 1;
                }
            }
            state = json!({ "total": lines.last() });
            if run % 10 == 0 {
                let mut page = page_of(&[pairs::basic()]);
                assert!(content.iter().all(|message| page.check(message).is_ok()));
                let data = page.surface("orders").expect("there").data();
                assert_eq!(data["total"], state["total"]);
            }
        }
        assert!(
            changes > 290 && asked > 1 && full > 1 && long > 0,
            "{changes} changes; paints: {asked} asked for, {full} full, {long} long"
        );
    }

    #[tokio::test]
    async fn what_a_surface_offers_goes_with_its_thread() {
        let server = Server::new();
        server
            .run("r1", json!({ "messages": says("q1", "3 orders") }))
            .await;
        let press = examples()[3]["forwardedProps"]["a2uiAction"].clone();
        let press = |run: &str| {
            (
                run.to_owned(),
                json!({ "forwardedProps": { "a2uiAction": press } }),
            )
        };
        let (run, request) = press("r2");
        server.run(&run, request).await;
        assert!(matches!(server.last().0.asks, Asks::Action(_)));
        server.store.delete("ada", "t").await.expect("deleted");
        let (run, request) = press("r3");
        server.run(&run, request).await;
        assert_eq!(server.last().0.asks, Asks::Refused(ActionError::NotIssued));
    }
}

/// A surface that is written message by message while its run is open, as a model's is (`agent::Stream`).
mod written {
    use super::*;

    fn message(kind: &str, body: Value) -> Value {
        json!({ "version": "1.0", kind: body })
    }

    /// The first example as a writer of its own gives it: the surface, then each component, then its data.
    fn orders_in_parts() -> Vec<Value> {
        let whole = json!(orders("3 orders").paint().expect("it is whole"));
        let whole = &whole["createSurface"];
        let settings = json!({ "surfaceId": "orders", "catalogId": whole["catalogId"], "sendDataModel": true });
        let mut parts = vec![message("createSurface", settings)];
        for component in whole["components"].as_array().expect("components") {
            let body = json!({ "surfaceId": "orders", "components": [component] });
            parts.push(message("updateComponents", body));
        }
        for (name, value) in whole["dataModel"].as_object().expect("data") {
            let body = json!({ "surfaceId": "orders", "path": format!("/{name}"), "value": value });
            parts.push(message("updateDataModel", body));
        }
        parts
    }

    fn label(text: &str) -> Value {
        let label = json!({ "id": "send_label", "component": "Text", "text": text });
        message(
            "updateComponents",
            json!({ "surfaceId": "orders", "components": [label] }),
        )
    }

    /// What the page still lacks when the drawing is over.
    fn left(surfaces: &mut PageSurfaces, page: &Validator) -> Option<Event> {
        let left = surfaces.written(page, "orders").expect("it fits");
        left.event().cloned()
    }

    fn held(page: &Validator) -> Value {
        let Some(surface) = page.surface("orders") else {
            return Value::Null;
        };
        let mut ids: Vec<&str> = surface.component_ids().collect();
        ids.sort_unstable();
        let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
        json!({ "returns": surface.sends_data_model(), "components": components, "data": surface.data() })
    }

    /// A client that reads the events as the standard has them: a snapshot is all there is, a change adds to it.
    #[derive(Default)]
    struct Client(Vec<Value>);

    impl Client {
        fn hear(&mut self, update: &SurfaceUpdate) -> &'static str {
            let Some(event) = update.event() else {
                return "nothing";
            };
            let event = json!(event);
            if event["type"] == "ACTIVITY_SNAPSHOT" {
                self.0 = event["content"]["a2ui_operations"]
                    .as_array()
                    .expect("messages")
                    .clone();
                return "ACTIVITY_SNAPSHOT";
            }
            for operation in event["patch"].as_array().expect("a patch") {
                assert_eq!(
                    (&operation["op"], &operation["path"]),
                    (&json!("add"), &json!("/a2ui_operations/-"))
                );
                self.0.push(operation["value"].clone());
            }
            "ACTIVITY_DELTA"
        }

        /// What a page draws of all that it heard, which never had anything else.
        fn page(&self) -> Validator {
            let mut page = Validator::new(vec![pairs::basic()], ValidationConfig::forma());
            for message in &self.0 {
                assert_eq!(page.check(message), Ok(()), "{message}");
            }
            page
        }
    }

    #[tokio::test]
    async fn a_surface_that_is_written_message_by_message_goes_out_in_full_once_and_then_as_changes(
    ) {
        let mut surfaces = PageSurfaces::default();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let (mut client, mut heard) = (Client::default(), Vec::new());
        for part in orders_in_parts() {
            assert_eq!(page.check(&part), Ok(()));
            let update = surfaces.add(&request, &page, "orders", &[part]);
            heard.push(client.hear(&update.expect("it fits")));
            // After every message the client holds what the writer's page holds, and it could have begun here.
            assert_eq!(held(&client.page()), held(&page));
        }
        assert_eq!(heard[0], "ACTIVITY_SNAPSHOT");
        assert_eq!(heard.len(), 1 + 5 + 2);
        assert!(
            heard[1..].iter().all(|kind| *kind == "ACTIVITY_DELTA"),
            "{heard:?}"
        );
        let mut painted = Validator::new(vec![pairs::basic()], ValidationConfig::outgoing());
        let whole = json!(orders("3 orders").paint().expect("it is whole"));
        assert_eq!(painted.check(&whole), Ok(()));
        assert_eq!(held(&page), held(&painted));
        // The copy that the thread keeps took the same, so a later change is checked against it.
        assert_eq!(held(&surfaces.page(&request.catalogs)), held(&page));

        assert_eq!(left(&mut surfaces, &page), None);

        // The next run. A page that asks for the changes of this surface gets the first message as a change.
        let wants_changes = read(&examples()[3], &surfaces).await;
        assert!(wants_changes.shown("orders").is_some());
        assert_eq!(page.check(&label("Order")), Ok(()));
        let update = surfaces.add(&wants_changes, &page, "orders", &[label("Order")]);
        assert_eq!(event(&update.expect("it fits"))["type"], "ACTIVITY_DELTA");
        // Every other page gets all of it first, as `page` holds it, and what follows as changes.
        let mut later: PageSurfaces = serde_json::from_value(json!(surfaces)).expect("it reads");
        let mut client = Client::default();
        for (text, kind) in [("Buy", "ACTIVITY_SNAPSHOT"), ("Pay", "ACTIVITY_DELTA")] {
            assert_eq!(page.check(&label(text)), Ok(()));
            let update = later.add(&request, &page, "orders", &[label(text)]);
            assert_eq!(client.hear(&update.expect("it fits")), kind);
            assert_eq!(held(&client.page()), held(&page));
        }
        // A server that was started again knows nothing of the page, and its writer creates the surface. The page
        // may still have one, so it gets a full paint, which takes the place of whatever it has.
        let mut forgot = PageSurfaces::default();
        let mut empty = forgot.page(&wants_changes.catalogs);
        let create = &orders_in_parts()[0];
        assert_eq!(empty.check(create), Ok(()));
        let update = forgot.add(
            &wants_changes,
            &empty,
            "orders",
            std::slice::from_ref(create),
        );
        assert_eq!(
            event(&update.expect("it fits"))["type"],
            "ACTIVITY_SNAPSHOT"
        );
        let all = json!(client.0);
        assert_eq!(
            all[0]["createSurface"]["sendDataModel"],
            json!(true),
            "as the thread created it: {all}"
        );
    }

    /// A page reports what nothing reaches as the agent's mistake, and does not where the paint says who left it (2.3).
    #[tokio::test]
    async fn a_full_paint_says_when_an_update_left_a_component_behind_and_only_then() {
        let says =
            |update: &SurfaceUpdate| event(update)["content"].get("forma.leftBehind").cloned();
        let request = read(&asking(&json!({})), &PageSurfaces::default()).await;
        let mut surfaces = PageSurfaces::default();
        let mut page = surfaces.page(&request.catalogs);
        let mut send = |page: &mut Validator, part: Value| {
            assert_eq!(page.check(&part), Ok(()));
            let update = surfaces.add(&request, page, "orders", &[part]);
            (update.expect("it fits"), surfaces.clone())
        };
        // A creation is all new. What nothing names in it is the writer's own mistake.
        let whole = json!(orders("3 orders").paint().expect("it is whole"));
        let mut with_more = whole.clone();
        let components = with_more["createSurface"]["components"].as_array_mut();
        components
            .expect("components")
            .push(json!({ "id": "lost", "component": "Text", "text": "x" }));
        assert_eq!(says(&send(&mut page.clone(), with_more).0), None);
        assert_eq!(says(&send(&mut page, whole).0), None);

        // An update takes the button off. The page that has the surface gets it as a change.
        let root = json!({ "id": "root", "component": "Column", "children": ["total"] });
        let less = message(
            "updateComponents",
            json!({ "surfaceId": "orders", "components": [root] }),
        );
        let (update, after) = send(&mut page, less);
        assert_eq!(event(&update)["type"], "ACTIVITY_DELTA");
        // In a later run every other page gets all of it, from whoever writes it and from the application's own code.
        let mut later: PageSurfaces = serde_json::from_value(json!(after)).expect("it reads");
        assert_eq!(page.check(&label("Order")), Ok(()));
        let update = later.add(&request, &page, "orders", &[label("Order")]);
        assert_eq!(says(&update.expect("it fits")), Some(json!(true)));

        let surface = Surface::from_messages(
            &[
                json!({ "version": "1.0", "createSurface": { "surfaceId": "orders", "catalogId": request.catalogs[0].id(), "components": [
                { "id": "root", "component": "Text", "text": "x" }, { "id": "left", "component": "Text", "text": "y" },
            ] } }),
            ],
            &request.catalogs,
        );
        let shown = PageSurfaces::default().show(None, &surface.expect("a surface"));
        let shown = shown.expect("it is shown");
        assert_eq!(says(&shown), Some(json!(true)));
        let shown = PageSurfaces::default().show(None, &orders("3 orders"));
        assert_eq!(says(&shown.expect("it is shown")), None);
        assert_eq!(says(&later.remove("orders")), None);
    }

    #[tokio::test]
    async fn nothing_on_a_surface_can_be_used_while_it_is_written_or_after_its_run_was_dropped() {
        let mut surfaces = painted();
        let press = &examples()[3];
        assert!(matches!(read(press, &surfaces).await.asks, Asks::Action(_)));

        // A writer changes what the button says. Its action is the old one until the writer gets to it, or for ever.
        let request = read(press, &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        assert_eq!(page.check(&label("Keep my order")), Ok(()));
        let update = surfaces.add(&request, &page, "orders", &[label("Keep my order")]);
        assert_eq!(event(&update.expect("it fits"))["type"], "ACTIVITY_DELTA");
        assert_eq!(surfaces.unwritten(), ["orders"]);

        // The run is dropped here. The thread kept this, and the next request reads it.
        let kept: PageSurfaces = serde_json::from_value(json!(surfaces)).expect("it reads");
        assert_eq!(kept.unwritten(), ["orders"]);
        let pressed = read(press, &kept).await;
        assert_eq!(pressed.asks, Asks::Refused(ActionError::NotIssued));
        // What a person typed there still comes back: the surface is on the page.
        assert!(pressed.data.is_some());

        // The writer came to its end instead.
        assert_eq!(left(&mut surfaces, &page), None);
        assert_eq!(surfaces.unwritten(), Vec::<String>::new());
        assert!(matches!(read(press, &surfaces).await.asks, Asks::Action(_)));
        let kept: PageSurfaces = serde_json::from_value(json!(surfaces)).expect("it reads");
        assert_eq!(kept.unwritten(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn messages_that_delete_a_written_surface_take_it_off_the_page_and_are_repeated_if_they_are_lost(
    ) {
        let mut surfaces = painted();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let parts = [
            label("Gone soon"),
            message("deleteSurface", json!({ "surfaceId": "orders" })),
        ];
        let mut client = Client::default();
        for part in parts {
            assert_eq!(page.check(&part), Ok(()));
            let update = surfaces.add(&request, &page, "orders", &[part]);
            client.hear(&update.expect("it fits"));
        }
        assert!(client.page().surface("orders").is_none());
        assert_eq!(surfaces.unwritten(), Vec::<String>::new());
        assert_eq!(
            read(&examples()[3], &surfaces).await.asks,
            Asks::Refused(ActionError::NotIssued)
        );
        // A page that lost that run is told once more.
        assert_eq!(
            surfaces.remove_again(&request),
            [PageSurfaces::default().remove("orders")]
        );
    }

    /// The page lacks what did not go out, so a change would have nothing to add to: also on a page that had the
    /// surface before the run, and asked for its changes.
    #[tokio::test]
    async fn after_messages_that_did_not_fit_the_page_gets_the_surface_in_full() {
        let text = |bytes: usize| json!("x".repeat(bytes));
        let write = |name: &str, value: Value| {
            let body = json!({ "surfaceId": "orders", "path": name, "value": value });
            message("updateDataModel", body)
        };
        let press = &examples()[3];
        for had_it in [false, true] {
            let mut surfaces = painted();
            let asks = if had_it {
                press.clone()
            } else {
                asking(&json!({}))
            };
            let request = read(&asks, &surfaces).await;
            assert_eq!(request.shown("orders").is_some(), had_it);
            let mut page = surfaces.page(&request.catalogs);
            let mut add = |surfaces: &mut PageSurfaces, messages: &[Value]| {
                for message in messages {
                    assert_eq!(page.check(message), Ok(()));
                }
                (
                    surfaces.add(&request, &page, "orders", messages),
                    page.clone(),
                )
            };

            let large = [write("/a", text(700_000)), write("/b", text(700_000))];
            let (refused, page) = add(&mut surfaces, &large);
            assert!(refused.is_err());
            // Nothing on it can be used, whatever the application says of it.
            assert!(surfaces.written(&page, "orders").is_err());
            assert_eq!(surfaces.unwritten(), ["orders"]);
            assert!(matches!(
                read(press, &surfaces).await.asks,
                Asks::Refused(_)
            ));

            let mut client = Client::default();
            let (update, page) = add(&mut surfaces, &[write("/a", text(7))]);
            let kind = client.hear(&update.expect("it fits now"));
            assert_eq!(kind, "ACTIVITY_SNAPSHOT", "had it: {had_it}");
            assert_eq!(held(&client.page()), held(&page));
            let (update, page) = add(&mut surfaces, &[write("/b", text(7))]);
            assert_eq!(client.hear(&update.expect("it fits")), "ACTIVITY_DELTA");
            assert_eq!(held(&client.page()), held(&page));
            assert_eq!(left(&mut surfaces, &page), None);
            assert_eq!(surfaces.unwritten(), Vec::<String>::new());
            assert!(matches!(read(press, &surfaces).await.asks, Asks::Action(_)));
        }
    }

    #[tokio::test]
    async fn a_surface_that_is_written_never_fills_an_activity_past_what_a_page_takes() {
        let mut surfaces = PageSurfaces::default();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let mut client = Client::default();
        let parts = orders_in_parts();
        // Six hundred small changes, and now and then one of 20,000 values.
        let small = (0..600).map(|turn| label(&format!("Send {turn}")));
        let rows = |turn: usize| json!((0..20_000).map(|row| row + turn).collect::<Vec<_>>());
        let write = |turn| {
            message(
                "updateDataModel",
                json!({ "surfaceId": "orders", "path": "/rows", "value": rows(turn) }),
            )
        };
        let (mut most, mut since, mut paints) = (0, 0, 0);
        for (turn, part) in parts.into_iter().chain(small).enumerate() {
            let large = (turn % 97 == 96).then(|| write(turn));
            for part in [Some(part), large].into_iter().flatten() {
                assert_eq!(page.check(&part), Ok(()));
                let update = surfaces.add(&request, &page, "orders", &[part]);
                since = match client.hear(&update.expect("it fits")) {
                    "ACTIVITY_SNAPSHOT" => {
                        paints += 1;
                        0
                    }
                    _ => since + 1,
                };
                most = most.max(count_values(&json!({ "a2ui_operations": client.0 })));
                assert!(since <= 256, "{since} changes since the last full paint");
            }
        }
        assert_eq!(held(&client.page()), held(&page));
        // A page takes 100,000 values in an activity.
        assert!(most <= 100_000 && most > 50_000, "{most}");
        assert!((3..20).contains(&paints), "{paints} full paints");
    }
    fn rows(numbers: usize) -> Value {
        let rows = json!({ "surfaceId": "orders", "path": "/rows", "value": vec![0; numbers] });
        message("updateDataModel", rows)
    }

    /// A page takes no change of such a surface, so each one would be a full paint: half a gigabyte for this answer.
    #[tokio::test]
    async fn small_messages_to_a_surface_with_very_much_data_do_not_send_all_of_it_each_time() {
        let mut surfaces = PageSurfaces::default();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let mut client = Client::default();
        let small = (0..2_000).map(|turn| label(&format!("Send {turn}")));
        let (mut paints, mut waited) = (0, 0);
        for part in orders_in_parts()
            .into_iter()
            .chain([rows(120_000)])
            .chain(small)
        {
            assert_eq!(page.check(&part), Ok(()));
            let update = surfaces.add(&request, &page, "orders", &[part]);
            match client.hear(&update.expect("it fits")) {
                "ACTIVITY_SNAPSHOT" => {
                    paints += 1;
                    // The first one, the one with the data, and then after 256, 512 and 1,024 messages.
                    assert!(paints <= 6, "one more full paint");
                    assert_eq!(held(&client.page()), held(&page));
                }
                "nothing" => waited += 1,
                _ => {}
            }
        }
        assert!(paints >= 3, "{paints} full paints");
        assert!(waited > 1_900, "{waited} messages waited");
        // The page lacks the last of them until the drawing is over.
        assert_ne!(held(&client.page()), held(&page));
        // A surface that the handler shows then is no change of what the page has.
        let (mut shown, small) = (surfaces.clone(), orders("5 orders"));
        let update = shown.show(Some(&small), &small).expect("it fits");
        assert_eq!(event(&update)["type"], "ACTIVITY_SNAPSHOT");
        let rest = surfaces.written(&page, "orders").expect("it fits");
        assert_eq!(client.hear(&rest), "ACTIVITY_SNAPSHOT");
        assert_eq!(held(&client.page()), held(&page));
        assert_eq!(left(&mut surfaces, &page), None);
        assert!(matches!(
            read(&examples()[3], &surfaces).await.asks,
            Asks::Action(_)
        ));
    }

    /// The page goes on with a log that is too long for a thread. So that the thread has the surface too, all of it goes
    /// out once when it is written.
    #[tokio::test]
    async fn a_surface_whose_messages_are_too_long_for_its_thread_goes_out_whole_at_its_end() {
        for (notes, end) in [(2, "nothing"), (3, "ACTIVITY_SNAPSHOT")] {
            let mut surfaces = PageSurfaces::default();
            let request = read(&asking(&json!({})), &surfaces).await;
            let mut page = surfaces.page(&request.catalogs);
            let mut client = Client::default();
            let note = |letter: &str, bytes: usize| {
                let body = json!({ "surfaceId": "orders", "path": "/note", "value": letter.repeat(bytes) });
                message("updateDataModel", body)
            };
            let mut first = orders_in_parts();
            first.push(note("a", 600_000));
            let changes = ["b", "c", "d"][..notes]
                .iter()
                .map(|it| vec![note(it, 200_000)]);
            let mut heard = Vec::new();
            for parts in [first].into_iter().chain(changes) {
                for part in &parts {
                    assert_eq!(page.check(part), Ok(()));
                }
                let update = surfaces.add(&request, &page, "orders", &parts);
                heard.push(client.hear(&update.expect("it fits")));
            }
            assert_eq!(heard[0], "ACTIVITY_SNAPSHOT");
            assert_eq!(heard[1..], vec!["ACTIVITY_DELTA"; notes]);
            let rest = surfaces.written(&page, "orders").expect("it fits");
            assert_eq!(client.hear(&rest), end);
            assert!(held(&client.page()) == held(&page));
            assert_eq!(left(&mut surfaces, &page), None);
        }
    }

    /// Large messages are no such case: what is sent stays in proportion to what came.
    #[tokio::test]
    async fn a_surface_whose_data_comes_in_large_messages_goes_on_arriving() {
        let mut surfaces = PageSurfaces::default();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let mut client = Client::default();
        let mut waited = 0;
        for part in orders_in_parts()
            .into_iter()
            .chain((0..20).map(|turn| rows(60_000 + turn)))
        {
            assert_eq!(page.check(&part), Ok(()));
            let update = surfaces.add(&request, &page, "orders", &[part]);
            match client.hear(&update.expect("it fits")) {
                "nothing" => waited += 1,
                _ => {
                    waited = 0;
                    assert_eq!(held(&client.page()), held(&page));
                }
            }
            assert!(waited <= 1, "{waited} large messages waited");
        }
    }

    #[tokio::test]
    async fn a_surface_that_does_not_fit_is_tried_again_less_and_less_often() {
        let mut surfaces = PageSurfaces::default();
        let request = read(&asking(&json!({})), &surfaces).await;
        let mut page = surfaces.page(&request.catalogs);
        let write = |name: &str, bytes: usize| {
            let text = "x".repeat(bytes);
            let body = json!({ "surfaceId": "orders", "path": name, "value": text });
            message("updateDataModel", body)
        };
        let mut add = |parts: &[Value]| {
            for part in parts {
                assert_eq!(page.check(part), Ok(()));
            }
            let update = surfaces.add(&request, &page, "orders", parts);
            update.map(|update| Client::default().hear(&update))
        };
        assert!(add(&orders_in_parts()).is_ok());
        assert!(add(&[write("/a", 700_000), write("/b", 700_000)]).is_err());
        // The next message is tried, the one after it is not, although it would fit now, and the third is.
        assert!(add(&[label("Send 1")]).is_err());
        assert!(add(&[write("/a", 1)]).is_err());
        assert_eq!(add(&[label("Send 2")]), Ok("ACTIVITY_SNAPSHOT"));
        assert_eq!(add(&[label("Send 3")]), Ok("ACTIVITY_DELTA"));

        // Refused again, twice. Then the handler shows a small surface in its place, and the model goes on from that.
        assert!(add(&[write("/a", 700_000), write("/b", 700_000)]).is_err());
        assert!(add(&[label("Send 4")]).is_err());
        assert!(surfaces.written(&page, "orders").is_err());
        let small = orders("5 orders");
        for old in [None, Some(&small)] {
            let mut surfaces = surfaces.clone();
            let mut client = Client::default();
            // The page has nothing that a change could be added to, whatever the handler takes it to show.
            let update = surfaces.show(old, &small).expect("it fits");
            assert_eq!(client.hear(&update), "ACTIVITY_SNAPSHOT");
            assert_eq!(surfaces.unwritten(), Vec::<String>::new());
            let mut page = surfaces.page(&request.catalogs);
            for turn in 0..6 {
                let part = label(&format!("Go {turn}"));
                assert_eq!(page.check(&part), Ok(()));
                let update = surfaces.add(&request, &page, "orders", &[part]);
                assert_eq!(client.hear(&update.expect("it fits")), "ACTIVITY_DELTA");
                assert_eq!(held(&client.page()), held(&page));
            }
            let rest = surfaces.written(&page, "orders").expect("it fits");
            assert_eq!(client.hear(&rest), "nothing");
            // One that grows too large after that is refused as the first one was, and tried at the next message.
            let large = [write("/a", 700_000), write("/b", 700_000)];
            large.iter().for_each(|part| drop(page.check(part)));
            assert!(surfaces.add(&request, &page, "orders", &large).is_err());
            let less = [write("/a", 1)];
            assert_eq!(page.check(&less[0]), Ok(()));
            let update = surfaces.add(&request, &page, "orders", &less);
            assert_eq!(client.hear(&update.expect("it fits")), "ACTIVITY_SNAPSHOT");
        }
    }
}

/// A surface that a page handler wrote into a document, and a run that goes on from it.
#[cfg(feature = "ssr")]
mod served_in_a_document {
    use super::kept::{says, Server};
    use super::*;
    use forma_ag_ui::ThreadStore;

    /// The total and the label of the button, as a page has them.
    fn shown(messages: &Value) -> (Value, Value) {
        let mut page = Validator::new(vec![pairs::basic()], ValidationConfig::forma());
        for message in messages.as_array().expect("messages") {
            assert_eq!(page.check(message), Ok(()));
        }
        read_from(&page)
    }

    fn read_from(page: &Validator) -> (Value, Value) {
        let surface = page.surface("orders").expect("the surface");
        let label = surface.component("send_label").expect("the label");
        (surface.data()["total"].clone(), label["text"].clone())
    }

    #[tokio::test]
    async fn a_model_changes_a_served_surface_only_when_the_run_has_sent_it_first() {
        let server = Server::new();
        // A run painted three orders. Then somebody loads the page, and there are five.
        server
            .run("r1", json!({ "messages": says("m1", "3 orders") }))
            .await;
        let stage = support::Stage::new();
        let stored = server.store.load("ada", "t").await.expect("it works");
        let stored = stored.expect("the thread");
        let mut thread = stored.thread;
        let mut surfaces = PageSurfaces::of_thread(&thread);
        let five = orders("5 orders");
        surfaces
            .serve(&five, None, &stage.views, &support::page())
            .expect("html");
        surfaces.keep_in(&mut thread);
        let saved = server
            .store
            .save("ada", "t", Some(stored.revision), &thread);
        saved.await.expect("saved");

        server
            .run("r2", json!({ "messages": says("m2", "5 orders") }))
            .await;
        let (request, at_the_start) = server.last();
        let words = json!({ "id": "send_label", "component": "Text", "text": "Order now" });
        let change = json!({ "version": "1.0", "updateComponents": { "surfaceId": "orders", "components": [words] } });
        let sent = |mut surfaces: PageSurfaces| {
            let mut page = surfaces.page(&request.catalogs);
            assert_eq!(page.check(&change), Ok(()));
            let messages = std::slice::from_ref(&change);
            let update = surfaces.add(&request, &page, "orders", messages);
            let event = event(&update.expect("it fits"));
            (
                read_from(&page),
                shown(&event["content"]["a2ui_operations"]),
            )
        };

        // Taken at once, the page is the one that the first run left, and the person sees the older orders again.
        let old = (json!("3 orders"), json!("Order now"));
        assert_eq!(sent(at_the_start.clone()), (old.clone(), old));

        // Shown first, it is the one that the person was served.
        let mut in_order = at_the_start;
        let update = in_order.show(None, &five).expect("it fits");
        assert_eq!(event(&update)["type"], "ACTIVITY_SNAPSHOT");
        let new = (json!("5 orders"), json!("Order now"));
        assert_eq!(sent(in_order), (new.clone(), new));
    }
}
