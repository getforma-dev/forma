//! Which actions of a page are taken.

use std::sync::Arc;

use forma_a2ui::{
    decode_action, read_data_model, ActionError, Catalog, DecodedAction, IssuedActions, Surface,
    ValidationConfig, Validator,
};
use serde::Deserialize;
use serde_json::{json, Value};

fn load(document: &Value) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(document).unwrap_or_else(|error| panic!("{error}")))
}

fn common(name: &str) -> Value {
    json!({ "$ref": format!("common_types.json#/$defs/{name}") })
}

/// A button, and a table that declares what its actions carry.
fn document() -> Value {
    json!({
        "protocolVersion": "1.0", "catalogId": "own",
        "components": {
            "Column": { "type": "object", "properties": { "children": common("ChildList") } },
            "Button": { "type": "object", "properties": { "action": common("Action"), "data": {} } },
            "Table": {
                "type": "object",
                "properties": {
                    "selected": common("DynamicString"),
                    "periods": { "oneOf": [{ "type": "array", "items": { "type": "string" } }, common("DataBinding")] },
                    "select": common("Action"),
                    "apply": common("Action"),
                },
                "metadata": { "extensions": { "dev_getforma_actions": { "version": 1, "actions": {
                    "select": { "event": "select_row", "context": { "row": { "setting": "selected" } } },
                    "apply": { "event": "compare", "context": {
                        "periods": { "setting": "periods" },
                        "the reason": { "type": "string", "maxLength": 9 },
                        "options": { "type": "object", "properties": { "mode": { "enum": ["a", "b"] } }, "required": ["mode"] },
                    } },
                } } } },
            },
        }
    })
}

fn catalogs() -> [Arc<Catalog>; 1] {
    [load(&document())]
}

fn event(name: &str, context: Value) -> Value {
    json!({ "event": { "name": name, "context": context } })
}

/// A surface with a button for a refund and a table.
fn surface(id: &str) -> Surface {
    let refund = event(
        "approve_refund",
        json!({ "orderId": "A-1", "amount": 10.0, "note": { "@path": "/note" } }),
    );
    let compare = event(
        "compare",
        json!({
            "periods": { "@path": "/periods" }, "the reason": { "@path": "/reason" }, "options": { "mode": { "@path": "/mode" } },
        }),
    );
    let table = json!({
        "selected": { "@path": "/selected" }, "select": event("pick", json!({ "row": { "@path": "/selected" } })), "apply": compare,
    });
    let mut surface = Surface::new(id, &catalogs()).expect("the id is right");
    surface
        .component("root", "Column", json!({ "children": ["refund", "table"] }))
        .and_then(|it| it.component("refund", "Button", json!({ "action": refund })))
        .and_then(|it| it.component("table", "Table", table))
        .expect("the surface is right");
    surface
}

/// What a thread that painted a surface remembers.
fn issued(surface: &Surface) -> IssuedActions {
    let mut issued = IssuedActions::default();
    issued.issue(surface);
    issued
}

fn action(name: &str, component: &str, context: &Value) -> Value {
    json!({
        "name": name, "surfaceId": "orders", "sourceComponentId": component,
        "timestamp": "2026-12-23T10:00:00.000Z", "context": context,
    })
}

fn refund() -> Value {
    // A browser writes 10.0 as 10.
    action(
        "approve_refund",
        "refund",
        &json!({ "orderId": "A-1", "amount": 10, "note": "hello" }),
    )
}

fn decode(action: &Value, issued: &IssuedActions) -> Result<DecodedAction, ActionError> {
    decode_action(action, issued, &catalogs())
}

fn wrong(entry: &str) -> Result<DecodedAction, ActionError> {
    Err(ActionError::Context {
        entry: entry.to_owned(),
    })
}

#[test]
fn an_action_that_was_issued_is_taken_as_a_typed_value() {
    #[derive(Debug, PartialEq, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct Refund {
        order_id: String,
        amount: f64,
        note: Option<String>,
    }
    let taken = decode(&refund(), &issued(&surface("orders"))).expect("it was offered");
    assert_eq!(
        (
            taken.name.as_str(),
            taken.surface_id.as_str(),
            taken.component_id.as_str()
        ),
        ("approve_refund", "orders", "refund")
    );
    assert_eq!(taken.timestamp, "2026-12-23T10:00:00.000Z");
    assert_eq!(taken.user_message, None);
    // What the server wrote out is handed on as the server wrote it.
    assert_eq!(taken.context["amount"].to_string(), "10.0");
    let refund: Refund = serde_json::from_value(Value::Object(taken.context)).expect("a refund");
    assert_eq!(
        refund,
        Refund {
            order_id: "A-1".to_owned(),
            amount: 10.0,
            note: Some("hello".to_owned())
        }
    );
}

