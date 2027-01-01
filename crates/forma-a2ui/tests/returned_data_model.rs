//! What a server takes of the data that a page returns.

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{read_data_model, IssuedActions, Problem, Surface};
use serde_json::{json, Value};

#[path = "support/pairs.rs"]
#[allow(unreachable_pub, dead_code)] // the example uses the rest of it
mod pairs;

/// A thread with a surface that returns its data, `form`, and one that does not, `report`.
fn issued() -> IssuedActions {
    let mut issued = IssuedActions::default();
    for id in ["form", "report"] {
        let mut surface = Surface::new(id, &[pairs::basic()]).expect("the id is right");
        let text = json!({ "text": "x" });
        surface
            .component("root", "Text", text)
            .expect("the component is right");
        if id == "form" {
            surface.send_data_model();
        }
        issued.issue(&surface);
    }
    issued
}

fn read(surfaces: &Value) -> Result<Value, Vec<Problem>> {
    let returned = json!({ "version": "1.0", "surfaces": surfaces });
    read_data_model(&returned, &issued()).map(|model| json!(model.surfaces))
}

fn refused(surfaces: &Value) -> (ErrorCode, String) {
    let problems = read(surfaces).expect_err("it is refused");
    (problems[0].code.clone(), problems[0].surface_id.clone())
}

#[test]
fn a_returned_data_model_over_the_cap_or_for_an_unknown_surface_is_refused() {
    let typed = json!({ "form": { "note": "typed by a person", "lines": [null, 1] } });
    assert_eq!(read(&typed), Ok(typed));
    assert_eq!(read(&json!({})), Ok(json!({})));

    let of = |id: &str| (ErrorCode::DataError, id.to_owned());
    assert_eq!(refused(&json!({ "form": {}, "never": {} })), of("never"));
    assert_eq!(refused(&json!({ "form": {}, "report": {} })), of("report"));

    // `{"version":"1.0","surfaces":{"form":{"note":""}}}` is 49 bytes.
    let long = |length: usize| json!({ "form": { "note": "x".repeat(length - 49) } });
    assert!(read(&long(1_048_576)).is_ok());
    assert_eq!(refused(&long(1_048_577)), of(""));

    // The data itself is at level 0, as in the page.
    let deep = |levels: usize| {
        let nested = (1..levels).fold(json!(1), |inside, _| json!([inside]));
        json!({ "form": { "note": nested } })
    };
    assert!(read(&deep(50)).is_ok());
    assert_eq!(refused(&deep(51)).0, ErrorCode::RecursionLimitExceeded);
}

#[test]
fn a_returned_data_model_that_is_not_the_standards_is_refused() {
    assert!(read(&json!({ "form": { "a": { "b": 1 } } })).is_ok());
    let key = refused(&json!({ "form": { "a": { "__proto__": 1 } } }));
    assert_eq!(key.0, ErrorCode::DataError);
    assert_eq!(
        refused(&json!({ "form": [1] })).0,
        ErrorCode::ValidationFailed
    );
    for returned in [
        json!(null),
        json!({ "surfaces": {} }),
        json!({ "version": "0.9", "surfaces": {} }),
    ] {
        assert!(read_data_model(&returned, &issued()).is_err(), "{returned}");
    }
}

#[test]
fn a_surface_that_is_gone_returns_nothing() {
    let returned = json!({ "version": "1.0", "surfaces": { "form": { "note": "x" } } });
    let mut issued = issued();
    assert!(read_data_model(&returned, &issued).is_ok());
    issued.withdraw("form");
    assert!(read_data_model(&returned, &issued).is_err());
}
