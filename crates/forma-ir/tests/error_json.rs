//! FORMA-384: a props refusal reads back from one JSON line with its fields
//! intact. Built only with `--features json`.
#![cfg(feature = "json")]
use forma_ir::{
    format::*,
    parser::test_helpers::{build_ir_sections, build_string_table},
    props::{compare_schema, PropsError, PropsSource},
    IrModule, PageProps,
};
use serde_json::{json, Value};

/// One declared `value: number` field, at pages/example.tsx:11:5.
fn number_module() -> IrModule {
    let mut schema = 1u16.to_le_bytes().to_vec();
    schema.extend(1u16.to_le_bytes());
    schema.extend(1u32.to_le_bytes()); // name: "value"
    schema.extend(0u32.to_le_bytes()); // file: "pages/example.tsx"
    schema.extend(11u32.to_le_bytes());
    schema.extend(5u32.to_le_bytes());
    schema.push(SCHEMA_NUMBER);
    let bytes = build_ir_sections(&[
        (SECTION_BYTECODE, 1, &[]),
        (
            SECTION_STRINGS,
            1,
            &build_string_table(&["pages/example.tsx", "value"]),
        ),
        (SECTION_SLOTS, 1, &[0, 0]),
        (SECTION_ISLANDS, 1, &[0, 0]),
        (SECTION_PROPS_SCHEMA, 1, &schema),
    ]);
    IrModule::parse(&bytes).expect("valid declared schema")
}

#[derive(PageProps)]
struct Text {
    value: String,
}

fn parse_line(error: &PropsError) -> Value {
    let line = error.to_json();
    assert!(!line.contains('\n'), "one line: {line}");
    serde_json::from_str(&line).expect("to_json is valid JSON")
}

#[test]
fn a_bind_error_carries_both_the_typescript_and_the_rust_location() {
    let error = compare_schema(&number_module(), &Text::rust_type().unwrap(), "/typed")
        .unwrap_err()
        .remove(0);
    let parsed = parse_line(&error);
    assert_eq!(parsed["code"], "BIND-102");
    assert_eq!(parsed["family"], "BIND");
    assert_eq!(parsed["message"], error.to_string());
    assert_eq!(parsed["route"], "/typed");
    assert_eq!(parsed["prop_path"], "value");
    assert_eq!(
        parsed["ts"],
        json!({"file": "pages/example.tsx", "line": 11, "col": 5})
    );
    let rust = error.rust.as_deref().expect("the Rust field's declaration");
    assert_eq!(
        parsed["rust"],
        json!({"file": rust.file, "line": rust.line, "col": rust.column})
    );
    assert!(parsed["rust"]["file"]
        .as_str()
        .unwrap()
        .ends_with("error_json.rs"));
    // `Serialize` and `to_json` are the same object.
    assert_eq!(serde_json::to_value(&error).unwrap(), parsed);
}

#[test]
fn a_props_error_without_route_or_sources_reads_back_as_nulls() {
    let error = PropsError {
        code: "RENDER-402",
        route: String::new(),
        path: String::new(),
        message: "line one\nline two with \"quotes\"".into(),
        typescript: None,
        rust: Some(Box::new(PropsSource::new("src/main.rs", 3, 9))),
    };
    let parsed = parse_line(&error);
    assert_eq!(
        parsed,
        json!({
            "code": "RENDER-402",
            "family": "RENDER",
            "message": error.to_string(),
            "route": null,
            "prop_path": "",
            "ts": null,
            "rust": {"file": "src/main.rs", "line": 3, "col": 9},
        })
    );
}