#[test]
fn an_entry_of_the_context_is_read_as_text_and_one_that_is_missing_or_no_text_is_empty() {
    let taken = decode(&refund(), &issued(&surface("orders"))).expect("it was offered");
    assert_eq!(taken.text("orderId"), "A-1");
    assert_eq!(taken.text("note"), "hello");
    // A number is no text, and an entry that the offer does not have is not there.
    assert_eq!(taken.context["amount"], json!(10.0));
    assert_eq!((taken.text("amount"), taken.text("nothing")), ("", ""));
}

#[test]
fn an_action_not_issued_for_the_surface_is_refused() {
    let issued = issued(&surface("orders"));
    assert!(decode(&refund(), &issued).is_ok());
    let changed = |key: &str, value: Value| {
        let mut action = refund();
        action[key] = value;
        action
    };
    for action in [
        changed("name", json!("delete_account")),
        changed("name", json!("pick")),
        changed("sourceComponentId", json!("table")),
        changed("sourceComponentId", json!("root")),
        changed("surfaceId", json!("other")),
        changed("catalogId", json!("https://evil.example/c.json")),
    ] {
        assert_eq!(
            decode(&action, &issued),
            Err(ActionError::NotIssued),
            "{action}"
        );
    }
    assert_eq!(
        decode(&refund(), &IssuedActions::default()),
        Err(ActionError::NotIssued)
    );
}

#[test]
fn an_action_issued_on_another_thread_is_refused() {
    let one = issued(&surface("orders"));
    // The other thread shows a surface of the same name, which offers something else.
    let mut other = Surface::new("orders", &catalogs()).expect("the id is right");
    let refresh = json!({ "action": event("refresh", json!({})) });
    other
        .component("root", "Button", refresh)
        .expect("the component is right");
    let other = issued(&other);

    let refresh = action("refresh", "root", &json!({}));
    assert!(decode(&refund(), &one).is_ok() && decode(&refresh, &other).is_ok());
    assert_eq!(decode(&refund(), &other), Err(ActionError::NotIssued));
    assert_eq!(decode(&refresh, &one), Err(ActionError::NotIssued));
}

#[test]
fn only_what_a_surface_offers_now_counts() {
    let mut issued = issued(&surface("orders"));
    assert!(decode(&refund(), &issued).is_ok());

    // The same button with another amount: what the page still showed is no offer any more.
    let mut dearer = Surface::new("orders", &catalogs()).expect("the id is right");
    let settings =
        json!({ "action": event("approve_refund", json!({ "orderId": "A-1", "amount": 20 })) });
    dearer
        .component("root", "Column", json!({ "children": ["refund"] }))
        .expect("the component is right");
    dearer
        .component("refund", "Button", settings)
        .expect("the component is right");
    issued.issue(&dearer);
    assert!(matches!(
        decode(&refund(), &issued),
        Err(ActionError::Context { .. })
    ));

    let mut without = Surface::new("orders", &catalogs()).expect("the id is right");
    without
        .component("root", "Column", json!({ "children": [] }))
        .expect("the component is right");
    issued.issue(&without);
    assert_eq!(decode(&refund(), &issued), Err(ActionError::NotIssued));

    issued.issue(&surface("orders"));
    issued.issue(&surface("second"));
    assert!(decode(&refund(), &issued).is_ok());
    issued.withdraw("orders");
    assert_eq!(decode(&refund(), &issued), Err(ActionError::NotIssued));
    let mut second = refund();
    second["surfaceId"] = json!("second");
    assert!(decode(&second, &issued).is_ok());
}

