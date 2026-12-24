//! The vendored AG-UI 1.0 schema fixtures, through the generated check table and the generated types.
//!
//! A fixture's folder names the definition it is read as. A valid document must
//! be accepted by the table and must come back unchanged through the serde
//! type. An invalid one must be refused by the table for the reason upstream
//! records beside it.

#![allow(clippy::print_stdout)] // the counts are this test's report

#[path = "generated/typed.rs"]
#[rustfmt::skip]
mod typed;

use std::fs;
use std::path::{Path, PathBuf};

use forma_ag_ui::check::{check, Issue, Kind};
use forma_ag_ui::schema::{place, SCHEMA};
use serde_json::Value;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures")
}

fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// Every fixture document of one kind, as (definition, path).
fn documents(kind: &str) -> Vec<(String, PathBuf)> {
    let mut found = Vec::new();
    let mut definitions: Vec<_> = fs::read_dir(fixtures())
        .expect("the vendored fixtures")
        .map(|entry| entry.expect("a readable entry").path())
        .filter(|path| path.is_dir())
        .collect();
    definitions.sort();
    for definition in definitions {
        let Ok(entries) = fs::read_dir(definition.join(kind)) else {
            continue;
        };
        let mut files: Vec<_> = entries
            .map(|entry| entry.expect("a readable entry").path())
            .collect();
        files.sort();
        let name = definition
            .file_name()
            .expect("a folder name")
            .to_string_lossy()
            .into_owned();
        for file in files {
            let file_name = file
                .file_name()
                .expect("a file name")
                .to_string_lossy()
                .into_owned();
            if file_name.ends_with(".json") && !file_name.ends_with(".expect.json") {
                found.push((name.clone(), file));
            }
        }
    }
    found
}

fn place_of(definition: &str) -> usize {
    place(definition).unwrap_or_else(|| panic!("the table has no place for {definition}"))
}

/// Whether one of the issues is the one upstream expects: its keyword, at its place.
fn expected(issues: &[Issue], keyword: &str, location: &str) -> bool {
    let parent = |issue: &Issue| {
        issue
            .path
            .rsplit_once('/')
            .map(|(parent, _)| parent.to_owned())
    };
    issues.iter().any(|issue| match keyword {
        // A union is decided by its constant or by JSON type, so the issue is at the value or inside it.
        "oneOf" => issue.path == location || issue.path.starts_with(&format!("{location}/")),
        "required" => issue.kind == Kind::Missing && parent(issue).as_deref() == Some(location),
        "unevaluatedProperties" => {
            issue.kind == Kind::Unknown && parent(issue).as_deref() == Some(location)
        }
        "type" | "not" => issue.kind == Kind::Type && issue.path == location,
        "const" => matches!(issue.kind, Kind::Value | Kind::Variant) && issue.path == location,
        "enum" => issue.kind == Kind::Value && issue.path == location,
        "minimum" => issue.kind == Kind::Minimum && issue.path == location,
        "maximum" => issue.kind == Kind::Maximum && issue.path == location,
        "minItems" => issue.kind == Kind::MinItems && issue.path == location,
        "pattern" => issue.kind == Kind::Pattern && issue.path == location,
        other => panic!("no issue kind is mapped to the keyword {other}"),
    })
}

/// How many documents of one kind upstream's own listing of the fixtures holds.
fn listed(kind: &str) -> usize {
    let manifest =
        fs::read_to_string(fixtures().join("MANIFEST.txt")).expect("the fixture manifest");
    let folder = format!("/{kind}/");
    manifest
        .lines()
        .filter(|line| line.contains(&folder) && !line.ends_with(".expect.json"))
        .count()
}

#[test]
fn every_valid_fixture_is_accepted_and_survives_the_types() {
    let documents = documents("valid");
    for (definition, path) in &documents {
        let document = read(path);
        let issues = check(SCHEMA, place_of(definition), &document);
        assert_eq!(issues, [], "{}", path.display());

        let written = typed::reserialize(definition, document.clone())
            .unwrap_or_else(|| panic!("no type is generated for {definition}"))
            .unwrap_or_else(|error| panic!("{}: the type refuses it: {error}", path.display()));
        assert_eq!(
            written,
            document,
            "{}: reading and writing changed it",
            path.display()
        );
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
        let document = read(path);
        let expectation = read(&path.with_extension("expect.json"));
        let keyword = expectation["keyword"].as_str().expect("a keyword");
        let location = expectation["instanceLocation"]
            .as_str()
            .expect("an instance location");

        let issues = check(SCHEMA, place_of(definition), &document);
        assert!(
            expected(&issues, keyword, location),
            "{}: expected {keyword} at {location:?}, found {issues:?}",
            path.display()
        );
        assert_eq!(
            issues.len(),
            1,
            "{}: one fault, one issue: {issues:?}",
            path.display()
        );

        // The types are a tolerant reader. A known property with a wrong value is an error for
        // them too. What they let through is only what a type cannot carry or must tolerate.
        let through_types = typed::reserialize(definition, document)
            .unwrap_or_else(|| panic!("no type is generated for {definition}"));
        if through_types.is_err() {
            refused_by_types += 1;
        } else {
            assert!(
                !matches!(keyword, "type" | "required" | "not"),
                "{}: the types accept a {keyword} fault",
                path.display()
            );
            assert!(
                matches!(
                    issues[0].kind,
                    Kind::Unknown
                        | Kind::Variant
                        | Kind::Value
                        | Kind::Minimum
                        | Kind::Maximum
                        | Kind::MinItems
                        | Kind::Pattern
                ),
                "{}: the types accept {issues:?}",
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
