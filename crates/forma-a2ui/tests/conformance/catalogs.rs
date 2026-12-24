//! Cases about catalog documents: `from_json` of `core/catalog.yaml`, and the specification's cases for
//! `catalog_definition.json`.

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{Catalog, CatalogError, PROTOCOL_VERSION};
use serde_json::{json, Map, Value};

use crate::run::{Pass, Verdict};
use crate::suites::{only_keys, upstream, Case};

/// The components and functions of the Basic Catalog, from its implementation guide. The crate has no
/// catalog built in, so `matchesBuiltinCatalog` compares the loaded document with this list.
const BASIC_COMPONENTS: [&str; 18] = [
    "AudioPlayer",
    "Button",
    "Card",
    "CheckBox",
    "ChoicePicker",
    "Column",
    "DateTimeInput",
    "Divider",
    "Icon",
    "Image",
    "List",
    "Modal",
    "Row",
    "Slider",
    "Tabs",
    "Text",
    "TextField",
    "Video",
];
const BASIC_FUNCTIONS: [&str; 14] = [
    "and",
    "email",
    "formatCurrency",
    "formatDate",
    "formatNumber",
    "formatString",
    "length",
    "not",
    "numeric",
    "openUrl",
    "or",
    "pluralize",
    "regex",
    "required",
];

/// Whether a path in the document is where a cause shows.
type Pins = fn(&str) -> bool;

/// Upstream's wording for an error, and the place in the document that pins the same cause here.
const CAUSES: [(&str, Pins); 4] = [
    (
        "catalog_id must be provided or exist in catalog schema",
        |path| path == "/catalogId",
    ),
    ("requiresUserActivation", |path| {
        path.ends_with("/requiresUserActivation")
    }),
    ("Invalid UAX #31 component identifier", |path| {
        path.starts_with("/components/") && path.matches('/').count() == 2
    }),
    ("Unsupported external $ref", |path| path.ends_with("/$ref")),
];

/// Loads a document. A document without a version is read as 1.0, the version its suite is read as.
pub(crate) fn load(document: &Value) -> Result<Catalog, CatalogError> {
    let mut document = document.clone();
    if let Value::Object(document) = &mut document {
        document
            .entry("protocolVersion")
            .or_insert(json!(PROTOCOL_VERSION));
    }
    Catalog::from_json(&document)
}

/// A case that says whether a document is a valid catalog.
pub(crate) fn definition(case: &Case) -> Verdict {
    only_keys(&case.suite, &["schema"])?;
    only_keys(&case.fields, &["description", "valid", "data"])?;
    let data = case.fields.get("data").ok_or("no data")?;
    match (case.fields.get("valid"), load(data)) {
        (Some(Value::Bool(true)), Ok(_)) => Ok(Pass::Little),
        (Some(Value::Bool(false)), Err(_)) => Ok(Pass::Checked),
        (_, loaded) => Err(format!(
            "the loader said {:?}",
            loaded.map(|catalog| catalog.id().to_owned())
        )),
    }
}

pub(crate) fn from_json(case: &Case) -> Verdict {
    let known = [
        "name",
        "features",
        "description",
        "action",
        "protocolVersion",
        "catalog",
        "catalogPath",
        "catalogId",
        "expect",
        "expectError",
    ];
    only_keys(&case.fields, &known)?;
    let version = case.fields.get("protocolVersion");
    if version.is_some_and(|version| version != PROTOCOL_VERSION) {
        return Err(format!("the case is for version {version:?}"));
    }
    let mut document = match (case.fields.get("catalog"), case.fields.get("catalogPath")) {
        (Some(document), None) => document.clone(),
        (None, Some(Value::String(path))) => upstream(path),
        _ => return Err("the case names no document, or two".to_owned()),
    };
    if let (Some(id), Value::Object(document)) = (case.fields.get("catalogId"), &mut document) {
        document.entry("catalogId").or_insert(id.clone());
    }

    let loaded = load(&document);
    if let Some(expected) = case.fields.get("expectError") {
        let error = match loaded {
            Ok(_) => return Err("the document was accepted".to_owned()),
            Err(error) => error,
        };
        return refused(expected, &error);
    }
    let catalog = loaded.map_err(|error| error.to_string())?;
    match case.fields.get("expect") {
        Some(Value::Object(expected)) => {
            described(expected, &document, &catalog).map(|()| Pass::Checked)
        }
        Some(_) => Err("expect is no object".to_owned()),
        None => Ok(Pass::Little),
    }
}

