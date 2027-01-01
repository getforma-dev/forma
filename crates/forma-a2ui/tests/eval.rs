//! What a value of a component stands for on the server is what it stands for in a page. The corpus is
//! `spec/agent-ui/corpus/expressions/`, and `packages/a2ui/tests/functions/corpus.test.ts` runs the page's half.

#[path = "eval/caps.rs"]
mod caps;
#[path = "eval/pairs.rs"]
mod pairs;
#[path = "eval/upstream.rs"]
mod upstream;
#[path = "eval/view.rs"]
mod view;

use std::fs;
use std::path::Path;
use std::sync::Arc;

use forma_a2ui::eval::{
    evaluate_checks, resolve_dynamic, try_resolve_dynamic, Budget, CheckResults, Evaluation,
    Resolved, Unresolved,
};
use forma_a2ui::types::ValidationResultSeverity;
use forma_a2ui::{Catalog, Scope};
use serde_json::{json, Value};

const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

fn read(path: &str) -> String {
    let file = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path);
    fs::read_to_string(&file).unwrap_or_else(|error| panic!("{}: {error}", file.display()))
}

fn json_of(path: &str) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|error| panic!("{path}: {error}"))
}

fn catalog(document: &Value) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(document).expect("a catalog"))
}

fn basic() -> Arc<Catalog> {
    catalog(&json_of(
        "spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json",
    ))
}

/// The corpus with its catalogs.
struct Corpus {
    cases: Value,
    catalogs: Vec<Arc<Catalog>>,
}

impl Corpus {
    fn read() -> Self {
        let cases = json_of("spec/agent-ui/corpus/expressions/cases.json");
        let catalogs = vec![basic(), catalog(&cases["own"])];
        Self { cases, catalogs }
    }

    /// Where a case is worked out: its row, and its catalog, which is the Basic one if it says nothing.
    fn evaluation<'a>(&'a self, case: &'a Value, budget: &'a Budget) -> Evaluation<'a> {
        let default = case.get("catalog").map_or(Some(BASIC), Value::as_str);
        Evaluation {
            data: &self.cases["data"],
            catalogs: Scope::new(&self.catalogs, default),
            path: case.get("path").and_then(Value::as_str).unwrap_or("/"),
            index: case["index"]
                .as_u64()
                .and_then(|index| index.try_into().ok()),
            budget,
        }
    }

    fn list(&self, name: &str) -> &[Value] {
        self.cases[name].as_array().expect("a list")
    }
}

/// What `JSON.stringify` writes.
fn json_text(value: &Resolved<'_>) -> String {
    match value.to_json() {
        Value::Null if !matches!(value, Resolved::Nothing) => "null".to_owned(),
        text @ Value::String(_) => text.to_string(),
        _ => value.to_text().into_owned(),
    }
}

/// The JSON of a value, the code of its failure, or "late".
fn answer(result: &Result<Resolved<'_>, Unresolved>) -> String {
    match result {
        Ok(value) => json_text(value),
        Err(Unresolved::Late) => "late".to_owned(),
        Err(Unresolved::Failed(failure)) => {
            let code = json!(failure.code);
            code.as_str().expect("a word").to_owned()
        }
        Err(other) => format!("{other:?}"),
    }
}

#[test]
fn every_expression_of_the_shared_corpus_gives_the_expected_value() {
    let corpus = Corpus::read();
    let mut wrong = Vec::new();
    let mut seen = 0;
    for case in corpus.list("cases") {
        let Some(value) = case.get("value") else {
            assert!(case["group"].is_string(), "{case}");
            continue;
        };
        seen += 1;
        let budget = Budget::new();
        let result = try_resolve_dynamic(value, &corpus.evaluation(case, &budget));
        let wanted = if case["late"] == true {
            "late".to_owned()
        } else if let Some(code) = case["code"].as_str() {
            code.to_owned()
        } else {
            json_text(&Resolved::Json(&case["expect"]))
        };
        let got = match answer(&result) {
            nothing if nothing.is_empty() => "null".to_owned(),
            answer => answer,
        };
        if got != wanted {
            wrong.push(format!("{}: {got}, and not {wanted}", case["name"]));
        }
        // For a drawing, what failed and what is late are both `null`.
        if result.is_err() && value.get("@path").or(value.get("@call")).is_some() {
            let drawn = resolve_dynamic(value, &corpus.evaluation(case, &budget));
            assert_eq!(drawn.to_json(), Value::Null, "{}", case["name"]);
        }
        assert!(!budget.is_spent(), "{}", case["name"]);
    }
    assert_eq!(wrong, [""; 0]);
    assert!(seen > 200);
}

