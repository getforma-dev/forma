//! The verdicts that the browser's engine and this crate share: `spec/agent-ui/corpus/validation/`.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{
    read_older_keys, refusal_of, Catalog, Problem, Scope, SurfaceState, ValidationConfig, Validator,
};
use serde_json::{json, Value};

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// Every file with cases, by its name.
fn files() -> Vec<(String, Value)> {
    let folder = repository().join("spec/agent-ui/corpus/validation");
    let entries = fs::read_dir(folder).expect("the corpus is there");
    let paths = entries.map(|entry| entry.expect("a readable entry").path());
    let documents = paths.filter(|path| path.extension().is_some_and(|it| it == "json"));
    let documents = documents.map(|path| {
        let name = path.file_name().expect("a file").to_string_lossy();
        (name.into_owned(), read(&path))
    });
    let mut files: Vec<_> = documents
        .filter(|(_, document)| document.get("cases").is_some())
        .collect();
    files.sort_by(|one, two| one.0.cmp(&two.0));
    files
}

fn catalogs(document: &Value) -> Vec<Arc<Catalog>> {
    let documents = document["catalogs"].as_object().expect("catalogs");
    let load = |document: &Value| match document {
        Value::String(path) => Catalog::from_json(&read(&repository().join(path))),
        document => Catalog::from_json(document),
    };
    let load = |document| Arc::new(load(document).unwrap_or_else(|error| panic!("{error}")));
    documents.values().map(load).collect()
}

fn list<'a>(case: &'a Value, key: &str) -> &'a [Value] {
    case[key]
        .as_array()
        .unwrap_or_else(|| panic!("{}: no list {key}", case["name"]))
}

/// The verdict as the corpus writes it, without the path when the corpus leaves the place open.
fn verdict(result: Result<(), Vec<Problem>>, expected: &Value) -> Value {
    let Err(problems) = result else {
        return Value::Null;
    };
    let refusal = refusal_of(&problems).expect("a refusal has a reason");
    let mut verdict = json!({ "code": refusal.code });
    if expected.get("path").is_some() {
        verdict["path"] = json!(refusal.path);
    }
    verdict
}

/// A page reads the older names of a component's envelope by itself. A server asks for it, before the check.
fn with_present_names(message: &Value, catalogs: &[Arc<Catalog>], validator: &Validator) -> Value {
    let id = message["updateComponents"]["surfaceId"].as_str();
    let surface = id.and_then(|id| validator.surface(id));
    let default = surface.and_then(SurfaceState::catalog_id);
    let mut message = message.clone();
    read_older_keys(&mut message, &Scope::new(catalogs, default));
    message
}

/// What our own server is told: what a Forma page refuses, and what this version does not know. That the
/// tree is incomplete is no refusal while the run is open. Every setting has the same caps, so one that only
/// the strict settings meet stands on a surface that an incomplete tree had kept from changing.
fn outgoing(forma: &Value, strict: &Value) -> Value {
    let open = ["INTEGRITY_ERROR", "RECURSION_LIMIT_EXCEEDED"].map(Value::from);
    if forma.is_null() && !open.contains(&strict["code"]) {
        strict.clone()
    } else {
        forma.clone()
    }
}

#[test]
fn every_message_gets_the_verdict_of_the_corpus() {
    let mut wrong = Vec::new();
    let mut codes = BTreeSet::new();
    let mut taken = 0;
    for (file, document) in files() {
        let catalogs = catalogs(&document);
        for case in list(&document, "cases") {
            let name = format!("{file} > {}", case["name"].as_str().expect("a name"));
            let messages = list(case, "messages");
            let both = list(case, "forma").iter().zip(list(case, "strict"));
            let presets = [
                (
                    "forma",
                    ValidationConfig::forma(),
                    list(case, "forma").to_vec(),
                ),
                (
                    "strict",
                    ValidationConfig::strict(),
                    list(case, "strict").to_vec(),
                ),
                (
                    "outgoing",
                    ValidationConfig::outgoing(),
                    both.map(|(forma, strict)| outgoing(forma, strict))
                        .collect(),
                ),
            ];
            for (preset, config, expected) in presets {
                assert_eq!(messages.len(), expected.len(), "{name}: {preset}");
                let mut validator = Validator::new(catalogs.clone(), config);
                for (index, (message, expected)) in messages.iter().zip(&expected).enumerate() {
                    let read = with_present_names(message, &catalogs, &validator);
                    let said = case["olderKeys"] == true;
                    assert!(said || read == *message, "{name}: an older name, unsaid");
                    let got = verdict(validator.check(&read), expected);
                    match expected["code"].as_str() {
                        Some(code) => _ = codes.insert(code.to_owned()),
                        None => taken += 1,
                    }
                    if got != *expected {
                        wrong.push(format!(
                            "{name}, {preset}, message {index}: {got}, not {expected}"
                        ));
                    }
                }
                let Some(complete) = case.get("complete").filter(|_| preset == "forma") else {
                    continue;
                };
                let surfaces: Vec<String> = validator.surface_ids().map(str::to_owned).collect();
                let open = surfaces
                    .iter()
                    .filter_map(|id| validator.complete(id).err());
                let open: Vec<Problem> = open.flatten().collect();
                assert!(open.iter().all(|it| it.code == ErrorCode::IntegrityError));
                let open: Vec<_> = open.into_iter().map(|it| it.component_id).collect();
                if json!(open) != *complete {
                    wrong.push(format!("{name}, complete: {open:?}, not {complete}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));

    let known = [
        "CATALOG_NOT_FOUND",
        "DATA_ERROR",
        "INTEGRITY_ERROR",
        "INVALID_RESERVED_KEY",
        "RECURSION_LIMIT_EXCEEDED",
        "UNALLOWED_CHILD",
        "UNALLOWED_PARENT",
        "VALIDATION_FAILED",
    ];
    assert_eq!(codes, known.map(str::to_owned).into());
    assert!(taken > 100, "only {taken} messages are taken");
}