/// What a model wrote is held by a validator, message by message, and never as a `Surface`.
#[test]
fn a_surface_that_a_validator_holds_offers_what_it_draws() {
    let mut page = Validator::new(catalogs().to_vec(), ValidationConfig::outgoing());
    let button = |id: &str, name: &str| json!({ "id": id, "component": "Button", "action": event(name, json!({})) });
    let root =
        |children: &[&str]| json!({ "id": "root", "component": "Column", "children": children });
    let update = |components: Value| json!({ "version": "1.0", "updateComponents": { "surfaceId": "s", "components": components } });
    for message in [
        json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": "own", "sendDataModel": true } }),
        update(json!([root(&["old"]), button("old", "delete_all")])),
        update(json!([root(&["new"]), button("new", "refresh")])),
    ] {
        assert_eq!(page.check(&message), Ok(()));
    }
    let mut issued = IssuedActions::default();
    let state = page.surface("s").expect("it is there");
    issued.issue_state("s", state, false);
    let press = |name: &str, component: &str| {
        let mut action = action(name, component, &json!({}));
        action["surfaceId"] = json!("s");
        decode(&action, &issued).map(|action| action.name)
    };
    assert_eq!(press("refresh", "new"), Ok("refresh".to_owned()));
    // It is still on the page, where nothing names it any more.
    assert_eq!(press("delete_all", "old"), Err(ActionError::NotIssued));

    // What a model wrote cannot ask for what a person typed (AS-15). The application can.
    let returned = json!({ "version": "1.0", "surfaces": { "s": { "note": "typed" } } });
    assert!(read_data_model(&returned, &issued).is_err());
    issued.issue_state("s", state, true);
    assert!(read_data_model(&returned, &issued).is_ok());
}

/// Found by the fuzz target `request`: read quickly and not exactly, one sum in twelve became its neighbour.
#[test]
fn a_number_with_many_digits_is_the_one_that_was_offered() {
    for tenths in 0..500 {
        let amount = f64::from(tenths) * 0.1 + 0.2;
        let mut surface = Surface::new("orders", &catalogs()).expect("the id is right");
        let button = json!({ "action": event("pay", json!({ "amount": amount })) });
        surface
            .component("root", "Button", button)
            .expect("the surface is right");
        // As a page writes it, and as the request is read.
        let sent = action("pay", "root", &json!({ "amount": amount })).to_string();
        let sent = serde_json::from_str(&sent).expect("JSON");
        let taken = decode(&sent, &issued(&surface));
        assert_eq!(
            taken.map(|it| it.context["amount"].clone()),
            Ok(json!(amount))
        );
    }
}

#[test]
fn a_context_outside_the_declared_shape_is_refused() {
    let issued = issued(&surface("orders"));
    let refund = |context: Value| decode(&action("approve_refund", "refund", &context), &issued);
    // What the server wrote out comes back as it was, and nothing comes with it.
    assert_eq!(
        refund(json!({ "orderId": "A-1", "amount": 99_999, "note": "" })),
        wrong("amount")
    );
    assert_eq!(
        refund(json!({ "orderId": "A-1", "amount": "10", "note": "" })),
        wrong("amount")
    );
    assert_eq!(
        refund(json!({ "amount": 10, "note": "" })),
        wrong("orderId")
    );
    assert_eq!(
        refund(json!({ "orderId": "A-1", "amount": 10, "admin": true })),
        wrong("admin")
    );
    // A value may be anything where the catalog says nothing, but never a binding.
    let anything = refund(json!({ "orderId": "A-1", "amount": 10, "note": [{ "any": 1 }] }));
    assert_eq!(
        anything.expect("it was offered").context["note"],
        json!([{ "any": 1 }])
    );
    for binding in [
        json!({ "@path": "/secret" }),
        json!([{ "deep": { "@call": "openUrl", "args": {} } }]),
    ] {
        let context = json!({ "orderId": "A-1", "amount": 10, "note": binding });
        assert_eq!(refund(context), wrong("note"));
    }

    // The table's catalog says what each part is, whatever name the server gave the event.
    let pick = |context: Value| decode(&action("pick", "table", &context), &issued);
    assert_eq!(
        pick(json!({ "row": "r1" }))
            .expect("it was offered")
            .context["row"],
        "r1"
    );
    for row in [json!(1), json!(["r1"]), json!({ "id": "r1" })] {
        assert_eq!(pick(json!({ "row": row })), wrong("row"));
    }
    let compare = |periods: Value, reason: Value, mode: Value| {
        let context =
            json!({ "periods": periods, "the reason": reason, "options": { "mode": mode } });
        decode(&action("compare", "table", &context), &issued)
    };
    assert!(compare(json!(["May"]), json!("short"), json!("a")).is_ok());
    assert_eq!(
        compare(json!([1]), json!("short"), json!("a")),
        wrong("periods")
    );
    assert_eq!(
        compare(json!([]), json!("far too long"), json!("a")),
        wrong("the reason")
    );
    assert_eq!(
        compare(json!([]), json!("short"), json!("c")),
        wrong("options")
    );
}