#[test]
fn a_binding_that_reaches_a_late_function_is_null() {
    let corpus = Corpus::read();
    let late: Vec<&Value> = corpus
        .list("cases")
        .iter()
        .filter(|case| case["late"] == true)
        .collect();
    for case in &late {
        let budget = Budget::new();
        let evaluation = corpus.evaluation(case, &budget);
        let value = json!(["before", case["value"], { "@path": "/user/name" }]);
        assert_eq!(
            resolve_dynamic(&value, &evaluation).to_json(),
            json!(["before", null, "Ada"]),
            "{}",
            case["name"]
        );
        let result = try_resolve_dynamic(&case["value"], &evaluation);
        assert_eq!(
            result.expect_err("nothing"),
            Unresolved::Late,
            "{}",
            case["name"]
        );
    }
    // The four of the Basic Catalog, and one of an application.
    for name in [
        "formatNumber",
        "formatCurrency",
        "formatDate",
        "pluralize",
        "shout",
        "email",
    ] {
        assert!(
            late.iter().any(|case| case["value"]["@call"] == name),
            "{name}"
        );
    }
}

/// The results as the corpus writes them.
fn written(results: &CheckResults<'_>) -> Value {
    let results = results.validation_results.iter().map(|result| {
        let mut written = json!({ "severity": match result.severity {
            ValidationResultSeverity::Warning => "warning",
            ValidationResultSeverity::Info => "info",
            _ => "error",
        } });
        if let Some(message) = &result.message {
            written["message"] = json!(message);
        }
        if let Some(failure) = &result.failure {
            written["failed"] = json!(failure.code);
        }
        written
    });
    results.collect()
}

#[test]
fn the_check_rules_of_the_shared_corpus_say_what_is_expected() {
    let corpus = Corpus::read();
    let checks = corpus.list("checks");
    assert!(checks.len() > 8);
    for case in checks {
        let budget = Budget::new();
        let results = evaluate_checks(&case["rules"], &corpus.evaluation(case, &budget));
        assert_eq!(written(&results), case["expect"], "{}", case["name"]);
        let expected = case["expect"].as_array().expect("a list");
        let failed = expected.iter().any(|result| result["severity"] == "error");
        assert_eq!(results.is_valid, !failed, "{}", case["name"]);
        if let Some(values) = case["values"].as_u64() {
            assert_eq!(budget.used().1, values as f64, "{}", case["name"]);
        }
    }
}

/// A person may have typed it, and a failure goes into logs.
#[test]
fn a_failure_never_holds_a_value_from_the_data() {
    let data = json!({ "typed": "${secret_of_ada(value: 1)}" });
    let catalogs = [basic()];
    let budget = Budget::new();
    let evaluation = Evaluation {
        data: &data,
        catalogs: Scope::new(&catalogs, Some(BASIC)),
        path: "/",
        index: None,
        budget: &budget,
    };
    let message = |template: Value| {
        let call = json!({ "@call": "formatString", "args": { "value": template } });
        match try_resolve_dynamic(&call, &evaluation) {
            Err(Unresolved::Failed(failure)) => {
                assert_eq!(json!(failure.code), "EXPRESSION_ERROR");
                failure.message
            }
            other => panic!("{other:?}"),
        }
    };
    let copied = json!({ "@call": "formatString", "args": { "value": "${/typed}" } });
    for taken in [json!({ "@path": "/typed" }), copied] {
        assert_eq!(message(taken), "A part of a template failed.");
    }
    // What the agent wrote itself is named, or nobody could mend it.
    assert!(message(data["typed"].clone()).contains("secret_of_ada"));
}

/// Each line of the README stands in this test, so it compiles and does what it says.
#[test]
fn the_example_of_the_readme_runs() {
    let data = json!({ "user": { "name": "Ada" } });
    let known = [basic()];
    let catalogs = Scope::new(&known, Some(BASIC));

    let budget = Budget::new();
    #[rustfmt::skip]
    let evaluation = Evaluation { data: &data, catalogs, path: "/", index: None, budget: &budget };
    #[rustfmt::skip]
    let greeting = json!({ "@call": "formatString", "args": { "value": "Hello, ${/user/name}!" } });
    let title = resolve_dynamic(&greeting, &evaluation);
    assert_eq!(title.to_text(), "Hello, Ada!");

    let readme = read("crates/forma-a2ui/README.md");
    let (_, section) = readme
        .split_once("## Work out what a page would show")
        .expect("the section");
    let (_, code) = section.split_once("```rust\n").expect("its example");
    let (code, _) = code.split_once("```").expect("its end");
    let here = include_str!("eval.rs");
    let lines = code.lines().map(|line| match line.split_once(" // ") {
        Some((line, _)) => line.trim(),
        None => line.trim(),
    });
    let lines: Vec<&str> = lines
        .filter(|line| !line.is_empty() && !line.starts_with("use "))
        .collect();
    assert_eq!(lines.len(), 5);
    for line in lines {
        assert!(
            here.lines().any(|known| known.trim() == line),
            "not in this test: {line}"
        );
    }
}
