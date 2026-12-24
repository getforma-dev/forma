//! A2UI's own conformance messages and catalog examples, through the generated check table and the generated types.
//!
//! `spec/derived/a2ui-corpus.json` holds every message the suites hold as valid, and one broken value
//! for each rule of the raw schemas with the issue the browser's checker finds in it.

#![allow(clippy::print_stdout)] // the counts are this test's report

#[path = "generated/typed.rs"]
#[rustfmt::skip]
mod typed;

use std::fs;
use std::path::{Path, PathBuf};

use forma_a2ui::check::{check, Issue, Kind};
use forma_a2ui::schema::{place, SCHEMA};
use serde_json::Value;

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn corpus() -> Value {
    read(&repository().join("spec/derived/a2ui-corpus.json"))
}

fn issues(definition: &str, value: &Value) -> Vec<Issue> {
    let at = place(definition).unwrap_or_else(|| panic!("the table has no place for {definition}"));
    check(SCHEMA, at, value)
}

/// Accepted by the table, and unchanged by a trip through its type.
fn conforms(definition: &str, value: &Value) {
    assert_eq!(issues(definition, value), [], "{definition} {value}");
    let written = typed::reserialize(definition, value.clone())
        .unwrap_or_else(|| panic!("no type is generated for {definition}"))
        .unwrap_or_else(|error| panic!("{definition}: the type refuses it: {error}: {value}"));
    assert_eq!(
        &written, value,
        "{definition}: reading and writing changed it"
    );
}

#[test]
fn every_valid_message_parses_and_survives_the_types() {
    let corpus = corpus();
    let valid = corpus["valid"].as_array().expect("the valid messages");
    for entry in valid {
        conforms(
            entry["definition"].as_str().expect("a definition"),
            &entry["value"],
        );
    }
    let suites = corpus["suites"].as_object().expect("the counts by suite");
    let total: u64 = suites.values().filter_map(Value::as_u64).sum();
    println!(
        "A2UI 1.0 conformance messages marked valid: {} different ones parse, {total} in {} suite files",
        valid.len(),
        suites.len()
    );
    assert!(valid.len() > 600 && total > 900, "the corpus is whole");
    for direction in ["AgentToRendererMessage", "RendererToAgentMessage"] {
        assert!(valid.iter().any(|entry| entry["definition"] == direction));
    }
}

#[test]
fn every_broken_value_gets_the_same_issue_as_in_the_browser() {
    let corpus = corpus();
    let broken = corpus["broken"].as_array().expect("the broken values");
    let mut refused_by_types = 0;
    for entry in broken {
        let definition = entry["definition"].as_str().expect("a definition");
        let value = &entry["value"];
        let found: Vec<String> = issues(definition, value)
            .iter()
            .map(|issue| {
                let kind = format!("{:?}", issue.kind);
                format!("{}{} {}", kind[..1].to_lowercase(), &kind[1..], issue.path)
            })
            .collect();
        assert_eq!(
            found,
            [entry["issue"].as_str().expect("an issue")],
            "{definition} {value}"
        );

        // The types are a tolerant reader. A wrong type, a missing property and two message kinds are errors for them too.
        let through = typed::reserialize(definition, value.clone())
            .unwrap_or_else(|| panic!("no type is generated for {definition}"));
        if through.is_err() {
            refused_by_types += 1;
        } else {
            let kind = issues(definition, value)[0].kind;
            assert!(
                matches!(
                    kind,
                    Kind::Unknown | Kind::Variant | Kind::Value | Kind::Pattern | Kind::MinItems
                ),
                "the types accept a {kind:?} fault: {definition} {value}"
            );
        }
    }
    println!(
        "Broken values: {} refused by the check table, {refused_by_types} of them by the types alone",
        broken.len()
    );
    assert!(broken.len() > 150 && refused_by_types > 100);
}

#[test]
fn every_example_of_the_basic_catalog_parses() {
    let folder = repository().join("spec/vendor/a2ui/upstream/catalogs/basic/v1/examples");
    let mut messages = 0;
    for entry in fs::read_dir(folder).expect("the vendored examples") {
        let example = read(&entry.expect("a readable entry").path());
        conforms(
            "AgentToRendererMessageListWrapper",
            &serde_json::json!({ "messages": example["messages"] }),
        );
        messages += example["messages"].as_array().map_or(0, Vec::len);
    }
    assert!(messages > 80, "{messages} messages were read");
}

#[test]
fn the_basic_catalog_document_is_a_catalog_definition() {
    conforms(
        "CatalogDefinition",
        &read(&repository().join("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json")),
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
