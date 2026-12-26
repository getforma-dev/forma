//! Upstream's `functions.yaml` and `expressions.yaml` against the evaluator. What the profile leaves out for the page's
//! engine is left out here too. `left-out.json` names the cases that the server leaves to the page, and each of them
//! has to end as it says there: `late`, or for want of a person's `gesture`.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use forma_a2ui::eval::{
    parse_template, resolve_dynamic, try_resolve_dynamic, Budget, Evaluation, Failure, Part,
    Resolved, Unresolved,
};
use forma_a2ui::{Catalog, Scope, ValidationConfig, Validator};
use serde_json::{json, Map, Value};

use crate::{basic, catalog, json_of, json_text, read, BASIC};

#[allow(dead_code)] // the validator's harness uses the rest
#[path = "../conformance/suites.rs"]
mod suites;

const UPSTREAM: &str = "spec/vendor/a2ui/upstream";
const FUNCTIONS: &str = "conformance/core/functions.yaml";
const EXPRESSIONS: &str = "conformance/core/expressions.yaml";

/// What a case came to. An error is why it failed.
#[derive(Debug, PartialEq)]
enum End {
    Passed,
    Late,
    Gesture,
}
type Verdict = Result<End, String>;

/// The names that the profile leaves out on the engine's side.
fn left_out(suite: &str) -> BTreeSet<String> {
    let conformance = json_of("docs/design/agent-ui/conformance.json");
    let groups = conformance["sides"]["engine"][suite]["groups"].clone();
    let groups = groups.as_array().expect("groups").clone();
    let left_out = groups.into_iter().filter(|group| group["answer"] != "run");
    let names = left_out.flat_map(|group| group["cases"].as_array().expect("cases").clone());
    names
        .map(|name| name.as_str().expect("a name").to_owned())
        .collect()
}

fn check(holds: bool, says: impl FnOnce() -> String) -> Result<(), String> {
    if holds {
        Ok(())
    } else {
        Err(says())
    }
}

/// The error of a case: upstream's word for its kind, and a part of its sentence where the case has one.
fn is_expected(expected: &Value, failure: &Failure) -> Result<(), String> {
    let code = json!(failure.code);
    let codes: &[&str] = match expected["category"].as_str() {
        Some("ExpressionError") => &["EXPRESSION_ERROR"],
        Some("CatalogError") => &["CATALOG_ERROR"],
        // The parser's own word, and that of a step that is refused.
        Some("ParseError" | "ValidationError") => &["EXPRESSION_ERROR", "RECURSION_LIMIT_EXCEEDED"],
        other => return Err(format!("the harness knows no error category {other:?}")),
    };
    let message = expected["message"].as_str().unwrap_or_default();
    check(
        codes.iter().any(|known| code == *known) && failure.message.contains(message),
        || format!("expected {expected}, and it failed with {failure:?}"),
    )
}

