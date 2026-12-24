//! Reads a model's answer and holds it to what a model may send, before the validator sees it.

use serde_json::{Map, Value};

use super::model::Reply;
use super::tool::TOOL;
use crate::check::nested_calls;
use crate::data::index;
use crate::evaluator::MAX_PROBLEMS;
use crate::pointer::{self, join};
use crate::surface::MAX_EVENT;
use crate::types::ErrorCode;
use crate::{check_pattern, Problem};

/// The largest answer that is read, in bytes: a page takes no larger event.
pub(super) const MAX_ANSWER: usize = MAX_EVENT;

/// The largest message that is sent, in bytes. The rest of the event is for what stands around it, of
/// which the surface's id is the longest part.
pub(super) const MAX_MESSAGE: usize = MAX_EVENT - 8_192;

/// The member of a surface's data that is the application's.
pub(super) const APP: &str = "app";

/// How much of a property's name a problem repeats, in characters.
const MAX_NAME: usize = 40;

/// The messages a model may send, and the properties it may write in each.
const MESSAGES: [(&str, &[&str]); 3] = [
    (
        "createSurface",
        &["surfaceId", "catalogId", "components", "dataModel"],
    ),
    ("updateComponents", &["surfaceId", "components"]),
    ("updateDataModel", &["surfaceId", "path", "value"]),
];

/// The messages in a reply, or why it cannot be read.
pub(super) fn messages(reply: &Reply) -> Result<Vec<Value>, String> {
    if reply.cut_off {
        let says = "It was cut off at the length limit. Send less: fewer components, and bindings to the application's data in place of values.\n";
        return Err(says.to_owned());
    }
    if reply.calls.is_empty() || reply.calls.iter().any(|call| call.name != TOOL) {
        return Err(format!(
            "An answer is a call of `{TOOL}` and of no other tool.\n"
        ));
    }
    if size(reply) > MAX_ANSWER {
        return Err(format!("It is larger than {MAX_ANSWER} bytes.\n"));
    }
    let mut messages = Vec::new();
    for call in &reply.calls {
        // The error of the parser has a place and what it expected there, and no text of the answer.
        let arguments: Value = serde_json::from_str(&call.arguments).map_err(|error| {
            format!("It is not valid JSON: {error}. Check that every bracket is closed once, in the right order.\n")
        })?;
        match arguments {
            Value::Object(mut object) if object.len() == 1 => match object.remove("messages") {
                Some(Value::Array(more)) => messages.extend(more),
                _ => return Err(form()),
            },
            _ => return Err(form()),
        }
    }
    if messages.is_empty() {
        return Err("It holds no message.\n".to_owned());
    }
    Ok(messages)
}

pub(super) fn size(reply: &Reply) -> usize {
    reply.calls.iter().map(|call| call.arguments.len()).sum()
}

fn form() -> String {
    "The arguments must be {\"messages\": [...]}, a list of messages and nothing else.\n".to_owned()
}

/// What a message holds that is not a model's to send. The rest is the validator's to judge.
///
/// `app` is the application's data on this surface.
pub(super) fn not_a_models(message: &Value, surface_id: &str, app: Option<&Value>) -> Vec<Problem> {
    let mut found = Found::new(surface_id);
    let operations = message.as_object().into_iter().flatten();
    let mut operations = operations.filter(|(key, _)| *key != "version");
    let known = match (operations.next(), operations.next()) {
        (Some((kind, body)), None) => {
            let known = MESSAGES.iter().find(|(known, _)| known == kind);
            known.map(|(kind, allowed)| (*kind, *allowed, body))
        }
        _ => None,
    };
    let Some((kind, allowed, body)) = known else {
        let kinds = MESSAGES.map(|(kind, _)| kind).join(", ");
        let says = format!("A message holds \"version\" and one of {kinds}.");
        found.add(String::new(), None, says);
        return found.problems;
    };
    for name in body.as_object().into_iter().flat_map(Map::keys) {
        if !allowed.contains(&name.as_str()) {
            // The name is the model's own text, so no more of it is repeated than it takes to find it.
            let name: String = name.chars().take(MAX_NAME).collect();
            let says = format!("{name:?} is not yours to send. Leave it out.");
            found.add(join("", &name), None, says);
        }
    }
    if body.get("surfaceId").and_then(Value::as_str) != Some(surface_id) {
        let says = format!("Must be {surface_id:?}, the surface you were asked to draw on.");
        found.add("/surfaceId".to_owned(), None, says);
    }

    let own =
        format!("What is under \"/{APP}\" is the application's. Bind to it, and do not send it.");
    let holds_app = |member: &str| body.get(member).and_then(|data| data.get(APP)).is_some();
    if holds_app("dataModel") {
        found.add(format!("/dataModel/{APP}"), None, own.clone());
    }
    if kind == "updateDataModel" {
        let path = body.get("path").and_then(Value::as_str);
        // A path that cannot be read is the validator's to report.
        let path = pointer::parse(path.unwrap_or_default()).ok();
        let writes = path.is_some_and(|path| match path.first() {
            Some(first) => first == APP,
            None => app.is_some() || holds_app("value"),
        });
        if writes {
            found.add("/path".to_owned(), None, own);
        }
    }
    let components = body.get("components").and_then(Value::as_array);
    for (index, component) in components.into_iter().flatten().enumerate() {
        if component.get("@metadata").is_some() {
            let id = component.get("id").and_then(Value::as_str);
            let says = "\"@metadata\" is not yours to send. Leave it out.".to_owned();
            found.add(format!("/components/{index}/@metadata"), id, says);
        }
    }
    found.problems
}

