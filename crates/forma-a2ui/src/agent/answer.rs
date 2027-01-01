//! Reads a model's answer and holds it to what a model may send, before the validator sees it.

use std::collections::BTreeSet;

use serde_json::{json, Map, Value};

use super::model::Reply;
use super::tool::TOOL;
use crate::check::operation;
use crate::data_model::index;
use crate::eval::{parse_template, Part};
use crate::evaluator::MAX_PROBLEMS;
use crate::pointer::{self, join, PointerError, MAX_PATH};
use crate::regex::refused_in;
use crate::surface::{message, MAX_EVENT};
use crate::types::ErrorCode;
use crate::Problem;

/// The largest answer that is read, in bytes: a page takes no larger event.
pub(super) const MAX_ANSWER: usize = MAX_EVENT;

/// The largest message that is sent, in bytes. The rest of the event is for what stands around it, of
/// which the surface's id is the longest part.
pub(super) const MAX_MESSAGE: usize = MAX_EVENT - 8_192;

/// The member of a surface's data that is the application's.
pub(super) const APP: &str = "app";

/// The function whose text has bindings and calls in it.
const FORMAT: &str = "formatString";

/// How much of a property's name a problem repeats, in characters.
const MAX_NAME: usize = 40;

/// The members of the tool's arguments, in the standard's own words: the components of a surface, the
/// data of a new one, and what changes in the data of one that is up.
pub(super) const COMPONENTS: &str = "components";
pub(super) const DATA_MODEL: &str = "dataModel";
pub(super) const UPDATES: &str = "updateDataModel";

/// The arguments of the one call in a reply, or why it cannot be read.
pub(super) fn arguments(reply: &Reply) -> Result<Map<String, Value>, String> {
    if reply.cut_off {
        let says = "It was cut off at the length limit. Send less: fewer components, and bindings to the application's data in place of values.\n";
        return Err(says.to_owned());
    }
    let [call] = reply.calls.as_slice() else {
        return Err(one_call());
    };
    if call.name != TOOL {
        return Err(one_call());
    }
    if size(reply) > MAX_ANSWER {
        return Err(too_long());
    }
    // The error of the parser has a place and what it expected there, and no text of the answer.
    let arguments: Value = serde_json::from_str(&call.arguments).map_err(|error| {
        let place = place(&call.arguments, &error);
        format!("It is not valid JSON: {error}. {place}Check that every bracket is closed once, in the right order.\n")
    })?;
    let Value::Object(arguments) = arguments else {
        // Which members it has depends on whether the surface is up, and the tool that was offered says it.
        return Err(format!(
            "The arguments must be an object with the members that `{TOOL}` names.\n"
        ));
    };
    // A provider that cannot read what the model wrote for an argument may hand it on as text. Then it is
    // broken JSON like any other, and the model is told where.
    for name in [COMPONENTS, DATA_MODEL, UPDATES] {
        let text = arguments.get(name).and_then(Value::as_str);
        let text = text.filter(|text| text.trim_start().starts_with(['[', '{']));
        let broken = text.and_then(|text| Some((text, serde_json::from_str::<Value>(text).err()?)));
        if let Some((text, error)) = broken {
            let place = place(text, &error);
            return Err(format!("{name:?} is not valid JSON: {error}. {place}Check that every bracket is closed once, in the right order.\n"));
        }
    }
    Ok(arguments)
}

fn one_call() -> String {
    format!("An answer is one call of `{TOOL}` and of no other tool.\n")
}

/// The arguments as a model is told them.
fn form(new: bool) -> String {
    if new {
        format!("{{\"{COMPONENTS}\": [...], \"{DATA_MODEL}\": {{...}}}}")
    } else {
        format!("{{\"{COMPONENTS}\": [...], \"{UPDATES}\": [{{\"path\": ..., \"value\": ...}}]}}")
    }
}

/// A message of the standard that the application writes from an answer, and where in the answer its body
/// stands: a problem of the message is reported at that place.
pub(super) type Written = (Value, String);

