//! Reads the arguments of a call while they arrive, and gives out what is complete.
//!
//! The text is `{"messages": [...]}`. Three things are complete before their message is: the settings of a
//! surface, a component, and a member of the data. Every other message is given out at its end.
//!
//! Each byte is looked at once and each complete value is parsed once, so text that comes one byte at a
//! time costs what it costs in one piece. Below the five levels that are followed, depth is a number.
//! Nothing here judges a message: what is found goes to the checks of the loop, and the whole answer goes
//! to them again when it is over. So this reader may give up at any point, and never has to be right about
//! text that is wrong.

use std::collections::HashSet;

use serde_json::{Map, Value};

use crate::PROTOCOL_VERSION;

/// What is complete, with the place of its message in the answer.
pub(super) type Part = (usize, Found);

pub(super) enum Found {
    /// The settings of a `createSurface`: what stands before its components and its data.
    Surface(Map<String, Value>),
    /// The next component of a `createSurface` or an `updateComponents`.
    Component { surface_id: Value, component: Value },
    /// The next member of the data of a `createSurface`.
    Member {
        surface_id: Value,
        name: String,
        value: Value,
    },
    /// A message that is not given out in parts.
    Message(Value),
}

#[derive(Default)]
pub(super) struct Reader {
    /// How far the text of this call is read.
    at: usize,
    /// The lists and objects it is inside: the arguments, `messages`, a message, its body, and the
    /// components or the data in that.
    inside: Vec<Level>,
    expects: Expects,
    /// A value that is read as one, still arriving.
    value: Option<Arriving>,
    /// Something is not as a model usually writes it. Nothing more is given out.
    unsure: bool,
    /// How many messages have begun, in all calls.
    messages: usize,
    /// Whether this call's `messages` have begun.
    listed: bool,
    message: Option<Message>,
}

struct Level {
    list: bool,
    /// In an object, the name of the member that is being read.
    name: Option<String>,
}

#[derive(Clone, Copy, Default)]
enum Expects {
    #[default]
    Value,
    /// A value, or the end of a list that has none yet.
    FirstValue,
    Name,
    /// A name, or the end of an object that has no member yet.
    FirstName,
    Colon,
    /// A comma or the end.
    More,
    Nothing,
}

struct Arriving {
    from: usize,
    shape: Shape,
    /// How many lists and objects are open in it.
    open: usize,
    in_text: bool,
    escaped: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Shape {
    Name,
    Text,
    /// A number, `true`, `false` or `null`: over when something else follows.
    Word,
    Nested,
}

/// A message that is being read.
#[derive(Default)]
struct Message {
    members: Map<String, Value>,
    body: Option<Body>,
}

/// The body of a message whose components can be given out one by one.
struct Body {
    kind: &'static str,
    settings: Map<String, Value>,
    /// The settings were given out, so nothing may be added to them.
    given: bool,
    over: bool,
    /// The lists that have begun: `components`, `dataModel`.
    begun: Vec<&'static str>,
    ids: HashSet<String>,
}

impl Arriving {
    fn new(from: usize, shape: Shape) -> Self {
        Self {
            from,
            shape,
            open: usize::from(shape == Shape::Nested),
            in_text: matches!(shape, Shape::Name | Shape::Text),
            escaped: false,
        }
    }

    /// Where the value ends, if this byte ends it.
    fn ends(&mut self, byte: u8, at: usize) -> Option<usize> {
        if self.shape == Shape::Word {
            let follows = matches!(byte, b',' | b'}' | b']' | b' ' | b'\t' | b'\n' | b'\r');
            return follows.then_some(at);
        }
        if self.in_text {
            match byte {
                _ if self.escaped => self.escaped = false,
                b'\\' => self.escaped = true,
                b'"' => self.in_text = false,
                _ => {}
            }
            return (!self.in_text && self.open == 0).then_some(at + 1);
        }
        match byte {
            b'"' => self.in_text = true,
            b'{' | b'[' => self.open += 1,
            b'}' | b']' => self.open = self.open.saturating_sub(1),
            _ => {}
        }
        (self.open == 0).then_some(at + 1)
    }
}

impl Reader {
    /// Whether it stopped giving out. The answer may still be right.
    pub(super) fn is_unsure(&self) -> bool {
        self.unsure
    }

    /// The model begins another call, whose arguments are a text of their own.
    pub(super) fn next_call(&mut self) {
        let unfinished = !self.inside.is_empty() || self.value.is_some();
        *self = Self {
            unsure: self.unsure || unfinished,
            messages: self.messages,
            ..Self::default()
        };
    }

