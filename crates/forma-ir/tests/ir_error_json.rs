//! FORMA-384: a loader refusal (`IrError`) reads back from one JSON line with
//! the stable keys. Built only with `--features json`.
#![cfg(feature = "json")]
use forma_ir::{format::IrError, IrModule};
use serde_json::{json, Value};

fn parse_line(error: &IrError) -> Value {
    let line = error.to_json();
    assert!(!line.contains('\n'), "one line: {line}");
    serde_json::from_str(&line).expect("to_json is valid JSON")
}

#[test]
fn a_parse_refusal_has_its_load_code_and_nulls_for_the_other_keys() {
    let error = IrModule::parse(b"NOTFMIR!xxxxxxxxxxxxxxxxxxxxxxxx").unwrap_err();
    assert_eq!(error.code(), "LOAD-102");
    assert_eq!(
        parse_line(&error),
        json!({
            "code": "LOAD-102",
            "family": "LOAD",
            "message": error.to_string(),
            "route": null,
            "prop_path": null,
            "ts": null,
            "rust": null,
        })
    );
}

#[test]
fn every_loader_code_keeps_the_same_key_set() {
    let errors = [
        IrError::MissingSection(0x0003),
        IrError::UnsupportedWriter {
            writer: [9, 0, 0],
            reader: [3, 2, 0],
        },
        IrError::SectionsDoNotTile,
    ];
    for error in &errors {
        let parsed = parse_line(error);
        let object = parsed.as_object().expect("an object");
        let mut keys: Vec<&str> = object.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "code",
                "family",
                "message",
                "prop_path",
                "route",
                "rust",
                "ts"
            ]
        );
        assert_eq!(parsed["code"], error.code());
        assert_eq!(parsed["family"], "LOAD");
        assert_eq!(parsed["message"], error.to_string());
    }
}
