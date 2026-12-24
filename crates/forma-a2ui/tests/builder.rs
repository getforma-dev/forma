//! What a surface takes while it is built, and what it writes.

use std::sync::Arc;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{Catalog, Problem, Surface, ValidationConfig, Validator};
use serde_json::{json, Value};

#[path = "support/pairs.rs"]
#[allow(unreachable_pub, dead_code)] // the example uses the rest of it
mod pairs;

/// What went wrong: the code, the place and the component.
fn seen<T>(result: Result<T, Vec<Problem>>) -> Vec<(ErrorCode, String, Option<String>)> {
    let problems = result.err().unwrap_or_default().into_iter();
    problems
        .map(|it| (it.code, it.path, it.component_id))
        .collect()
}

fn one(code: ErrorCode, path: &str, id: &str) -> Vec<(ErrorCode, String, Option<String>)> {
    vec![(code, path.to_owned(), Some(id.to_owned()))]
}

fn orders() -> Surface {
    let mut surface = Surface::new("orders", &[pairs::basic()]).expect("the id is right");
    surface
        .component("root", "Column", json!({ "children": ["total", "send"] }))
        .expect("the component is right");
    surface
}

#[test]
fn a_surface_is_written_as_one_message() -> Result<(), Vec<Problem>> {
    let action =
        json!({ "event": { "name": "send_order", "context": { "note": { "@path": "/note" } } } });
    let mut surface = orders();
    surface
        .component(
            "total",
            "Text",
            json!({ "text": { "@path": "/total" }, "@metadata": { "extensions": { "own": 1 } } }),
        )?
        .component(
            "send",
            "Button",
            json!({ "child": "label", "action": action }),
        )?
        .component("label", "Text", json!({ "text": "Send" }))?
        .data("/", json!({ "total": "2 orders", "old": true }))?
        .data("/total", json!("3 orders"))?
        .data("/lines/0/sku", json!("A-1"))?
        .data("/old", json!(null))?
        .send_data_model();
    let expected = json!({ "version": "1.0", "createSurface": {
        "surfaceId": "orders",
        "catalogId": pairs::basic().id(),
        "sendDataModel": true,
        "components": [
            { "id": "root", "component": "Column", "children": ["total", "send"] },
            { "id": "total", "component": "Text", "text": { "@path": "/total" }, "@metadata": { "extensions": { "own": 1 } } },
            { "id": "send", "component": "Button", "child": "label", "action": action },
            { "id": "label", "component": "Text", "text": "Send" },
        ],
        "dataModel": { "total": "3 orders", "lines": [{ "sku": "A-1" }] },
    } });
    assert_eq!(json!(surface.paint()?), expected);
    Ok(())
}

#[test]
fn every_surface_the_builder_writes_passes_strict_validation() {
    for (index, (one, other)) in pairs::pairs(3, 500).enumerate() {
        for surface in [one, other] {
            let message = json!(surface.paint().expect("it can be painted"));
            let mut page = Validator::new(vec![pairs::basic()], ValidationConfig::strict());
            assert_eq!(page.check(&message), Ok(()), "pair {index}");
            assert_eq!(page.complete(pairs::SURFACE), Ok(()), "pair {index}");
        }
    }

    // And what does not pass is not written: each of these is taken as it comes, and only the whole is wrong.
    type Step = fn(&mut Surface) -> Result<&mut Surface, Vec<Problem>>;
    let wrong: [(Step, &str); 3] = [
        (|surface| Ok(surface), "root"),
        (
            |surface| surface.component("total", "Text", json!({ "text": "x" })),
            "root",
        ),
        (
            |surface| {
                surface
                    .component("total", "Text", json!({ "text": "x" }))?
                    .component("send", "Text", json!({ "text": "x" }))?
                    .component("lost", "Text", json!({ "text": "nothing names it" }))
            },
            "lost",
        ),
    ];
    for (step, culprit) in wrong {
        let mut surface = orders();
        step(&mut surface).expect("each step is right");
        let found = seen(surface.paint());
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].0, ErrorCode::IntegrityError);
        assert_eq!(found[0].2.as_deref(), Some(culprit));
    }
    let empty = Surface::new("s", &[pairs::basic()]).expect("the id is right");
    assert_eq!(
        seen(empty.paint()),
        [(ErrorCode::ValidationFailed, "/components".to_owned(), None)]
    );
}