/// A page leaves out an entry whose binding leads nowhere, and an entry inside an object the same way.
#[test]
fn an_entry_that_stood_for_nothing_may_be_missing() {
    let issued = issued(&surface("orders"));
    let taken = decode(&action("pick", "table", &json!({})), &issued).expect("it was offered");
    assert!(taken.context.is_empty());
    // `mode` is one the catalog asks for.
    let context = json!({ "options": {} });
    assert_eq!(
        decode(&action("compare", "table", &context), &issued),
        wrong("options")
    );
}

#[test]
fn a_written_out_value_is_compared_through_every_level() {
    let context = json!({
        "list": [1, { "@path": "/a" }, "x"],
        "object": { "@@path": "/not/a/binding", "n": { "deep": true }, "bound": { "@path": "/b" } },
        "large": 9_007_199_254_740_993_u64,
    });
    let mut surface = Surface::new("orders", &catalogs()).expect("the id is right");
    let settings = json!({ "action": event("go", context) });
    surface
        .component("root", "Button", settings)
        .expect("the component is right");
    let issued = issued(&surface);

    let sent = json!({
        "list": [1, null, "x"],
        "object": { "@path": "/not/a/binding", "n": { "deep": true } },
        "large": 9_007_199_254_740_992_u64,
    });
    let taken = decode(&action("go", "root", &sent), &issued).expect("it was offered");
    // A page rounds the large number. The application gets the server's.
    assert_eq!(taken.context["large"], json!(9_007_199_254_740_993_u64));
    assert_eq!(taken.context["object"], sent["object"]);
    assert_eq!(taken.context["list"], sent["list"]);

    let changes = [
        ("/list/0", json!(2), "list"),
        ("/list/2", json!({ "x": 1 }), "list"),
        ("/list", json!([1, null]), "list"),
        ("/object/n/deep", json!(false), "object"),
        ("/object/n", json!({}), "object"),
        ("/object/n", json!({ "deep": true, "more": 1 }), "object"),
        ("/large", json!(9_007_199_254_740_990_u64), "large"),
    ];
    for (path, value, entry) in changes {
        let mut sent = sent.clone();
        *sent.pointer_mut(path).expect("a place") = value;
        assert_eq!(
            decode(&action("go", "root", &sent), &issued),
            wrong(entry),
            "{path}"
        );
    }
}

#[test]
fn a_press_counts_once_where_the_application_says_so() {
    let mut issued = issued(&surface("orders"));
    let press = decode(&refund(), &issued).expect("it was offered");
    assert_eq!(issued.take_once(&press), Ok(()));
    // A retry of the request: the same press, also after the surface was sent again, and after a restart.
    issued.issue(&surface("orders"));
    let kept = serde_json::to_string(&issued).expect("plain data");
    let mut issued: IssuedActions = serde_json::from_str(&kept).expect("plain data");
    let again = decode(&refund(), &issued).expect("it is offered");
    assert_eq!(issued.take_once(&again), Err(ActionError::Repeated));

    // A person who presses again means it again.
    let mut later = refund();
    later["timestamp"] = json!("2026-12-23T10:00:01.000Z");
    let later = decode(&later, &issued).expect("it is offered");
    assert_eq!(issued.take_once(&later), Ok(()));

    // The record stays small, and the newest stay in it.
    for index in 0..300 {
        let mut press = refund();
        press["timestamp"] = json!(format!("2026-12-24T10:00:00.{index:03}Z"));
        let press = decode(&press, &issued).expect("it is offered");
        assert_eq!(issued.take_once(&press), Ok(()));
        assert_eq!(issued.take_once(&press), Err(ActionError::Repeated));
    }
    assert_eq!(json!(issued)["taken"].as_array().map(Vec::len), Some(256));
}

