//! What a page declares about itself, and what an agent does.

use forma_a2ui::schema::{AGENT_CAPABILITIES, SCHEMA};
use forma_a2ui::table::check;
use forma_a2ui::types::{AgentCapabilities, ErrorCode};
use forma_a2ui::{read_renderer_capabilities, PROTOCOL_VERSION};
use serde_json::{json, Value};

use crate::run::{Pass, Verdict};
use crate::suites::{only_keys, Case};

/// The capabilities in the metadata of a transport, for one version of the protocol.
pub(crate) fn read(case: &Case) -> Verdict {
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
    let args = case.fields.get("args").and_then(Value::as_object);
    let args = args.ok_or("no args")?;
    only_keys(args, &["version", "metadata"])?;
    if args.get("version") != Some(&json!(PROTOCOL_VERSION)) {
        return Err("a case for another version of the protocol".to_owned());
    }
    let read = read_renderer_capabilities(args.get("metadata").ok_or("no metadata")?);

    if let Some(expected) = case.fields.get("expect_error") {
        if *expected != json!({ "category": "CatalogError" }) {
            return Err(format!("the harness does not know the error {expected}"));
        }
        return match read {
            Err(error) if error.code == ErrorCode::CatalogError => Ok(Pass::Checked),
            other => Err(format!("got {other:?}")),
        };
    }
    let read = json!(read.map_err(|error| error.to_string())?);
    if case.fields.get("expect") == Some(&read) {
        Ok(Pass::Checked)
    } else {
        Err(format!("got {read}"))
    }
}

/// A declaration of an agent, by the schema of the file.
pub(crate) fn declared(case: &Case) -> Verdict {
    only_keys(&case.suite, &["schema"])?;
    only_keys(&case.fields, &["description", "valid", "data"])?;
    let data = case.fields.get("data").ok_or("no data")?;
    let issues = check(SCHEMA, AGENT_CAPABILITIES, data);
    let read = serde_json::from_value::<AgentCapabilities>(data.clone());
    match (case.fields.get("valid"), issues.is_empty(), read) {
        (Some(Value::Bool(true)), true, Ok(read)) if json!(read) == *data => Ok(Pass::Checked),
        (Some(Value::Bool(false)), false, Err(_)) => Ok(Pass::Checked),
        (valid, _, read) => Err(format!("valid is {valid:?}, with {issues:?} and {read:?}")),
    }
}
