//! What a page sends back: the specification's own cases, and how an agent reads such a message.

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{read_message, Problem};
use serde_json::{json, Value};

use crate::run::{Pass, Verdict};
use crate::suites::{only_keys, Case};

/// `ValidationError`: the message itself is wrong.
fn about_the_message(problems: &[Problem]) -> bool {
    let known = [ErrorCode::ValidationFailed, ErrorCode::InvalidReservedKey];
    problems.iter().all(|problem| known.contains(&problem.code))
}

/// The one key beside the version.
fn kind(message: &Value) -> Option<&str> {
    let mut keys = message.as_object()?.keys().map(String::as_str);
    keys.find(|key| *key != "version")
}

/// Judges one message by the schema of a page's messages.
pub(crate) fn judge(case: &Case) -> Verdict {
    only_keys(&case.suite, &["schema"])?;
    only_keys(&case.fields, &["description", "valid", "data"])?;
    let data = case.fields.get("data").ok_or("no data")?;
    match (case.fields.get("valid"), read_message(data)) {
        (Some(Value::Bool(true)), Ok(message)) => {
            let read = json!(message);
            (read == *data)
                .then_some(Pass::Checked)
                .ok_or_else(|| format!("it was read as {read}"))
        }
        (Some(Value::Bool(false)), Err(problems)) if about_the_message(&problems) => {
            Ok(Pass::Checked)
        }
        (valid, read) => Err(format!("valid is {valid:?}, and it was read as {read:?}")),
    }
}

/// One message through upstream's processor, which hands it to a callback for its kind. Here the
/// application matches on what `read_message` gives.
pub(crate) fn process(case: &Case) -> Verdict {
    let fields = [
        "name",
        "features",
        "description",
        "action",
        "args",
        "expect",
        "expect_error",
    ];
    only_keys(&case.fields, &fields)?;
    let args = case
        .fields
        .get("args")
        .and_then(Value::as_object)
        .ok_or("no args")?;
    only_keys(args, &["callbacks", "message"])?;
    let read = read_message(args.get("message").ok_or("no message")?);

    if let Some(expected) = case.fields.get("expect_error") {
        if *expected != json!({ "category": "ValidationError" }) {
            return Err(format!("the harness does not know the error {expected}"));
        }
        return match read {
            Err(problems) if about_the_message(&problems) => Ok(Pass::Checked),
            other => Err(format!("got {other:?}")),
        };
    }
    let read = json!(read.map_err(|problems| format!("got {problems:?}"))?);
    let kind = kind(&read).unwrap_or_default();
    let callbacks = args.get("callbacks").and_then(Value::as_array);
    if !callbacks.is_some_and(|callbacks| callbacks.contains(&json!(kind))) {
        return Err(format!("nothing takes the kind {kind:?}"));
    }
    let got = json!({ "handled": true, "callback": { "kind": kind, "message": read } });
    if case.fields.get("expect") == Some(&got) {
        Ok(Pass::Checked)
    } else {
        Err(format!("got {got}"))
    }
}