fn refused(expected: &Value, error: &CatalogError) -> Verdict {
    let expected = expected.as_object().ok_or("expectError is no object")?;
    only_keys(expected, &["category", "message"])?;
    if expected.get("category") != Some(&json!("CatalogError"))
        || error.code() != ErrorCode::CatalogError
    {
        return Err(format!(
            "expected {:?}, got {:?}",
            expected.get("category"),
            error.code()
        ));
    }
    if let Some(message) = expected.get("message") {
        let cause = CAUSES.iter().find(|(wording, _)| message == wording);
        let (_, pins) = cause.ok_or_else(|| format!("no cause is known for {message}"))?;
        if !pins(&error.path) {
            return Err(format!("expected {message}, got: {error}"));
        }
    }
    Ok(Pass::Checked)
}

fn described(
    expected: &Map<String, Value>,
    document: &Value,
    catalog: &Catalog,
) -> Result<(), String> {
    let components: Vec<&str> = catalog.components().keys().map(String::as_str).collect();
    let functions: Vec<&str> = catalog.functions().keys().map(String::as_str).collect();
    for (key, expected) in expected {
        match key.as_str() {
            "catalogId" => equal(key, expected, &json!(catalog.id()))?,
            // Only a document for this version loads.
            "protocolVersion" => equal(key, expected, &json!(PROTOCOL_VERSION))?,
            // A reference that leads out of the document and the standard stops the load.
            "selfContained" => equal(key, expected, &json!(true))?,
            "matchesBuiltinCatalog" => {
                equal(key, expected, &json!(true))?;
                equal("components", &json!(BASIC_COMPONENTS), &json!(components))?;
                equal("functions", &json!(BASIC_FUNCTIONS), &json!(functions))?;
            }
            "components" => {
                equal(key, &names(expected)?, &json!(components))?;
                for (name, expected) in expected.as_object().into_iter().flatten() {
                    let entry = &catalog.components()[name];
                    let mut found = document["components"][name].clone();
                    found["allowedParents"] = json!(entry.allowed_parents);
                    found["allowedChildren"] = json!(entry.allowed_children);
                    same_definition(name, expected, &found)?;
                }
            }
            "functions" => {
                equal(key, &names(expected)?, &json!(functions))?;
                for (name, expected) in expected.as_object().into_iter().flatten() {
                    let entry = &catalog.functions()[name];
                    let found = json!({
                        "returnType": entry.return_type,
                        "allowedCallers": entry.allowed_callers,
                        "requiresUserActivation": entry.requires_user_activation,
                    });
                    same_definition(name, expected, &found)?;
                }
            }
            "componentMetadata" => {
                for (name, expected) in expected
                    .as_object()
                    .ok_or("componentMetadata is no object")?
                {
                    let entry = catalog.components().get(name).ok_or("no such component")?;
                    equal(name, expected, &json!(entry.metadata))?;
                }
            }
            "validComponents" => {
                for component in expected.as_array().ok_or("validComponents is no list")? {
                    let problems = catalog.check_component(component);
                    if !problems.is_empty() {
                        return Err(format!("{component} is refused: {problems:?}"));
                    }
                }
            }
            "invalidComponents" => {
                for component in expected.as_array().ok_or("invalidComponents is no list")? {
                    if catalog.check_component(component).is_empty() {
                        return Err(format!("{component} is accepted"));
                    }
                }
            }
            _ => return Err(format!("the harness does not know the expectation {key:?}")),
        }
    }
    Ok(())
}

/// The names in a list, or in a map from name to definition, in order.
fn names(expected: &Value) -> Result<Value, String> {
    let names: Option<Vec<&str>> = match expected {
        Value::Array(names) => names.iter().map(Value::as_str).collect(),
        Value::Object(entries) => Some(entries.keys().map(String::as_str).collect()),
        _ => None,
    };
    let mut names = names.ok_or_else(|| format!("{expected} names nothing"))?;
    names.sort_unstable();
    Ok(json!(names))
}

/// Every member the case names, and none it does not know.
fn same_definition(name: &str, expected: &Value, found: &Value) -> Result<(), String> {
    for (key, expected) in expected.as_object().ok_or("a definition is no object")? {
        let found = found
            .get(key)
            .ok_or_else(|| format!("{name} has no {key}"))?;
        equal(&format!("{name}.{key}"), expected, found)?;
    }
    Ok(())
}

fn equal(what: &str, expected: &Value, found: &Value) -> Result<(), String> {
    if expected == found {
        return Ok(());
    }
    Err(format!("{what}: expected {expected}, got {found}"))
}
