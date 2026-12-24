//! `validate_common_type` of `core/common_types.yaml`: the generated check table, which every other
//! check rests on.

use forma_a2ui::schema::{place, SCHEMA};
use forma_a2ui::table::check;
use serde_json::{json, Value};

use crate::run::{Pass, Verdict};
use crate::suites::{only_keys, Case};

pub(crate) fn validate(case: &Case) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "protocolVersion",
        "definition",
        "steps",
    ];
    only_keys(&case.fields, &known)?;
    let definition = case
        .fields
        .get("definition")
        .and_then(Value::as_str)
        .ok_or("no definition")?;
    let at = place(definition).ok_or_else(|| format!("the table has no {definition}"))?;
    let steps = case
        .fields
        .get("steps")
        .and_then(Value::as_array)
        .ok_or("no steps")?;
    let mut pass = Pass::Little;
    for step in steps {
        let step = step.as_object().ok_or("a step is no object")?;
        only_keys(step, &["value", "expectError"])?;
        let value = step.get("value").ok_or("a step has no value")?;
        let issues = check(SCHEMA, at, value);
        match step.get("expectError") {
            None if issues.is_empty() => {}
            None => return Err(format!("{value} is refused: {issues:?}")),
            Some(expected) if *expected != json!({ "category": "ValidationError" }) => {
                return Err(format!("the harness does not know the error {expected}"));
            }
            Some(_) if issues.is_empty() => return Err(format!("{value} is accepted")),
            Some(_) => pass = Pass::Checked,
        }
    }
    Ok(pass)
}
