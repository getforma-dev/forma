//! Which passes check little, by one rule that reads the case and nothing else: the case refuses nothing, and
//! all it expects is that what was sent is there. It is the rule of the engine's harness (`checksLittle`).

use serde_json::{json, Map, Value};

use crate::suites::Case;
use crate::surfaces::{calls, turn_messages};

fn list(value: Option<&Value>) -> &[Value] {
    let list = value.and_then(Value::as_array);
    list.map(Vec::as_slice).unwrap_or_default()
}

/// Whether each property of each component is in what was sent. `null` is upstream's word for a key that is
/// gone, so it is a real check.
fn all_sent<'a>(components: impl Iterator<Item = &'a Value>, sent: &str) -> bool {
    let mut properties = components.flat_map(|it| it.as_object().into_iter().flat_map(Map::values));
    properties.all(|value| !value.is_null() && sent.contains(&value.to_string()))
}

/// What a surface is expected to be, where that is more than what was sent. `sendDataModel` and `metadata`
/// are not compared on this side, so they are no check.
fn is_echo(surfaces: Option<&Value>, data: &str, sent: &str) -> bool {
    let surfaces = surfaces.and_then(Value::as_object).into_iter().flatten();
    surfaces.map(|(_, surface)| surface).all(|surface| {
        let components = &surface["components"];
        let listed = components.as_array().into_iter().flatten();
        let named = components.as_object().into_iter().flat_map(Map::values);
        surface.get("exists") != Some(&Value::Bool(false))
            && surface.get(data).is_none()
            && all_sent(listed.chain(named), sent)
    })
}

pub(crate) fn checks_little(case: &Case) -> bool {
    let fields = &case.fields;
    let refused = |it: &Value| it.get("expectError").or(it.get("expect_error")).is_some();
    let case_refuses = fields.contains_key("expectError") || fields.contains_key("expect_error");
    match fields.get("action").and_then(Value::as_str) {
        // One message, document or declaration against a schema.
        None => fields.get("valid") != Some(&json!(false)),
        Some("validate_common_type") => !list(fields.get("steps")).iter().any(refused),
        Some("validate" | "process_messages") => calls(case).is_ok_and(|calls| {
            let sent = calls.iter().map(|call| {
                let messages = call.get("messages").or_else(|| call.get("payload"));
                messages.map_or_else(String::new, Value::to_string)
            });
            let sent: String = sent.collect();
            calls.iter().all(|call| {
                let expected = call.get("expect").and_then(|it| it.get("surfaces"));
                !call.contains_key("expectError") && is_echo(expected, "dataModel", &sent)
            })
        }),
        Some("renderer_state_turns") => {
            let turns = list(fields.get("turns"));
            let sent = turns.iter().filter_map(|turn| turn_messages(turn).ok());
            let sent: String = sent.map(|messages| messages.to_string()).collect();
            let mut expected = turns.iter().map(|turn| turn.get("expect_surfaces"));
            !turns.iter().any(refused) && expected.all(|it| is_echo(it, "data", &sent))
        }
        // What is expected is what the document says, so only a list of components that pass is no check.
        Some("from_json") => {
            let expected = fields.get("expect").and_then(Value::as_object);
            let mut kinds = expected.into_iter().flat_map(Map::keys);
            !case_refuses && kinds.all(|key| key == "validComponents")
        }
        // What is expected is the message, or the declaration, handed back.
        Some("process_renderer_message" | "read_renderer_capabilities") => !case_refuses,
        _ => false,
    }
}

/// The case with another expectation. Each value under a member `expect...` is changed, and so is the case's
/// `valid`. The components that must be valid and those that must not change places.
pub(crate) fn spoiled(case: &Case) -> Case {
    let mut changed = case.clone();
    for (key, value) in &mut changed.fields {
        if key == "valid" || key.starts_with("expect") {
            spoil(value);
        } else {
            find(value);
        }
    }
    changed
}

/// Looks for expectations further down, as in a step or a turn.
fn find(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(find),
        Value::Object(object) => {
            for (key, value) in object {
                if key.starts_with("expect") {
                    spoil(value);
                } else {
                    find(value);
                }
            }
        }
        _ => {}
    }
}

/// Another category that the harness knows. A word it does not know would fail before anything is compared.
fn other_category(category: &Value) -> &'static str {
    if category == "DataError" {
        "CatalogError"
    } else {
        "DataError"
    }
}

fn spoil(value: &mut Value) {
    match value {
        Value::Null => *value = json!({ "~": "~" }),
        Value::Bool(flag) => *flag = !*flag,
        Value::Number(number) => {
            let number = number.as_f64().unwrap_or_default();
            *value = json!(if number == 0.0 { 1.0 } else { -2.0 * number });
        }
        Value::String(text) => text.push('~'),
        Value::Array(items) if items.is_empty() => items.push(json!("~")),
        Value::Array(items) => items.iter_mut().for_each(spoil),
        Value::Object(object) if object.is_empty() => {
            object.insert("~".to_owned(), Value::Null);
        }
        Value::Object(object) => {
            let valid = object.remove("validComponents");
            let invalid = object.remove("invalidComponents");
            if valid.is_none() && invalid.is_none() {
                for (key, value) in &mut *object {
                    if key == "category" {
                        *value = json!(other_category(value));
                    } else {
                        spoil(value);
                    }
                }
            }
            object.extend(valid.map(|it| ("invalidComponents".to_owned(), it)));
            object.extend(invalid.map(|it| ("validComponents".to_owned(), it)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::suites::Rules;

    #[test]
    fn a_key_that_has_to_be_gone_is_a_real_check() {
        let case = |properties: Value| {
            let components = json!([{ "id": "root", "component": "Text", "text": null }]);
            let fields = json!({
                "action": "validate",
                "messages": [{ "updateComponents": { "surfaceId": "s", "components": components } }],
                "expect": { "surfaces": { "s": { "components": { "root": properties } } } },
            });
            Case {
                name: "x".to_owned(),
                rules: Rules::None,
                fields: fields.as_object().expect("fields").clone(),
                suite: Map::new(),
            }
        };
        assert!(checks_little(&case(json!({ "component": "Text" }))));
        assert!(!checks_little(&case(json!({ "component": "Badge" }))));
        assert!(!checks_little(&case(
            json!({ "component": "Text", "@metadata": null })
        )));
    }
}