    /// Reads on in the text of the call, all that has arrived of it, and adds what became complete.
    pub(super) fn read(&mut self, text: &[u8], found: &mut Vec<Part>) {
        while let (false, Some(&byte)) = (self.unsure, text.get(self.at)) {
            if let Some(value) = &mut self.value {
                let Some(end) = value.ends(byte, self.at) else {
                    self.at += 1;
                    continue;
                };
                let (from, shape) = (value.from, value.shape);
                self.value = None;
                self.at = end;
                self.complete(shape, text.get(from..end).unwrap_or_default(), found);
                continue;
            }
            let from = self.at;
            let begins = |shape| Some(Arriving::new(from, shape));
            self.at += 1;
            match (self.expects, byte) {
                (_, b' ' | b'\t' | b'\n' | b'\r') => {}
                (Expects::FirstValue, b']')
                | (Expects::FirstName, b'}')
                | (Expects::More, b']' | b'}') => {
                    self.close(byte == b']', found);
                }
                (Expects::Value | Expects::FirstValue, b'{' | b'[') => {
                    let list = byte == b'[';
                    if self.opens(list, found) {
                        self.inside.push(Level { list, name: None });
                        self.expects = if list {
                            Expects::FirstValue
                        } else {
                            Expects::FirstName
                        };
                    } else {
                        self.value = begins(Shape::Nested);
                    }
                }
                (Expects::Value | Expects::FirstValue, b'"') => self.value = begins(Shape::Text),
                (Expects::Value | Expects::FirstValue, _) => self.value = begins(Shape::Word),
                (Expects::Name | Expects::FirstName, b'"') => self.value = begins(Shape::Name),
                (Expects::Colon, b':') => self.expects = Expects::Value,
                (Expects::More, b',') => {
                    self.expects = match self.inside.last() {
                        Some(Level { list: false, .. }) => Expects::Name,
                        _ => Expects::Value,
                    };
                }
                _ => self.unsure = true,
            }
        }
    }

    fn complete(&mut self, shape: Shape, text: &[u8], found: &mut Vec<Part>) {
        if shape == Shape::Name {
            let name = serde_json::from_slice::<String>(text).ok();
            match (name, self.inside.last_mut()) {
                (Some(name), Some(level)) => level.name = Some(name),
                _ => self.unsure = true,
            }
            self.expects = Expects::Colon;
            return;
        }
        match serde_json::from_slice(text) {
            Ok(value) => self.holds(value, found),
            Err(_) => self.unsure = true,
        }
        self.expects = self.after_value();
    }

    fn after_value(&self) -> Expects {
        if self.inside.is_empty() {
            Expects::Nothing
        } else {
            Expects::More
        }
    }

    /// The name of the member whose value is being read.
    fn name(&mut self) -> String {
        let level = self.inside.last_mut();
        level
            .and_then(|level| level.name.take())
            .unwrap_or_default()
    }

    /// Whether a list or an object that begins is followed inside. One that is not is read as one value.
    fn opens(&mut self, list: bool, found: &mut Vec<Part>) -> bool {
        let level = self.inside.last();
        let name = level
            .and_then(|level| level.name.as_deref())
            .unwrap_or_default();
        match (self.inside.len(), &mut self.message) {
            (0, _) => !list,
            (1, _) => {
                let first = list && name == "messages" && !self.listed;
                self.listed |= first;
                first
            }
            (2, _) if !list => {
                self.messages += 1;
                self.message = Some(Message::default());
                true
            }
            (3, Some(message)) => {
                // Only where nothing but the version stands before it: then no other operation can be in the
                // message without this reader seeing it.
                let version = message.members.get("version");
                let alone = message.members.len() == 1 && version == Some(&PROTOCOL_VERSION.into());
                let kind = ["createSurface", "updateComponents"]
                    .into_iter()
                    .find(|kind| *kind == name);
                let Some(kind) = kind.filter(|_| !list && alone && message.body.is_none()) else {
                    return false;
                };
                message.body = Some(Body {
                    kind,
                    settings: Map::new(),
                    given: false,
                    over: false,
                    begun: Vec::new(),
                    ids: HashSet::new(),
                });
                true
            }
            (
                4,
                Some(Message {
                    body: Some(body), ..
                }),
            ) => {
                let part = match (name, list, body.kind) {
                    ("components", true, _) => "components",
                    ("dataModel", false, "createSurface") => "dataModel",
                    _ => return false,
                };
                let named = body.settings.get("surfaceId").is_some_and(Value::is_string);
                if !named || body.over || body.begun.contains(&part) {
                    return false;
                }
                body.begun.push(part);
                if !body.given && body.kind == "createSurface" {
                    let settings = Found::Surface(body.settings.clone());
                    found.push((self.messages.saturating_sub(1), settings));
                }
                body.given = true;
                true
            }
            _ => false,
        }
    }