/// Writes the messages of the standard from the arguments of a call: one `createSurface` for a surface
/// that is not there yet, and for one that is up what changes in its data and then its components.
///
/// The surface and the catalog are the application's, so no answer names another one. What the arguments
/// hold beside the components and the data is refused, and so is the form of the other case.
///
/// `catalog_id` is the catalog of a surface that is not there yet, and `None` for a surface that is up.
pub(super) fn written(
    arguments: &Map<String, Value>,
    surface_id: &str,
    catalog_id: Option<&str>,
) -> Result<Vec<Written>, Vec<Problem>> {
    let mut found = Found::new(surface_id);
    let new = catalog_id.is_some();
    let (data, other) = if new {
        (DATA_MODEL, UPDATES)
    } else {
        (UPDATES, DATA_MODEL)
    };
    for name in arguments.keys() {
        let says = match name.as_str() {
            name if name == COMPONENTS || name == data => continue,
            // An answer as the kit took it before, or as an example of a catalog shows a message.
            "messages" | "createSurface" | "updateComponents" | "version" => format!(
                "The application writes the messages of the standard itself. Send only the components and the data, as {}.",
                form(new)
            ),
            name if name == other && new => format!(
                "No screen is up yet, so there is nothing to update. Send its data whole, as {DATA_MODEL:?}."
            ),
            name if name == other => format!(
                "The screen is up. Send only what changes in its data, as {UPDATES:?}."
            ),
            // The name is the model's own text, so no more of it is repeated than it takes to find it.
            name => format!(
                "{:?} is not yours to send. Leave it out.",
                name.chars().take(MAX_NAME).collect::<String>()
            ),
        };
        let name: String = name.chars().take(MAX_NAME).collect();
        found.add(join("", &name), None, says);
    }
    let mut messages = Vec::new();
    if let Some(catalog_id) = catalog_id {
        let mut body = json!({ "surfaceId": surface_id, "catalogId": catalog_id });
        for name in [COMPONENTS, DATA_MODEL] {
            if let Some(value) = arguments.get(name) {
                body[name] = value.clone();
            }
        }
        messages.push((message("createSurface", body), String::new()));
    } else {
        match arguments.get(UPDATES) {
            Some(Value::Array(updates)) => {
                for (index, update) in updates.iter().enumerate() {
                    let at = format!("/{UPDATES}/{index}");
                    match update_of(surface_id, update) {
                        Ok(message) => messages.push((message, at)),
                        Err(says) => found.add(at, None, says),
                    }
                }
            }
            Some(_) => {
                let says = "Must be a list of {\"path\", \"value\"}.".to_owned();
                found.add(format!("/{UPDATES}"), None, says);
            }
            None => {}
        }
        if let Some(components) = arguments.get(COMPONENTS) {
            let body = json!({ "surfaceId": surface_id, COMPONENTS: components });
            messages.push((message("updateComponents", body), String::new()));
        }
        if messages.is_empty() && found.problems.is_empty() {
            let says = format!("It changes nothing. Send {COMPONENTS:?}, {UPDATES:?} or both.");
            found.add(String::new(), None, says);
        }
    }
    if found.problems.is_empty() {
        Ok(messages)
    } else {
        Err(found.problems)
    }
}

/// The `updateDataModel` of one entry of the list, or what is wrong with the entry.
pub(super) fn update_of(surface_id: &str, update: &Value) -> Result<Value, String> {
    // The standard reads a change without a path as one of all the data. A model that forgot the path did not
    // ask for that, so it has to write the empty one.
    let both = |members: &&Map<String, Value>| {
        members.len() == 2 && members.contains_key("path") && members.contains_key("value")
    };
    let Some(members) = update.as_object().filter(both) else {
        return Err("Must be {\"path\", \"value\"} and nothing else.".to_owned());
    };
    let mut body = members.clone();
    body.insert("surfaceId".to_owned(), surface_id.into());
    Ok(message("updateDataModel", body.into()))
}

/// A problem of a message at its place in the arguments, where the body of the message stands at `at`.
pub(super) fn in_answer(mut problem: Problem, message: &Value, at: &str) -> Problem {
    // A fault of the data has a path in the data, which is no place in the answer. The sentence about a
    // prototype key begins with its place in the message. For any other fault it is the entry's own `path`.
    let key = format!(" {}", PointerError::PrototypeKey);
    let place = problem.message.strip_suffix(&key).map(str::to_owned);
    let written = operation(message).and_then(|(_, body)| body.get("path")?.as_str());
    if let Some(place) = place.filter(|_| problem.code == ErrorCode::DataError) {
        problem.path = place;
    } else if problem.code != ErrorCode::ValidationFailed && written == Some(&problem.path) {
        problem.path = "/path".to_owned();
    }
    // Most sentences begin with the path, and go on doing so.
    if !problem.path.is_empty() && problem.message.starts_with(&problem.path) {
        problem.message.insert_str(0, at);
    }
    problem.path.insert_str(0, at);
    problem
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

/// What a message that was written from an answer holds that is not a model's to send. The rest is the
/// validator's to judge.
///
/// `app` is the application's data on this surface.
pub(super) fn not_a_models(message: &Value, surface_id: &str, app: Option<&Value>) -> Vec<Problem> {
    let mut found = Found::new(surface_id);
    let Some((kind, body)) = operation(message) else {
        return found.problems;
    };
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
        // The application writes the catalog of a component itself, from its name.
        for name in ["@metadata", "@catalogId"] {
            if component.get(name).is_some() {
                let id = component.get("id").and_then(Value::as_str);
                let says = format!("{name:?} is not yours to send. Leave it out.");
                found.add(format!("/components/{index}/{name}"), id, says);
            }
        }
    }
    found.problems
}

