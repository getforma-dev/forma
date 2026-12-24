//! The vendored AG-UI 1.0 schema fixtures, through the generated check table and the generated types.
//!
//! A fixture's folder names the definition it is read as. A valid document must
//! be accepted by the table and must come back unchanged through the serde
//! type. An invalid one must be refused by the table for the reason upstream
//! records beside it.

#![allow(clippy::print_stdout)] // the counts are this test's report

#[allow(dead_code)] // the gate uses the rest
#[path = "support/documents.rs"]
mod documents;

use documents::{documents, judge_invalid, judge_valid, listed, read, typed};
use forma_ag_ui::check::Kind;

#[test]
fn every_valid_fixture_is_accepted_and_survives_the_types() {
    let documents = documents("valid");
    for (definition, path) in &documents {
        if let Err(why) = judge_valid(definition, path) {
            panic!("{}: {why}", path.display());
        }
    }
    println!(
        "AG-UI 1.0 schema fixtures, valid: {} accepted of {}",
        documents.len(),
        listed("valid")
    );
    assert!(
        documents.len() > 100,
        "the corpus is the vendored one, not a stub"
    );
    assert_eq!(
        documents.len(),
        listed("valid"),
        "every valid fixture upstream lists was read"
    );
}

#[test]
fn every_invalid_fixture_is_refused_for_the_recorded_reason() {
    let documents = documents("invalid");
    let mut refused_by_types = 0;
    for (definition, path) in &documents {
        let (keyword, issue) = judge_invalid(definition, path)
            .unwrap_or_else(|why| panic!("{}: {why}", path.display()));

        // The types are a tolerant reader. A known property with a wrong value is an error for
        // them too. What they let through is only what a type cannot carry or must tolerate.
        let through_types = typed::reserialize(definition, read(path))
            .unwrap_or_else(|| panic!("no type is generated for {definition}"));
        if through_types.is_err() {
            refused_by_types += 1;
        } else {
            assert!(
                !matches!(keyword.as_str(), "type" | "required" | "not"),
                "{}: the types accept a {keyword} fault",
                path.display()
            );
            assert!(
                matches!(
                    issue.kind,
                    Kind::Unknown
                        | Kind::Variant
                        | Kind::Value
                        | Kind::Minimum
                        | Kind::Maximum
                        | Kind::MinItems
                        | Kind::Pattern
                ),
                "{}: the types accept {issue:?}",
                path.display()
            );
        }
    }
    println!(
        "AG-UI 1.0 schema fixtures, invalid: {} refused of {} by the check table, {refused_by_types} of them by the types alone",
        documents.len(),
        listed("invalid")
    );
    assert!(
        refused_by_types > 40,
        "the types refuse malformed known values"
    );
    assert_eq!(
        documents.len(),
        listed("invalid"),
        "every invalid fixture upstream lists was read"
    );
}

#[test]
fn no_struct_is_read_from_an_array() {
    assert!(typed::STRUCTS.len() > 50);
    for (name, through) in typed::STRUCTS {
        for array in ["[]", r#"["a", "b", "c"]"#] {
            let array = serde_json::from_str(array).expect("JSON");
            let error = through(array).expect_err(name).to_string();
            assert!(error.contains("invalid type: sequence"), "{name}: {error}");
        }
    }
}