    /// Takes a value that was read as one.
    fn holds(&mut self, value: Value, found: &mut Vec<Part>) {
        let depth = self.inside.len();
        let name = self.name();
        let in_list = self.inside.last().is_some_and(|level| level.list);
        let at = self.messages.saturating_sub(1);
        match (depth, &mut self.message) {
            (2, _) => {
                self.messages += 1;
                found.push((self.messages.saturating_sub(1), Found::Message(value)));
            }
            (3, Some(message)) if message.body.is_none() => {
                message.members.insert(name, value);
            }
            (
                4,
                Some(Message {
                    body: Some(body), ..
                }),
            ) if !body.given => {
                body.settings.insert(name, value);
            }
            (
                5,
                Some(Message {
                    body: Some(body), ..
                }),
            ) => {
                let surface_id = body.settings.get("surfaceId").cloned().unwrap_or_default();
                if in_list {
                    // A page takes no id twice in one message, and here each component would be one.
                    let id = value.get("id").and_then(Value::as_str);
                    if id.is_some_and(|id| !body.ids.insert(id.to_owned())) {
                        self.unsure = true;
                        return;
                    }
                    let component = Found::Component {
                        surface_id,
                        component: value,
                    };
                    found.push((at, component));
                } else if name.is_empty() {
                    // No path leads to a member without a name.
                    self.unsure = true;
                } else {
                    let member = Found::Member {
                        surface_id,
                        name,
                        value,
                    };
                    found.push((at, member));
                }
            }
            // A setting after the settings were given out, a second operation, or something beside `messages`.
            _ => self.unsure = true,
        }
    }

    fn close(&mut self, list: bool, found: &mut Vec<Part>) {
        let depth = self.inside.len();
        if self.inside.pop().is_none_or(|level| level.list != list) {
            self.unsure = true;
            return;
        }
        self.expects = self.after_value();
        match (depth, &mut self.message) {
            (4, Some(message)) => {
                let split = message.body.as_ref().is_some_and(|body| body.given);
                match message.body.take_if(|_| !split) {
                    // Nothing of it was given out, so it goes out with its message.
                    Some(body) => drop(
                        message
                            .members
                            .insert(body.kind.to_owned(), body.settings.into()),
                    ),
                    None => message.body.iter_mut().for_each(|body| body.over = true),
                }
            }
            (3, message) => {
                let message = message.take().filter(|message| message.body.is_none());
                let whole = message.map(|message| Found::Message(message.members.into()));
                found.extend(whole.map(|whole| (self.messages.saturating_sub(1), whole)));
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// What the reader gives for a text that comes in pieces of this size, as short notes.
    fn read(text: &str, size: usize) -> (Vec<String>, bool) {
        let (mut reader, mut found) = (Reader::default(), Vec::new());
        let mut arrived = Vec::new();
        for piece in text.as_bytes().chunks(size) {
            arrived.extend_from_slice(piece);
            reader.read(&arrived, &mut found);
        }
        let notes = found.into_iter().map(|(message, part)| match part {
            Found::Surface(settings) => format!("{message} surface {}", json!(settings)),
            Found::Component { component, .. } => format!("{message} component {component}"),
            Found::Member { name, value, .. } => format!("{message} member {name}={value}"),
            Found::Message(value) => format!("{message} message {value}"),
        });
        (notes.collect(), reader.is_unsure())
    }

    const SCREEN: &str = r#" {"messages" : [ {"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"c",
        "dataModel":{"a":{"b":[1,2,{"c":"}]"}]},"n":-1.5e3,"t":"é\"\\\u00e9"},
        "components":[{"id":"root","component":"Column","children":["a"]},{"id":"a","component":"Text","text":"x"}]}},
        {"version":"1.0","updateDataModel":{"surfaceId":"main","path":"/n","value":null}}, 7 ] } "#;

