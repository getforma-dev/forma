//! What the `@checks` of a component say: `evaluateChecks` of `packages/a2ui/src/engine/functions.ts`.

use std::borrow::Cow;

use serde_json::Value;

use super::value::{units, View};
use super::{Evaluation, Outcome, Resolved, Unresolved};
use crate::types::ValidationResultSeverity as Severity;

/// What a page says of a rule that could not be worked out, when the agent gives no sentence of its own.
pub const UNCHECKED: &str = "This could not be checked.";

/// What the `@checks` of a component say.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct CheckResults<'a> {
    /// False when a check failed as an error, which disables what depends on it. A warning and an information do not.
    pub is_valid: bool,
    /// Every rule that did not pass, in order. A rule that is late is passed over.
    pub validation_results: Vec<CheckResult<'a>>,
}

/// One rule that did not pass.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct CheckResult<'a> {
    /// The sentence of the rule or of what it found.
    pub message: Option<Cow<'a, str>>,
    /// An error, unless what it found says otherwise.
    pub severity: Severity,
    /// Why the rule could not be worked out, which is an error. Its message is then the rule's own or [`UNCHECKED`].
    pub failure: Option<super::Failure>,
}

/// Runs the check rules of a component, the value of `@checks`. Each rule has the caps of a binding.
///
/// After the [`Budget`](super::Budget) is spent no rule is judged, and the drawing must not be used.
#[must_use]
pub fn evaluate_checks<'a>(rules: &'a Value, evaluation: &Evaluation<'a>) -> CheckResults<'a> {
    let rules = rules.as_array().map(Vec::as_slice).unwrap_or_default();
    let mut validation_results = Vec::new();
    // Every row of a template judges every rule again.
    if evaluation.budget.look_at(rules.len()).is_ok() {
        for rule in rules {
            match failed_check(rule, evaluation) {
                Ok(result) => validation_results.extend(result),
                Err(Unresolved::Spent) => break,
                Err(_) => {}
            }
        }
    }
    let is_error = |result: &CheckResult<'_>| matches!(result.severity, Severity::Error);
    CheckResults {
        is_valid: !validation_results.iter().any(is_error),
        validation_results,
    }
}

/// The result of a rule that did not pass.
fn failed_check<'a>(
    rule: &'a Value,
    evaluation: &Evaluation<'a>,
) -> Outcome<Option<CheckResult<'a>>> {
    let budget = evaluation.budget;
    let said = rule.get("message").and_then(Value::as_str);
    let condition = rule.get("condition").unwrap_or(&Value::Null);
    let value = match super::try_resolve_dynamic(condition, evaluation) {
        Ok(value) => value,
        Err(Unresolved::Failed(failure)) => {
            let message = said.unwrap_or(UNCHECKED);
            budget.hand_on(units(message) + 1)?;
            return Ok(Some(CheckResult {
                message: Some(Cow::Borrowed(message)),
                severity: Severity::Error,
                failure: Some(failure),
            }));
        }
        Err(other) => return Err(other),
    };
    let view = value.view();
    if view.truth() {
        return Ok(None);
    }
    // Only an object with a boolean `valid` is a check result.
    let is_result = matches!(view.member("valid"), View::Json(Value::Bool(false)));
    let result = if is_result { view } else { View::Nothing };
    // The four members that the standard names are part of the rule. Data may have any number of others.
    budget.look_at(result.size().saturating_sub(4))?;

    let severity = match result.member("severity").as_str() {
        Some("warning") => Severity::Warning,
        Some("info") => Severity::Info,
        _ => Severity::Error,
    };
    let found = text_of(&value, is_result);
    // A rule speaks for the function it calls. Data at a path speaks for itself.
    let said = said.map(Cow::Borrowed);
    let message = if condition.get("@call").is_some() {
        said.or(found)
    } else {
        found.or(said)
    };
    // The page keeps the result with every member it has, and with these three.
    let has = |name: &str| !matches!(result.member(name), View::Nothing);
    let others = result.size()
        - ["message", "valid", "severity"]
            .iter()
            .filter(|name| has(name))
            .count();
    let members = others + 2 + usize::from(message.is_some());
    let characters = message.as_deref().map_or(0, units);
    budget.hand_on(characters + members.saturating_sub(3).max(1))?;
    Ok(Some(CheckResult {
        message,
        severity,
        failure: None,
    }))
}

/// The sentence of a check result. One of the data stays where it is: a thousand rules may find the same.
fn text_of<'a>(value: &Resolved<'a>, is_result: bool) -> Option<Cow<'a, str>> {
    match value {
        _ if !is_result => None,
        Resolved::Json(value) => value.get("message")?.as_str().map(Cow::Borrowed),
        other => {
            let message = other.view().member("message").as_str()?;
            Some(Cow::Owned(message.to_owned()))
        }
    }
}
