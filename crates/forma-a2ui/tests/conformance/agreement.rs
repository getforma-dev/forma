//! `resolve_catalogs`: the catalogs that a page and a server have in common.

use std::sync::Arc;
use std::time::SystemTime;

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{Catalog, ServedCatalogs};
use serde_json::{json, Map, Value};

use crate::catalogs::load;
use crate::run::{Pass, Verdict};
use crate::suites::{only_keys, upstream, Case};

pub(crate) fn resolve(case: &Case) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "args",
        "expect",
        "expect_error",
    ];
    only_keys(&case.fields, &known)?;
    let args = object(case.fields.get("args"), "args")?;
    only_keys(
        args,
        &[
            "catalogs",
            "renderer_capabilities",
            "accepts_inline_catalogs",
        ],
    )?;
    if args.get("accepts_inline_catalogs") == Some(&json!(true)) {
        return Err("the crate accepts no catalog from a page".to_owned());
    }
    let registered = args.get("catalogs").and_then(Value::as_array);
    let registered = registered.ok_or("args.catalogs is no list")?;
    let registered: Result<Vec<_>, _> = registered.iter().map(registration).collect();
    let agreed = ServedCatalogs::new(registered?)
        .agree(args.get("renderer_capabilities"), SystemTime::now());

    match (case.fields.get("expect"), case.fields.get("expect_error")) {
        (Some(expected), None) => {
            let agreed = agreed.map_err(|error| error.to_string())?;
            active(object(Some(expected), "expect")?, &agreed).map(|()| Pass::Checked)
        }
        (None, Some(expected)) => {
            let expected = object(Some(expected), "expect_error")?;
            only_keys(expected, &["category"])?;
            let error = match agreed {
                Ok(_) => return Err("the capabilities were accepted".to_owned()),
                Err(error) => error,
            };
            let category = match error.code {
                ErrorCode::CatalogNotFound | ErrorCode::CatalogError => "CatalogError",
                ErrorCode::ValidationFailed => "ValidationError",
                _ => "another",
            };
            if expected.get("category") != Some(&json!(category)) {
                return Err(format!(
                    "expected {expected:?}, got {:?}: {error}",
                    error.code
                ));
            }
            Ok(Pass::Checked)
        }
        _ => Err("the case expects nothing, or two things".to_owned()),
    }
}

fn object<'a>(value: Option<&'a Value>, name: &str) -> Result<&'a Map<String, Value>, String> {
    value
        .and_then(Value::as_object)
        .ok_or_else(|| format!("{name} is no object"))
}

fn registration(entry: &Value) -> Result<Arc<Catalog>, String> {
    let entry = object(Some(entry), "a registration")?;
    only_keys(entry, &["catalog"])?;
    let path = entry.get("catalog").and_then(Value::as_str);
    let document = upstream(&format!("conformance/{}", path.ok_or("no catalog")?));
    load(&document)
        .map(Arc::new)
        .map_err(|error| error.to_string())
}

/// `active_catalog_ids` is compared as a set, as the suite asks.
fn active(expected: &Map<String, Value>, agreed: &[Arc<Catalog>]) -> Result<(), String> {
    only_keys(expected, &["active_catalog_ids", "catalogs"])?;
    let sorted = |names: &Value| -> Result<Vec<String>, String> {
        let names = names.as_array().ok_or("no list of names")?;
        let mut names: Vec<String> = names.iter().map(Value::to_string).collect();
        names.sort_unstable();
        Ok(names)
    };
    let same = |what: &str, expected: Option<&Value>, found: Value| {
        let expected = sorted(expected.ok_or_else(|| format!("no {what}"))?)?;
        if expected == sorted(&found)? {
            return Ok(());
        }
        Err(format!("{what}: expected {expected:?}, got {found}"))
    };
    let ids: Vec<&str> = agreed.iter().map(|catalog| catalog.id()).collect();
    same(
        "active_catalog_ids",
        expected.get("active_catalog_ids"),
        json!(ids),
    )?;
    for entry in expected
        .get("catalogs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let entry = object(Some(entry), "an expected catalog")?;
        only_keys(entry, &["catalog_id", "components"])?;
        let id = entry.get("catalog_id").and_then(Value::as_str);
        let catalog = agreed.iter().find(|catalog| Some(catalog.id()) == id);
        let catalog = catalog.ok_or_else(|| format!("{id:?} is not active"))?;
        let components: Vec<&String> = catalog.components().keys().collect();
        same("components", entry.get("components"), json!(components))?;
    }
    Ok(())
}