    #[test]
    fn what_is_complete_is_the_same_however_the_text_is_cut() {
        let (whole, unsure) = read(SCREEN, SCREEN.len());
        assert!(!unsure);
        assert_eq!(
            whole,
            [
                r#"0 surface {"catalogId":"c","surfaceId":"main"}"#,
                r#"0 member a={"b":[1,2,{"c":"}]"}]}"#,
                "0 member n=-1500.0",
                r#"0 member t="é\"\\é""#,
                r#"0 component {"children":["a"],"component":"Column","id":"root"}"#,
                r#"0 component {"component":"Text","id":"a","text":"x"}"#,
                r#"1 message {"updateDataModel":{"path":"/n","surfaceId":"main","value":null},"version":"1.0"}"#,
                "2 message 7",
            ]
        );
        for size in 1..SCREEN.len() {
            assert_eq!(
                read(SCREEN, size),
                (whole.clone(), false),
                "pieces of {size}"
            );
        }
    }

    #[test]
    fn a_message_that_is_not_written_in_the_usual_order_goes_out_whole_or_not_at_all() {
        let whole = |text: &str| read(&format!(r#"{{"messages":[{text}]}}"#), 3);
        // The version comes late, so another operation could too.
        let (found, unsure) =
            whole(r#"{"createSurface":{"surfaceId":"m","components":[]},"version":"1.0"}"#);
        assert_eq!(found.len(), 1);
        assert!(found[0].starts_with("0 message") && !unsure);
        // The components come before the surface is named.
        let (found, _) = whole(
            r#"{"version":"1.0","updateComponents":{"components":[{"id":"a"}],"surfaceId":"m"}}"#,
        );
        assert!(found[0].starts_with("0 message"), "{found:?}");
        // A setting after the settings were given out, an id twice, and a member without a name.
        let late = whole(
            r#"{"version":"1.0","createSurface":{"surfaceId":"m","components":[],"catalogId":"c"}}"#,
        );
        assert_eq!(
            late,
            (vec![r#"0 surface {"surfaceId":"m"}"#.to_owned()], true)
        );
        let twice = r#"{"version":"1.0","updateComponents":{"surfaceId":"m","components":[{"id":"a"},{"id":"a"}]}}"#;
        assert_eq!(
            whole(twice),
            (vec![r#"0 component {"id":"a"}"#.to_owned()], true)
        );
        let nameless = r#"{"version":"1.0","createSurface":{"surfaceId":"m","dataModel":{"":1}}}"#;
        assert_eq!(whole(nameless).0.len(), 1);
        assert!(whole(nameless).1);
        // A second operation in one message, and something beside the messages.
        let second = r#"{"version":"1.0","updateComponents":{"surfaceId":"m","components":[]},"deleteSurface":{}}"#;
        assert!(whole(second).1);
        assert!(read(r#"{"messages":[],"more":1}"#, 2).1);
    }

    #[test]
    fn text_that_is_no_json_ends_the_reading_without_a_panic() {
        for text in [
            "]",
            "{]",
            r#"{"messages":[}"#,
            r#"{"messages":[1,,2]}"#,
            "{\"a\" 1}",
            "nul",
            r#"{"messages":[{"version":"1.0",}]}"#,
            "\u{1F600}",
            r#"{"messages":[tru]}"#,
        ] {
            for size in 1..=text.len() {
                let _ = read(text, size);
            }
        }
        // The screen with a byte changed or left out, at four thousand places chosen by a fixed rule.
        let mut state = 0x516_u64;
        for _ in 0..4_000 {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            let (at, with) = ((state >> 33) as usize % SCREEN.len(), (state >> 20) as u8);
            let mut text = SCREEN.as_bytes().to_vec();
            if with % 3 == 0 {
                text.remove(at);
            } else {
                text[at] = b"{}[]\",:\\ 0x"[usize::from(with) % 11];
            }
            let (mut reader, mut found) = (Reader::default(), Vec::new());
            for end in (0..=text.len()).step_by(1 + at % 7) {
                reader.read(&text[..end], &mut found);
            }
        }
        // As deep as the bytes allow: the depth below a value is a number, and the parser refuses it.
        let deep = format!(r#"{{"messages":[{}"#, "[".repeat(100_000));
        assert_eq!(read(&deep, 4_096), (Vec::new(), false));
        let closed = format!(
            r#"{{"messages":[{}{}]}}"#,
            "[".repeat(1_000),
            "]".repeat(1_000)
        );
        assert_eq!(read(&closed, 4_096), (Vec::new(), true));
    }
}
