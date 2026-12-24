//! What the generated types keep, refuse and write.

use forma_a2ui::check::{check, Kind, MAX_TEXT};
use forma_a2ui::schema::{ACTION, CATALOG_DEFINITION, COMPONENT_ID, RENDERER_CAPABILITIES, SCHEMA};
use forma_a2ui::types::*;
use serde_json::{from_value, json, to_value, Value};

#[test]
fn a_component_is_open_data_beside_its_id_type_and_catalog() {
    let value = json!({
        "id": "root", "component": "Kanban", "@catalogId": "c",
        "columns": [{ "name": { "@path": "/a" } }], "limit": 3, "note": null,
    });
    let component: Component = from_value(value.clone()).expect("a component");
    assert_eq!(component.id, "root");
    assert_eq!(component.component, "Kanban");
    assert_eq!(component.catalog_id.as_deref(), Some("c"));
    assert_eq!(
        component.additional.keys().collect::<Vec<_>>(),
        ["columns", "limit", "note"]
    );
    assert_eq!(to_value(component).expect("JSON"), value);
}

#[test]
fn a_message_is_read_by_its_key() {
    let read = |value: Value| from_value::<AgentToRendererMessage>(value);
    let message = read(json!({ "version": "1.0", "deleteSurface": { "surfaceId": "s" } }));
    let Ok(AgentToRendererMessage::DeleteSurface(message)) = message else {
        panic!("{message:?}")
    };
    assert_eq!(message.delete_surface.surface_id, "s");

    let newer = json!({ "version": "1.0", "futureThing": { "a": 1 } });
    let kept = read(newer.clone()).expect("a newer message is kept");
    assert!(matches!(kept, AgentToRendererMessage::Unknown(_)));
    assert_eq!(to_value(kept).expect("JSON"), newer);

    let both = json!({ "version": "1.0", "deleteSurface": { "surfaceId": "s" }, "createSurface": { "surfaceId": "s" } });
    let error = read(both).expect_err("two kinds in one message");
    assert_eq!(
        error.to_string(),
        "`createSurface` and `deleteSurface` cannot both be there"
    );
    let error = read(json!({ "version": "1.0", "deleteSurface": { "surfaceId": 5 } }))
        .expect_err("a known message with a wrong value");
    assert!(error.to_string().contains("expected a string"), "{error}");
}

#[test]
fn a_dynamic_value_keeps_its_form() {
    let read = |value: Value| from_value::<DynamicValue>(value).expect("a dynamic value");
    assert_eq!(read(json!("x")), DynamicValue::String("x".into()));
    assert_eq!(
        read(json!({ "@path": "/a" })),
        DynamicValue::Path(DataBinding { path: "/a".into() })
    );
    assert!(matches!(
        read(json!({ "@call": "@index" })),
        DynamicValue::Call(FunctionCall::Index(_))
    ));
    assert!(matches!(
        read(json!({ "@call": "now" })),
        DynamicValue::Call(FunctionCall::Catalog(_))
    ));
    assert!(matches!(read(json!({ "a": 1 })), DynamicValue::Object(_)));
    for value in [
        json!(1),
        json!(1.5),
        json!(-0.25),
        json!(9_007_199_254_740_993_u64),
        json!([1, null]),
        json!(false),
    ] {
        assert_eq!(to_value(read(value.clone())).expect("JSON"), value);
    }
    // Text may be a literal, a binding or a call, and nothing else.
    for wrong in [
        json!(1),
        json!(null),
        json!({ "a": 1 }),
        json!({ "@path": "/a", "@call": "f" }),
    ] {
        assert!(
            from_value::<DynamicString>(wrong.clone()).is_err(),
            "{wrong}"
        );
    }
}

#[test]
fn a_call_can_hold_a_call() {
    let value = json!({ "@call": "@index", "args": { "offset": { "@call": "@index", "args": { "offset": 1 } } } });
    let call: FunctionCall = from_value(value.clone()).expect("a nested call");
    assert_eq!(to_value(call).expect("JSON"), value);
}

#[test]
fn a_function_answers_with_a_value_or_an_error() {
    let read = |value: Value| from_value::<FunctionResponse>(value);
    // A function that returns nothing answers with null, and null is written.
    let nothing = json!({ "functionCallId": "c", "value": null });
    let response = read(nothing.clone()).expect("a null value");
    assert!(matches!(response, FunctionResponse::Value(_)));
    assert_eq!(to_value(response).expect("JSON"), nothing);
    assert!(matches!(
        read(json!({ "functionCallId": "c", "error": { "code": "E", "message": "m" } })),
        Ok(FunctionResponse::Error(_))
    ));
    assert!(read(
        json!({ "functionCallId": "c", "value": 1, "error": { "code": "E", "message": "m" } })
    )
    .is_err());
}

#[test]
fn an_error_is_read_by_its_code() {
    let read = |value: Value| from_value::<RendererError>(value);
    let validation = json!({ "code": "UNALLOWED_CHILD", "surfaceId": "s", "path": "/components/0", "message": "m" });
    assert!(matches!(
        read(validation),
        Ok(RendererError::ValidationFailed(_))
    ));
    let surface = json!({ "code": "DATA_ERROR", "surfaceId": "s", "message": "m", "detail": 1 });
    let error = read(surface.clone()).expect("a surface error");
    assert!(matches!(
        error,
        RendererError::Generic(GenericError::SurfaceId(_))
    ));
    assert_eq!(to_value(error).expect("JSON"), surface);
}