#[test]
fn what_is_no_action_of_the_standard_is_refused() {
    let issued = issued(&surface("orders"));
    let with = |key: &str, value: Value| {
        let mut action = refund();
        action[key] = value;
        action
    };
    let mut nested = json!("x");
    for _ in 0..60 {
        nested = json!([nested]);
    }
    let table = [
        (json!(null), ""),
        (json!([]), ""),
        (json!({ "name": "approve_refund" }), "/context"),
        (with("extra", json!(1)), "/extra"),
        (with("context", json!([])), "/context"),
        (with("timestamp", json!("yesterday")), "/timestamp"),
        (
            with(
                "timestamp",
                json!(format!("2026-12-23T10:00:00.{}Z", "0".repeat(99))),
            ),
            "/timestamp",
        ),
        (with("surfaceId", json!("__proto__")), "/surfaceId"),
        (
            with("context", json!({ "note": { "constructor": 1 } })),
            "/context/note/constructor",
        ),
    ];
    for (action, path) in table {
        let Err(ActionError::Malformed(problems)) = decode(&action, &issued) else {
            panic!("{action} is not refused as malformed");
        };
        assert!(
            problems.iter().any(|it| it.path == path),
            "{path}: {problems:?}"
        );
    }
    let Err(ActionError::Malformed(problems)) =
        decode(&with("context", json!({ "note": nested })), &issued)
    else {
        panic!("what nests too deep is refused");
    };
    assert_eq!(problems.len(), 1);
}

#[test]
fn a_sentence_is_taken_only_where_one_was_offered() {
    let button = |user_message: Option<Value>| {
        let mut action = event("go", json!({}));
        if let Some(text) = user_message {
            action["event"]["userMessage"] = text;
        }
        let mut surface = Surface::new("orders", &catalogs()).expect("the id is right");
        surface
            .component("root", "Button", json!({ "action": action }))
            .expect("the component is right");
        issued(&surface)
    };
    let mut said = action("go", "root", &json!({}));
    said["userMessage"] = json!("Go");
    assert_eq!(decode(&said, &button(None)), wrong("userMessage"));
    assert_eq!(
        decode(&said, &button(Some(json!("Stop")))),
        wrong("userMessage")
    );
    for offered in [json!("Go"), json!({ "@path": "/sentence" })] {
        let taken = decode(&said, &button(Some(offered))).expect("it was offered");
        assert_eq!(taken.user_message.as_deref(), Some("Go"));
    }
}

/// Data that only looks like an action offers nothing.
#[test]
fn only_an_action_of_the_catalog_is_an_offer() {
    let mut document = document();
    // An action in one form of a setting, and the same words as plain data in the other.
    let form = |kind: &str, it: Value| json!({ "type": "object", "properties": { "kind": { "const": kind }, "it": it }, "required": ["kind"] });
    document["components"]["Button"]["properties"]["either"] =
        json!({ "anyOf": [form("action", common("Action")), form("data", json!({}))] });
    let catalogs = [load(&document)];
    let mut surface = Surface::new("orders", &catalogs).expect("the id is right");
    for (id, settings) in [
        ("root", json!({ "children": ["a", "b", "c"] })),
        (
            "a",
            json!({ "action": event("real", json!({})), "data": event("plain", json!({})) }),
        ),
        (
            "b",
            json!({ "either": { "kind": "action", "it": event("inside", json!({})) } }),
        ),
        (
            "c",
            json!({ "either": { "kind": "data", "it": event("plain", json!({})) } }),
        ),
    ] {
        let component = if id == "root" { "Column" } else { "Button" };
        surface
            .component(id, component, settings)
            .expect("the component is right");
    }
    let issued = issued(&surface);
    let offered =
        |name: &str, id: &str| decode_action(&action(name, id, &json!({})), &issued, &catalogs);
    assert!(offered("real", "a").is_ok());
    assert!(offered("inside", "b").is_ok());
    assert_eq!(offered("plain", "a"), Err(ActionError::NotIssued));
    assert_eq!(offered("plain", "c"), Err(ActionError::NotIssued));
}

#[test]
fn a_catalog_that_is_gone_judges_nothing() {
    let issued = issued(&surface("orders"));
    let refused = decode_action(&refund(), &issued, &[]);
    assert_eq!(
        refused,
        Err(ActionError::CatalogNotFound {
            id: "own".to_owned()
        })
    );
}

#[test]
fn a_declaration_that_leads_nowhere_stops_the_catalog() {
    let declared = "/components/Table/metadata/extensions/dev_getforma_actions";
    let mut document = document();
    document.pointer_mut(declared).expect("it is there")["actions"]["select"]["context"]["row"] =
        json!({ "setting": "none" });
    let error = Catalog::from_json(&document).expect_err("no such setting");
    assert_eq!(error.path, format!("{declared}/actions/select/context/row"));
    // Another version means something this crate does not know, so it says nothing.
    document.pointer_mut(declared).expect("it is there")["version"] = json!(2);
    assert!(Catalog::from_json(&document).is_ok());
}
