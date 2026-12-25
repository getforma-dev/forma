//! The specification's own cases for messages to the renderer. Each judges one message by one catalog.

use std::sync::Arc;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{check_message, Catalog, Scope};
use serde_json::Value;

use crate::catalogs::load;
use crate::run::Verdict;
use crate::suites::{only_keys, upstream, Case, Rules};

/// The catalog of the suite's file: the one it names, else the Basic Catalog.
pub(crate) fn catalog(case: &Case) -> Result<Catalog, String> {
    let document = match case.suite.get("catalog") {
        Some(Value::String(file)) => upstream(&format!("specification/v1_0/test/{file}")),
        Some(other) => return Err(format!("the suite names the catalog {other}")),
        None => upstream("catalogs/basic/v1/catalog.json"),
    };
    load(&document).map_err(|error| error.to_string())
}

pub(crate) fn judge(case: &Case) -> Verdict {
    only_keys(&case.suite, &["schema", "catalog"])?;
    only_keys(&case.fields, &["description", "valid", "data"])?;
    if case.rules != Rules::Streaming {
        return Err(format!(
            "one message is part of an open run, not {:?}",
            case.rules
        ));
    }
    let catalogs = [Arc::new(catalog(case)?)];
    // Upstream composes the one catalog into its message schema, so it also judges a surface that names none.
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let problems = check_message(case.fields.get("data").ok_or("no data")?, &scope);

    let valid = case
        .fields
        .get("valid")
        .map_or(Some(true), Value::as_bool)
        .ok_or("valid is no boolean")?;
    let about_the_message = problems.iter().all(|problem| {
        matches!(
            problem.code,
            ErrorCode::ValidationFailed | ErrorCode::InvalidReservedKey
        )
    });
    match (valid, problems.is_empty()) {
        (true, true) => Ok(()),
        (false, false) if about_the_message => Ok(()),
        (false, true) => Err("the message is accepted".to_owned()),
        _ => Err(format!("got {problems:?}")),
    }
}