fn evaluate_function(case: &Map<String, Value>) -> Verdict {
    /// The arguments that a message may bind to data. The others are plain values.
    const BOUND: [&str; 3] = ["value", "values", "url"];
    let known = [
        "name",
        "features",
        "description",
        "action",
        "protocolVersion",
        "function",
        "catalogId",
        "args",
        "surface",
        "catalogPaths",
        "dataModel",
        "expect",
        "expectError",
    ];
    suites::only_keys(case, &known)?;
    let mut args = case["args"].as_object().cloned().unwrap_or_default();
    // Upstream calls the function under its schema, which asks for a bound. With one the answer has to be the same.
    if case["name"] == "test_evaluate_function_numeric_unparseable_string" {
        args.insert("min".to_owned(), json!(0));
    }
    let alone = !case.contains_key("surface");
    let mut data = case.get("dataModel").cloned().unwrap_or_else(|| json!({}));
    let mut catalogs = vec![basic()];
    let mut default = Some(BASIC);
    if alone {
        // A case about the function alone gives values that no message holds as literals, so they come by a binding.
        data = json!({ "args": args });
        for (name, value) in args
            .iter_mut()
            .filter(|(name, _)| BOUND.contains(&name.as_str()))
        {
            let bound = |path: String| json!({ "@path": path });
            *value = match value.as_array().filter(|_| name == "values") {
                Some(values) => {
                    let at = |index| bound(format!("/args/values/{index}"));
                    (0..values.len()).map(at).collect()
                }
                None => bound(format!("/args/{name}")),
            };
        }
    } else {
        let paths = case["catalogPaths"].as_array().ok_or("no catalogs")?;
        let paths = paths.iter().filter_map(Value::as_str);
        // The one of 0.9 is not vendored. All a case asks of it is that it is not found.
        let there = paths.filter(|path| *path != "catalogs/basic/v0_9/catalog.json");
        let read = |path| catalog(&json_of(&format!("{UPSTREAM}/{path}")));
        catalogs = there.map(read).collect::<Vec<Arc<Catalog>>>();
        default = case["surface"]["catalogId"].as_str();
    }
    let mut call = json!({ "@call": case["function"], "args": args });
    if let Some(id) = case.get("catalogId") {
        call["catalogId"] = id.clone();
    }
    let budget = Budget::new();
    let evaluation = Evaluation {
        data: &data,
        catalogs: Scope::new(&catalogs, default),
        path: "/",
        index: None,
        budget: &budget,
    };
    match (
        try_resolve_dynamic(&call, &evaluation),
        case.get("expectError"),
    ) {
        (Err(Unresolved::Late), _) => Ok(End::Late),
        (Err(Unresolved::Failed(failure)), None)
            if failure
                .message
                .contains("only while a person uses the page") =>
        {
            Ok(End::Gesture)
        }
        (Err(Unresolved::Failed(failure)), Some(expected)) => {
            is_expected(expected, &failure).map(|()| End::Passed)
        }
        (Ok(result), None) => {
            let expected = case.get("expect").ok_or("nothing is expected")?;
            // The checks return an object with `valid` in 1.0. A case that says true or false is about that member.
            let valid = result.to_json()["valid"].clone();
            let result = if expected.is_boolean() && valid.is_boolean() {
                Resolved::Made(valid)
            } else {
                result
            };
            let (got, wanted) = (json_text(&result), json_text(&Resolved::Json(expected)));
            check(got == wanted, || format!("{got}, and not {wanted}")).map(|()| End::Passed)
        }
        (other, expected) => Err(format!("expected {expected:?}, got {other:?}")),
    }
}

/// In upstream's own notation.
fn written(part: &Part) -> Value {
    match part {
        Part::Null => Value::Null,
        Part::Bool(value) => json!(value),
        Part::Number(number) => json!(number),
        Part::Text(text) => json!(text),
        Part::Path(path) => json!({ "path": path }),
        Part::Call(name, arguments) => {
            let arguments = arguments
                .iter()
                .map(|(name, value)| (name.clone(), written(value)));
            json!({ "call": name, "args": arguments.collect::<Map<_, _>>(), "returnType": "any" })
        }
    }
}

fn parse_expression(case: &Map<String, Value>) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "input",
        "expect",
        "expect_error",
    ];
    suites::only_keys(case, &known)?;
    let parsed = parse_template(case["input"].as_str().ok_or("no input")?);
    let parts = match (parsed, case.get("expect_error")) {
        (Err(failure), Some(expected)) => {
            return is_expected(expected, &failure).map(|()| End::Passed)
        }
        (Ok(parts), None) => parts,
        (parsed, expected) => return Err(format!("expected {expected:?}, got {parsed:?}")),
    };
    let mut joined: Vec<Value> = Vec::new();
    for part in &parts {
        match (joined.last_mut(), written(part)) {
            (Some(Value::String(before)), Value::String(text)) => before.push_str(&text),
            (_, part) => joined.push(part),
        }
    }
    // As text, because 1 and 1.0 are one number.
    let (got, wanted) = (Value::from(joined), &case["expect"]);
    let (got, wanted) = (
        json_text(&Resolved::Json(&got)),
        json_text(&Resolved::Json(wanted)),
    );
    check(got == wanted, || format!("{got}, and not {wanted}")).map(|()| End::Passed)
}

