//! Reads a model's answer and holds it to what a model may send, before the validator sees it.

use serde_json::{Map, Value};

use super::model::Reply;
use super::tool::TOOL;
use crate::data::index;
use crate::evaluator::MAX_PROBLEMS;
use crate::pointer::{self, join};
use crate::regex::refused_in;
use crate::surface::MAX_EVENT;
use crate::types::ErrorCode;
use crate::Problem;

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
        return Err(too_long());
    }
    let mut messages = Vec::new();
    for call in &reply.calls {
        // The error of the parser has a place and what it expected there, and no text of the answer.
        let arguments: Value = serde_json::from_str(&call.arguments).map_err(|error| {
            let place = place(&call.arguments, &error);
            format!("It is not valid JSON: {error}. {place}Check that every bracket is closed once, in the right order.\n")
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

/// How much of the answer around the place of a mistake is repeated, in characters before and after it.
const AROUND: (usize, usize) = (48, 16);

/// How many open brackets a report names. An answer that is deeper has other troubles.
const MAX_OPEN: usize = 16;

/// Where a text stops being JSON, in words a model can act on: what stands there, and which brackets are
/// open at that place. A model that is only told the column writes the same answer again.
///
/// The names are the model's own text, as the quoted answer is, and none is longer than `MAX_NAME`.
fn place(text: &str, error: &serde_json::Error) -> String {
    let before: usize = text
        .split_inclusive('\n')
        .take(error.line().saturating_sub(1))
        .map(str::len)
        .sum();
    let mut at = (before + error.column().saturating_sub(1)).min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    // The brackets that are open at the place, each with the name it stands under.
    let mut open: Vec<(char, String)> = Vec::new();
    let (mut last, mut name) = (String::new(), String::new());
    let mut characters = text[..at].chars();
    while let Some(one) = characters.next() {
        match one {
            '"' => {
                last.clear();
                while let Some(inner) = characters.next().filter(|inner| *inner != '"') {
                    let inner = if inner == '\\' {
                        characters.next()
                    } else {
                        Some(inner)
                    };
                    last.extend(inner.filter(|_| last.chars().count() < MAX_NAME));
                }
            }
            ':' => name = std::mem::take(&mut last),
            '{' | '[' => open.push((one, std::mem::take(&mut name))),
            '}' | ']' => {
                open.pop();
                name.clear();
            }
            ',' => name.clear(),
            _ => {}
        }
    }
    let tail = |text: &str, count: usize| -> String {
        let from = text.char_indices().rev().nth(count.saturating_sub(1));
        text[from.map_or(0, |(from, _)| from)..].to_owned()
    };
    let stands: String = text[at..].chars().take(AROUND.1).collect();
    let mut says = format!(
        "At that place the text reads {:?} and then {stands:?}. ",
        tail(&text[..at], AROUND.0)
    );
    if open.is_empty() || open.len() > MAX_OPEN {
        return says;
    }
    let named = open.iter().map(|(bracket, name)| match name.as_str() {
        "" => format!("`{bracket}`"),
        name => format!("{name:?} `{bracket}`"),
    });
    let closes: String = open
        .iter()
        .rev()
        .map(|(bracket, _)| if *bracket == '{' { '}' } else { ']' })
        .collect();
    let named = named.collect::<Vec<_>>().join(", ");
    says.push_str(&format!("Open there, the outermost first: {named}. "));
    // A name in a list: the object that it belongs to was closed before it.
    if stands.starts_with(':') && open.last().is_some_and(|(bracket, _)| *bracket == '[') {
        says.push_str("A list holds no names, so the object before that place was closed one bracket too early. ");
    } else {
        says.push_str(&format!(
            "If the answer is whole at that place, `{closes}` ends it and nothing follows. "
        ));
    }
    says
}

/// What a model is told of an answer that is larger than one may be.
pub(super) fn too_long() -> String {
    format!("It is larger than {MAX_ANSWER} bytes.\n")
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
        for (path, refusal) in refused_in(component) {
            let path = format!("/components/{index}{path}");
            let says = format!("A page refuses this pattern. {refusal}.");
            found.add_as(ErrorCode::ExpressionError, path, id, says);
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