#[test]
fn the_error_codes_are_the_standards_fourteen() {
    let codes = [
        "VALIDATION_FAILED",
        "UNALLOWED_PARENT",
        "UNALLOWED_CHILD",
        "INTEGRITY_ERROR",
        "CATALOG_NOT_FOUND",
        "CATALOG_ERROR",
        "EXPRESSION_ERROR",
        "EXECUTION_ERROR",
        "INVALID_FUNCTION_CALL",
        "UNKNOWN_FUNCTION",
        "RECURSION_LIMIT_EXCEEDED",
        "DATA_ERROR",
        "INVALID_ACTION",
        "INVALID_RESERVED_KEY",
    ];
    for code in codes {
        let read: ErrorCode = from_value(json!(code)).expect("a code");
        assert!(!matches!(read, ErrorCode::Unknown(_)), "{code}");
        assert_eq!(to_value(read).expect("JSON"), code);
    }
    let other: ErrorCode = from_value(json!("MY_OWN")).expect("another code is kept");
    assert_eq!(other, ErrorCode::Unknown("MY_OWN".into()));
}

#[test]
fn a_component_id_is_a_unicode_identifier() {
    let accepts = |id: &str| {
        let issues = check(SCHEMA, COMPONENT_ID, &json!(id));
        assert!(issues.iter().all(|issue| issue.kind == Kind::Pattern));
        issues.is_empty()
    };
    for id in ["root", "_a", "ünïcode", "名前", "a1", "x\u{301}"] {
        assert!(accepts(id), "{id}");
    }
    for id in ["", "a-b", "1a", "a b", "a\n", "\u{301}x", "😀", "@a", "$a"] {
        assert!(!accepts(id), "{id:?}");
    }
}

#[test]
fn a_catalog_states_a_protocol_version() {
    let accepts = |version: &str| {
        let catalog = json!({ "catalogId": "c", "protocolVersion": version });
        let issues = check(SCHEMA, CATALOG_DEFINITION, &catalog);
        assert!(issues.iter().all(|issue| issue.path == "/protocolVersion"));
        issues.is_empty()
    };
    for version in [
        "1.0",
        "0.9.1",
        "10.20.30",
        "1.0-rc.1",
        "1.0.0-0a.b-c+build.007",
        "1.0+a-b",
    ] {
        assert!(accepts(version), "{version}");
    }
    for version in [
        "", "1", "1.", "01.0", "1.0.0.0", "v1.0", "1.0-", "1.0-01", "1.0+", "1.0+a+b", "1.0 ",
    ] {
        assert!(!accepts(version), "{version:?}");
    }
}

#[test]
fn a_described_name_among_the_other_members_is_not_written() {
    let mut component = Component {
        id: "root".into(),
        component: "Text".into(),
        ..Default::default()
    };
    for (name, value) in [
        ("id", json!("evil")),
        ("@catalogId", json!("evil")),
        ("text", json!("x")),
    ] {
        component.additional.insert(name.into(), value);
    }
    let written = serde_json::to_string(&component).expect("JSON");
    assert_eq!(written, r#"{"component":"Text","id":"root","text":"x"}"#);
    let read: Component = serde_json::from_str(&written).expect("a component");
    assert_eq!(read.id, "root");
}

#[test]
fn a_message_is_not_read_from_arrays() {
    let read = |value: Value| from_value::<AgentToRendererMessage>(value);
    let whole = json!({ "surfaceId": "s", "path": "/a", "value": 1 });
    assert!(read(json!({ "version": "1.0", "updateDataModel": whole })).is_ok());
    for body in [json!(["s", "/a", 1]), json!([])] {
        let error =
            read(json!({ "version": "1.0", "updateDataModel": body })).expect_err("an array");
        assert!(
            error.to_string().contains("invalid type: sequence"),
            "{error}"
        );
    }
    let call = json!({ "version": "1.0", "callAgentFunction": ["s", "c", ["f", "cat", {}]] });
    assert!(from_value::<RendererToAgentMessage>(call).is_err());
}

#[test]
fn a_system_function_is_read_with_its_name() {
    for wrong in [
        json!({}),
        json!({ "@call": "now" }),
        json!({ "@call": null }),
    ] {
        assert!(
            from_value::<IndexSystemFunction>(wrong.clone()).is_err(),
            "{wrong}"
        );
    }
    assert!(from_value::<IndexSystemFunction>(json!({ "@call": "@index" })).is_ok());
}

#[test]
fn one_long_name_above_many_faults_does_not_multiply() {
    let issues = |definition: usize, faults: usize| {
        let name = "n".repeat(100_000);
        let extra = (0..faults).map(|index| (format!("x{index}"), json!(0)));
        let value = if definition == ACTION {
            let binding: serde_json::Map<_, _> =
                extra.chain([("@path".to_owned(), json!("/a"))]).collect();
            json!({ "event": { "name": "e", "context": { name: binding } } })
        } else {
            let function: serde_json::Map<_, _> = extra.collect();
            json!({ "1.0": { "supportedCatalogIds": [], "inlineCatalogs": [{ "catalogId": "c", "functions": { name: function } }] } })
        };
        check(SCHEMA, definition, &value)
    };
    assert_eq!(issues(ACTION, 5).len(), 5);
    for definition in [ACTION, RENDERER_CAPABILITIES] {
        let found = issues(definition, 12_500);
        let text: usize = found
            .iter()
            .map(|issue| issue.path.len() + issue.expected.len())
            .sum();
        assert!(found.len() > 5 && text <= MAX_TEXT + 10, "{text}");
        assert_eq!(found.last().map(|issue| issue.kind), Some(Kind::Limit));
    }
}