#[test]
fn a_mistake_is_found_where_it_is_made_and_changes_nothing() {
    let mut surface = orders();
    surface
        .component("total", "Text", json!({ "text": "x" }))
        .and_then(|it| it.component("send", "Text", json!({ "text": "y" })))
        .and_then(|it| it.data("/n", json!(1)))
        .expect("each step is right");
    let before = json!(surface.paint().expect("it can be painted"));

    let failed = ErrorCode::ValidationFailed;
    let components = [
        (
            "a",
            "Iframe",
            json!({}),
            one(failed.clone(), "/components/0/component", "a"),
        ),
        (
            "a",
            "Text",
            json!({ "text": 5 }),
            one(failed.clone(), "/components/0/text", "a"),
        ),
        (
            "a",
            "Text",
            json!({ "text": "x", "src": "x" }),
            one(failed.clone(), "/components/0/src", "a"),
        ),
        (
            "a",
            "Text",
            json!("x"),
            one(failed.clone(), "/components/0", "a"),
        ),
        (
            "total",
            "Text",
            json!({ "text": "x" }),
            one(ErrorCode::IntegrityError, "/components/0/id", "total"),
        ),
        ("a", "Card", json!({ "child": "root" }), Vec::new()),
        (
            "b",
            "Card",
            json!({ "child": "b" }),
            one(ErrorCode::RecursionLimitExceeded, "/components/0", "b"),
        ),
    ];
    for (id, component, settings, expected) in components {
        let mut surface = surface.clone();
        assert_eq!(
            seen(surface.component(id, component, settings)),
            expected,
            "{id} {component}"
        );
        if !expected.is_empty() {
            assert_eq!(json!(surface.paint().expect("it can be painted")), before);
        }
    }
    let data = [
        ("/n/deeper", json!(1), ErrorCode::DataError),
        ("/a/__proto__", json!(1), ErrorCode::DataError),
        ("n", json!(1), ErrorCode::ValidationFailed),
        ("", json!([1]), ErrorCode::ValidationFailed),
        ("/", json!("x"), ErrorCode::ValidationFailed),
    ];
    for (path, value, code) in data {
        let found = seen(surface.data(path, value));
        assert_eq!(found.len(), 1, "{path}");
        assert_eq!(found[0].0, code, "{path}");
        assert_eq!(json!(surface.paint().expect("it can be painted")), before);
    }
    assert!(Surface::new("__proto__", &[pairs::basic()]).is_err());
}

/// A page takes such a component, and then the person can never go on. Whoever writes the surface hears it.
#[test]
fn a_pattern_that_a_page_refuses_is_found_while_the_surface_is_built() {
    let rule = |pattern: &str| {
        let call = json!({ "@call": "regex", "args": { "value": { "@path": "/code" }, "pattern": pattern } });
        json!({ "label": "Code", "value": { "@path": "/code" }, "@checks": [
            { "condition": { "@path": "/ok" } },
            { "condition": { "@call": "and", "args": { "values": [true, call] } }, "message": "Two letters and a number." },
        ] })
    };
    let mut surface = orders();
    let place = "/components/0/@checks/1/condition/args/values/1/args/pattern";
    for pattern in ["(a+)+", r"^\p{L}+$"] {
        let refused = surface.component("total", "TextField", rule(pattern));
        let problems = refused.expect_err(pattern);
        assert!(problems[0]
            .message
            .starts_with("Component 'total' has a pattern that a page refuses. "));
        let wanted = one(ErrorCode::ExpressionError, place, "total");
        assert_eq!(seen::<()>(Err(problems)), wanted, "{pattern}");
    }
    // Nothing has changed, so the id is free, and a pattern that a page runs is taken.
    surface
        .component("total", "TextField", rule("^[A-Z]{2}[0-9]+$"))
        .expect("the pattern is right");
    // What somebody else wrote is still judged as a page does it, and a page takes the message.
    let mut page = Validator::new(vec![pairs::basic()], ValidationConfig::strict());
    let mut field = rule("(a+)+");
    field["id"] = json!("root");
    field["component"] = json!("TextField");
    let create = json!({ "version": "1.0", "createSurface": {
        "surfaceId": "s", "catalogId": pairs::basic().id(), "components": [field] } });
    assert_eq!(page.check(&create), Ok(()));
}

/// The settings are the open part of a component. What the standard describes has one place.
#[test]
fn a_described_name_in_the_settings_is_refused_and_not_written_twice() {
    let mut surface = Surface::new("s", &[pairs::basic()]).expect("the id is right");
    for (name, value) in [
        ("id", "other"),
        ("component", "Image"),
        ("id", "root"),
        ("component", "Text"),
    ] {
        let mut settings = json!({ "text": "x" });
        settings[name] = json!(value);
        let expected = one(
            ErrorCode::ValidationFailed,
            &format!("/components/0/{name}"),
            "root",
        );
        assert_eq!(seen(surface.component("root", "Text", settings)), expected);
    }
    // The other described names have no argument of their own, and are written once.
    let settings = json!({ "text": "x", "@accessibility": { "label": "Total" } });
    surface
        .component("root", "Text", settings)
        .expect("the component is right");
    let text = serde_json::to_string(&surface.paint().expect("it can be painted")).expect("JSON");
    for name in ["\"id\"", "\"component\"", "\"@accessibility\""] {
        assert_eq!(text.matches(name).count(), 1, "{name} in {text}");
    }
}

#[test]
fn a_component_of_another_catalog_names_it() {
    let own = Catalog::from_json(&json!({
        "protocolVersion": "1.0", "catalogId": "own", "components": { "Gauge": { "type": "object" } }
    }));
    let own = Arc::new(own.expect("the catalog loads"));
    let mut surface = Surface::new("s", &[pairs::basic(), own]).expect("the id is right");
    let refused = seen(surface.component("root", "Gauge", json!({})));
    assert_eq!(
        refused,
        one(
            ErrorCode::ValidationFailed,
            "/components/0/component",
            "root"
        )
    );
    let settings: Value = json!({ "@catalogId": "own" });
    surface
        .component("root", "Gauge", settings)
        .expect("the component is right");
    let message = json!(surface.paint().expect("it can be painted"));
    assert_eq!(
        message["createSurface"]["components"][0]["@catalogId"],
        "own"
    );
    assert_eq!(message["createSurface"]["catalogId"], pairs::basic().id());
}