/// The bindings to application data that is not there, and the paths to it in a text, in a message that the validator
/// has yet to take.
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
        // The validator refuses a message with a longer path, and is asked after this. To go on would copy a long name
        // once for each thing under it.
        if path.len() > MAX_PATH {
            return;
        }
        match value {
            Value::Array(items) => {
                for (index, item) in items.iter().enumerate() {
                    self.bindings(item, &format!("{path}/{index}"), id, app);
                }
            }
            Value::Object(object) => {
                for (place, bound) in missing_in(object, app) {
                    let says = format!("The application's data has nothing at {bound:?}.");
                    self.add(format!("{path}{place}"), id, says);
                }
                for (name, inner) in object {
                    self.bindings(inner, &join(path, name), id, app);
                }
            }
            _ => {}
        }
    }
}

/// The paths that an object itself reads and that lead to no application data, each with its place in the object: a
/// binding, the list of a template, or what stands in the text of a `formatString` call as `${/app/total}`.
pub(super) fn missing_in(
    object: &Map<String, Value>,
    app: Option<&Value>,
) -> Vec<(&'static str, String)> {
    let list = object.get("componentId").and_then(|_| object.get("path"));
    let bound = object.get("@path").or(list).and_then(Value::as_str);
    let mut found: Vec<_> = bound
        .map(|path| ("", path.to_owned()))
        .into_iter()
        .collect();
    if object.get("@call").is_some_and(|name| name == FORMAT) {
        let text = object.get("args").and_then(|args| args.get("value"));
        let mut paths = BTreeSet::new();
        read_text(text.and_then(Value::as_str).unwrap_or_default(), &mut paths);
        found.extend(paths.into_iter().map(|path| ("/args/value", path)));
    }
    found.retain(|(_, path)| is_missing(path, app));
    found
}

/// Adds the paths in a text of `formatString`. One that cannot be read has none: a page writes nothing of it.
fn read_text(text: &str, paths: &mut BTreeSet<String>) {
    for part in parse_template(text).unwrap_or_default() {
        read_part(part, paths);
    }
}

fn read_part(part: Part, paths: &mut BTreeSet<String>) {
    match part {
        Part::Path(path) => {
            paths.insert(path);
        }
        Part::Call(name, arguments) => {
            for (argument, value) in arguments {
                match value {
                    Part::Text(text) if name == FORMAT && argument == "value" => {
                        read_text(&text, paths);
                    }
                    value => read_part(value, paths),
                }
            }
        }
        _ => {}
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_that_the_validator_refuses_is_not_walked_to_its_end() {
        let gone = json!({ "@path": "/app/gone" });
        let of = |name: &str| {
            let component = json!({ "id": "a", "component": "Text", name: [gone] });
            let message = json!({ "createSurface": { "components": [component] } });
            made_up_bindings(&message, "main", None).len()
        };
        assert_eq!(of("text"), 1);
        // A long name over a long list would be copied for each thing in it.
        assert_eq!(of(&"n".repeat(MAX_PATH)), 0);
    }

    #[test]
    fn the_text_of_format_string_reads_what_stands_in_it_and_in_its_calls() {
        let app = json!({ "all": 1 });
        let of = |name: &str, text: &str| {
            let call = json!({ "@call": name, "args": { "value": text } });
            let found = missing_in(call.as_object().expect("a call"), Some(&app));
            assert!(found.iter().all(|(place, _)| *place == "/args/value"));
            found.into_iter().map(|(_, path)| path).collect::<Vec<_>>()
        };
        let gone = ["/app/gone"];
        for text in [
            "${/app/gone}",
            "${/app/all} of ${/app/gone}, ${/app/gone}",
            "${formatNumber(value: /app/gone, decimals: 0)}",
            "${upper(value: ${lower(value: ${/app/gone})})}",
            "${formatString(value: 'in ${/app/gone}')}",
        ] {
            assert_eq!(of(FORMAT, text), gone, "{text}");
        }
        for text in [
            "${/app/all}",
            "/app/gone",
            r"\${/app/gone}",
            "${upper(value: '${/app/gone}')}",
            "${gone} ${/mine/gone}",
            "${/app/gone",
        ] {
            assert_eq!(of(FORMAT, text), [""; 0], "{text}");
        }
        // To another function it is a text like any other.
        assert_eq!(of("email", "${/app/gone}"), [""; 0]);
    }
}