/// A surface whose components have calls: each property that the case names is resolved.
fn validate(case: &Map<String, Value>) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "catalog",
        "steps",
        "expect",
    ];
    suites::only_keys(case, &known)?;
    let catalogs = [basic()];
    let mut page = Validator::new(catalogs.to_vec(), ValidationConfig::strict());
    let budget = Budget::new();
    for step in case["steps"].as_array().ok_or("no steps")? {
        for message in step["payload"].as_array().ok_or("no payload")? {
            let mut message = message.clone();
            // Upstream writes a placeholder for the id.
            message["createSurface"]["catalogId"] = json!(BASIC);
            let taken = page.check(&message);
            let Some(expected) = step.get("expectError") else {
                taken.map_err(|problems| format!("refused: {problems:?}"))?;
                continue;
            };
            if expected["category"] == "ValidationError" && taken.is_err() {
                return Ok(End::Passed);
            }
            // A bad template is found when its property is resolved.
            let text = &message["createSurface"]["components"][0]["text"];
            let evaluation = Evaluation {
                data: &Value::Null,
                catalogs: Scope::new(&catalogs, Some(BASIC)),
                path: "/",
                index: None,
                budget: &budget,
            };
            let Err(Unresolved::Failed(failure)) = try_resolve_dynamic(text, &evaluation) else {
                return Err("nothing failed".to_owned());
            };
            return is_expected(expected, &failure).map(|()| End::Passed);
        }
    }
    let surface = page.surface("main").ok_or("no surface")?;
    let data = surface.data();
    let evaluation = Evaluation {
        data: &data,
        catalogs: Scope::new(&catalogs, Some(BASIC)),
        path: "/",
        index: None,
        budget: &budget,
    };
    let expected = &case["expect"]["surfaces"]["main"]["components"];
    let mut late = false;
    for (id, properties) in expected.as_object().ok_or("no components are expected")? {
        let component = surface.component(id).ok_or("no such component")?;
        for (name, expected) in properties.as_object().ok_or("no properties")? {
            if try_resolve_dynamic(&component[name], &evaluation).err() == Some(Unresolved::Late) {
                late = true;
                continue;
            }
            let value = resolve_dynamic(&component[name], &evaluation);
            // Every setting of these cases is a text.
            check(expected.as_str() == Some(&value.to_text()), || {
                format!("{id}/{name} is {value:?}, and not {expected}")
            })?;
        }
    }
    Ok(if late { End::Late } else { End::Passed })
}

/// Runs a suite: how many cases passed, are left to the page, and are left out by the profile.
fn run(suite: &str) -> [usize; 3] {
    type Listed = BTreeMap<String, BTreeMap<String, Vec<String>>>;
    let listed: Listed = serde_json::from_str(&read("crates/forma-a2ui/tests/eval/left-out.json"))
        .expect("reasons, suites and names");
    let names = |reason: &str| listed[reason].get(suite).cloned().unwrap_or_default();
    let mut ends = BTreeMap::new();
    ends.extend(names("late").into_iter().map(|name| (name, End::Late)));
    ends.extend(
        names("gesture")
            .into_iter()
            .map(|name| (name, End::Gesture)),
    );
    assert_eq!(listed.len(), 2);

    let left_out = left_out(suite);
    let mut count = [0, ends.len(), 0];
    let mut wrong = Vec::new();
    for case in suites::cases(suite, &suites::Suite::default()) {
        let name = &case.name;
        if left_out.contains(name) {
            count[2] += 1;
            continue;
        }
        let end = match case.fields["action"].as_str() {
            Some("evaluate_function") => evaluate_function(&case.fields),
            Some("parse_expression_template") => parse_expression(&case.fields),
            Some("validate") => validate(&case.fields),
            other => Err(format!("no driver for {other:?}")),
        };
        let wanted = ends.remove(name).unwrap_or(End::Passed);
        count[0] += usize::from(wanted == End::Passed);
        if end.as_ref() != Ok(&wanted) {
            wrong.push(format!("{name}: {end:?}, and not {wanted:?}"));
        }
    }
    wrong.extend(
        ends.keys()
            .map(|name| format!("{name}: left-out.json lists it, and it did not run")),
    );
    assert!(
        wrong.is_empty(),
        "{suite}: {} are wrong\n{}",
        wrong.len(),
        wrong.join("\n")
    );
    count
}

#[test]
fn every_case_of_functions_yaml_passes_or_is_left_to_the_page() {
    assert_eq!(run(FUNCTIONS), [106, 44, 10]);
}

#[test]
fn every_case_of_expressions_yaml_passes_or_is_left_to_the_page() {
    assert_eq!(run(EXPRESSIONS), [110, 1, 0]);
}
