//! The vendored AG-UI 1.0 schema fixtures. A fixture's folder names the
//! definition it is read as, and `.expect.json` beside an invalid one says why it
//! is refused.

use std::fs;
use std::path::{Path, PathBuf};

use forma_ag_ui::check::{check, Issue, Kind};
use forma_ag_ui::schema::{place, SCHEMA};
use serde_json::Value;

#[path = "../generated/typed.rs"]
#[rustfmt::skip]
pub(crate) mod typed;

pub(crate) fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures")
}

pub(crate) fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// Every fixture document of one kind, as (definition, path).
pub(crate) fn documents(kind: &str) -> Vec<(String, PathBuf)> {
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
pub(crate) fn listed(kind: &str) -> usize {
    let manifest =
        fs::read_to_string(fixtures().join("MANIFEST.txt")).expect("the fixture manifest");
    let folder = format!("/{kind}/");
    manifest
        .lines()
        .filter(|line| line.contains(&folder) && !line.ends_with(".expect.json"))
        .count()
}

/// The name of a document in the profile: its path without `.json`.
pub(crate) fn name_of(path: &Path) -> String {
    let path = path.strip_prefix(fixtures()).expect("a fixture");
    let parts: Vec<_> = path.iter().map(|part| part.to_string_lossy()).collect();
    parts.join("/").trim_end_matches(".json").to_owned()
}

/// Whether the table accepts a valid document and it survives the types unchanged.
pub(crate) fn judge_valid(definition: &str, path: &Path) -> Result<(), String> {
    let document = read(path);
    let issues = check(SCHEMA, place_of(definition), &document);
    if !issues.is_empty() {
        return Err(format!("refused: {issues:?}"));
    }
    let written = typed::reserialize(definition, document.clone())
        .ok_or_else(|| format!("no type is generated for {definition}"))?
        .map_err(|error| format!("the type refuses it: {error}"))?;
    if written != document {
        return Err("reading and writing changed it".to_owned());
    }
    Ok(())
}

/// Whether the table refuses an invalid document for the recorded reason, and for
/// that alone. Gives the keyword and the issue.
pub(crate) fn judge_invalid(definition: &str, path: &Path) -> Result<(String, Issue), String> {
    let expectation = read(&path.with_extension("expect.json"));
    let keyword = expectation["keyword"].as_str().expect("a keyword");
    let location = expectation["instanceLocation"]
        .as_str()
        .expect("an instance location");
    let mut issues = check(SCHEMA, place_of(definition), &read(path));
    if !expected(&issues, keyword, location) {
        return Err(format!(
            "expected {keyword} at {location:?}, found {issues:?}"
        ));
    }
    match (issues.pop(), issues.is_empty()) {
        (Some(issue), true) => Ok((keyword.to_owned(), issue)),
        _ => Err(format!("one fault, one issue: {issues:?}")),
    }
}