/// The bindings to application data that is not there, in a message the validator took.
///
/// The model was told the shape of that data, so it made the path up, and a page would draw nothing there
/// without a word.
pub(super) fn made_up_bindings(
    message: &Value,
    surface_id: &str,
    app: Option<&Value>,
) -> Vec<Problem> {
    let mut found = Found::new(surface_id);
    for (index, component) in components(message) {
        let id = component.get("id").and_then(Value::as_str);
        found.bindings(component, &format!("/components/{index}"), id, app);
    }
    found.problems
}

/// The patterns of `regex` calls that a page refuses to match, in a message the validator took.
///
/// The page takes the message too, and then the rule with the call never passes.
pub(super) fn refused_patterns(message: &Value, surface_id: &str) -> Vec<Problem> {
    let mut found = Found::new(surface_id);
    for (index, component) in components(message) {
        let id = component.get("id").and_then(Value::as_str);
        for (path, call) in nested_calls(component) {
            let pattern = call.pointer("/args/pattern").and_then(Value::as_str);
            let pattern = pattern.filter(|_| call["@call"] == "regex");
            if let Some(Err(refusal)) = pattern.map(check_pattern) {
                let path = format!("/components/{index}{path}/args/pattern");
                let says = format!("A page refuses this pattern. {refusal}.");
                found.add_as(ErrorCode::ExpressionError, path, id, says);
            }
        }
    }
    found.problems
}

/// The components of a message, each with its place.
fn components(message: &Value) -> impl Iterator<Item = (usize, &Value)> {
    let mut bodies = message.as_object().into_iter().flat_map(Map::values);
    let components = bodies.find_map(|body| body.get("components")?.as_array());
    components.into_iter().flatten().enumerate()
}

/// Says so when a message does not fit into one event. The application's data is in it by now.
pub(super) fn too_large(message: &Value, surface_id: &str, says: &str) -> Vec<Problem> {
    let mut found = Found::new(surface_id);
    if message.to_string().len() > MAX_MESSAGE {
        let says = format!("Must be {MAX_MESSAGE} bytes or less{says}");
        found.add(String::new(), None, says);
    }
    found.problems
}

struct Found<'a> {
    surface_id: &'a str,
    problems: Vec<Problem>,
}

impl<'a> Found<'a> {
    fn new(surface_id: &'a str) -> Self {
        Self {
            surface_id,
            problems: Vec::new(),
        }
    }

    fn add(&mut self, path: String, component_id: Option<&str>, message: String) {
        self.add_as(ErrorCode::ValidationFailed, path, component_id, message);
    }

    fn add_as(&mut self, code: ErrorCode, path: String, id: Option<&str>, message: String) {
        if self.problems.len() < MAX_PROBLEMS {
            self.problems.push(Problem {
                code,
                surface_id: self.surface_id.to_owned(),
                component_id: id.map(str::to_owned),
                path,
                message,
            });
        }
    }

    fn bindings(&mut self, value: &Value, path: &str, id: Option<&str>, app: Option<&Value>) {
        match value {
            Value::Array(items) => {
                for (index, item) in items.iter().enumerate() {
                    self.bindings(item, &format!("{path}/{index}"), id, app);
                }
            }
            Value::Object(object) => {
                let template = object.get("componentId").and_then(|_| object.get("path"));
                let bound = object.get("@path").or(template).and_then(Value::as_str);
                if let Some(bound) = bound.filter(|bound| is_missing(bound, app)) {
                    let says = format!("The application's data has nothing at {bound:?}.");
                    self.add(path.to_owned(), id, says);
                }
                for (name, inner) in object {
                    self.bindings(inner, &join(path, name), id, app);
                }
            }
            _ => {}
        }
    }
}

/// Whether a path leads into the application's data and to nothing there.
fn is_missing(bound: &str, app: Option<&Value>) -> bool {
    let Ok(path) = pointer::parse(bound) else {
        return false; // relative to the item of a list
    };
    let Some((first, inside)) = path.split_first() else {
        return false;
    };
    let mut at = app;
    for name in inside {
        at = at.and_then(|value| match value {
            Value::Array(items) => items.get(index(name)?),
            value => value.get(name),
        });
    }
    first == APP && at.is_none()
}
