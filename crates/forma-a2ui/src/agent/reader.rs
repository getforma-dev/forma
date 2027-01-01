//! Reads the arguments of a call while they arrive, and gives out what is complete.
//!
//! The text is `{"components": [...], "dataModel": {...}}` for a surface that is not there yet, and
//! `{"components": [...], "updateDataModel": [...]}` for one that is up. Three things are complete before
//! the answer is: a component, a member of the data of a new surface, and a change to the data of one
//! that is up.
//!
//! Each byte is looked at once and each complete value is parsed once, so text that comes one byte at a
//! time costs what it costs in one piece. Below the two levels that are followed, depth is a number.
//! Nothing here judges an answer: what is found goes to the checks of the loop, and the whole answer goes
//! to them again when it is over. So this reader may give up at any point, and never has to be right about
//! text that is wrong.

use std::collections::HashSet;

use serde_json::Value;

use super::answer::{COMPONENTS, DATA_MODEL, UPDATES};

/// What is complete.
pub(super) enum Found {
    /// The next component.
    Component(Value),
    /// The next member of the data of a new surface.
    Member { name: String, value: Value },
    /// The next change to the data of a surface that is up: `{"path", "value"}`.
    Update(Value),
}

pub(super) struct Reader {
    /// Whether the surface is not there yet. Its data is then written whole, and else as changes.
    new: bool,
    /// How far the text is read.
    at: usize,
    /// The lists and objects it is inside: the arguments, and the components or the data in them.
    inside: Vec<Level>,
    expects: Expects,
    /// A value that is read as one, still arriving.
    value: Option<Arriving>,
    /// Something is not as a model usually writes it. Nothing more is given out.
    unsure: bool,
    /// The members of the arguments that have begun.
    begun: Vec<&'static str>,
    ids: HashSet<String>,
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
    pub(super) fn new(new: bool) -> Self {
        Self {
            new,
            at: 0,
            inside: Vec::new(),
            expects: Expects::Value,
            value: None,
            unsure: false,
            begun: Vec::new(),
            ids: HashSet::new(),
        }
    }

    /// Whether it stopped giving out. The answer may still be right.
    pub(super) fn is_unsure(&self) -> bool {
        self.unsure
    }

    /// Reads on in the text of the call, all that has arrived of it, and adds what became complete.
    pub(super) fn read(&mut self, text: &[u8], found: &mut Vec<Found>) {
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
                | (Expects::More, b']' | b'}') => self.close(byte == b']'),
                (Expects::Value | Expects::FirstValue, b'{' | b'[') => {
                    let list = byte == b'[';
                    if self.opens(list) {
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

    fn complete(&mut self, shape: Shape, text: &[u8], found: &mut Vec<Found>) {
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

    /// The member of the arguments that is being read, if it is one that is given out in parts.
    fn part(&self) -> Option<&'static str> {
        let (name, list) = match self.inside.as_slice() {
            [arguments] => (arguments.name.as_deref()?, None),
            [arguments, part] => (arguments.name.as_deref()?, Some(part.list)),
            _ => return None,
        };
        let data = if self.new { DATA_MODEL } else { UPDATES };
        // The components and the changes are lists, and the data of a new surface is an object.
        let parts = [(COMPONENTS, true), (data, data == UPDATES)];
        let mut parts = parts.into_iter();
        let part = parts.find(|(part, _)| *part == name)?;
        list.is_none_or(|list| list == part.1).then_some(part.0)
    }

    /// Whether a list or an object that begins is followed inside. One that is not is read as one value.
    fn opens(&mut self, list: bool) -> bool {
        match self.inside.len() {
            0 => !list,
            1 => {
                self.inside.push(Level { list, name: None });
                let part = self.part().filter(|part| !self.begun.contains(part));
                self.inside.pop();
                self.begun.extend(part);
                part.is_some()
            }
            _ => false,
        }
    }

    /// Takes a value that was read as one.
    fn holds(&mut self, value: Value, found: &mut Vec<Found>) {
        let part = self.part().filter(|_| self.inside.len() == 2);
        let name = self.inside.last_mut().and_then(|level| level.name.take());
        match (part, name) {
            (Some(COMPONENTS), _) => {
                // A page takes no id twice in one message, and here each component would be one.
                let id = value.get("id").and_then(Value::as_str);
                if id.is_some_and(|id| !self.ids.insert(id.to_owned())) {
                    self.unsure = true;
                } else {
                    found.push(Found::Component(value));
                }
            }
            (Some(UPDATES), _) => found.push(Found::Update(value)),
            // No path leads to a member without a name.
            (Some(DATA_MODEL), Some(name)) if !name.is_empty() => {
                found.push(Found::Member { name, value });
            }
            // Something beside the components and the data, a member twice, or one of another form.
            _ => self.unsure = true,
        }
    }

    fn close(&mut self, list: bool) {
        if self.inside.pop().is_none_or(|level| level.list != list) {
            self.unsure = true;
            return;
        }
        self.expects = self.after_value();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the reader gives for a text that comes in pieces of this size, as short notes.
    fn read(new: bool, text: &str, size: usize) -> (Vec<String>, bool) {
        let (mut reader, mut found) = (Reader::new(new), Vec::new());
        let mut arrived = Vec::new();
        for piece in text.as_bytes().chunks(size) {
            arrived.extend_from_slice(piece);
            reader.read(&arrived, &mut found);
        }
        let notes = found.into_iter().map(|part| match part {
            Found::Component(component) => format!("component {component}"),
            Found::Member { name, value } => format!("member {name}={value}"),
            Found::Update(update) => format!("update {update}"),
        });
        (notes.collect(), reader.is_unsure())
    }

    const SCREEN: &str = r#" { "dataModel":{"a":{"b":[1,2,{"c":"}]"}]},"n":-1.5e3,"t":"é\"\\\u00e9"},
        "components" : [{"id":"root","component":"Column","children":["a"]}, {"id":"a","component":"Text","text":"x"}] } "#;
    const CHANGE: &str = r#"{"components":[{"id":"a","component":"Text","text":"]}"}],
        "updateDataModel":[{"path":"/n","value":null},{"path":"/a/b","value":[{"c":"}"}]}, 7]}"#;

    #[test]
    fn what_is_complete_is_the_same_however_the_text_is_cut() {
        let (whole, unsure) = read(true, SCREEN, SCREEN.len());
        assert!(!unsure);
        assert_eq!(
            whole,
            [
                r#"member a={"b":[1,2,{"c":"}]"}]}"#,
                "member n=-1500.0",
                r#"member t="é\"\\é""#,
                r#"component {"children":["a"],"component":"Column","id":"root"}"#,
                r#"component {"component":"Text","id":"a","text":"x"}"#,
            ]
        );
        for size in 1..SCREEN.len() {
            assert_eq!(
                read(true, SCREEN, size),
                (whole.clone(), false),
                "pieces of {size}"
            );
        }
        let (whole, unsure) = read(false, CHANGE, CHANGE.len());
        assert!(!unsure);
        assert_eq!(
            whole,
            [
                r#"component {"component":"Text","id":"a","text":"]}"}"#,
                r#"update {"path":"/n","value":null}"#,
                r#"update {"path":"/a/b","value":[{"c":"}"}]}"#,
                "update 7",
            ]
        );
        for size in 1..CHANGE.len() {
            assert_eq!(
                read(false, CHANGE, size),
                (whole.clone(), false),
                "pieces of {size}"
            );
        }
    }

    #[test]
    fn what_is_not_written_as_usual_is_not_given_out() {
        let given = |new: bool, text: &str| read(new, text, 3);
        // The data of the other form: whole for a surface that is up, as changes for one that is not.
        assert_eq!(given(false, r#"{"dataModel":{"a":1}}"#), (vec![], true));
        assert_eq!(
            given(true, r#"{"updateDataModel":[{"path":"/a","value":1}]}"#),
            (vec![], true)
        );
        // A member of another type than its form has, something beside them, and a member twice.
        assert_eq!(given(true, r#"{"components":{"id":"a"}}"#), (vec![], true));
        assert_eq!(given(true, r#"{"dataModel":[1]}"#), (vec![], true));
        assert_eq!(
            given(true, r#"{"surfaceId":"other","components":[{"id":"a"}]}"#),
            (vec![], true)
        );
        let twice = r#"{"components":[{"id":"a"}],"components":[{"id":"b"}]}"#;
        assert_eq!(
            given(true, twice),
            (vec![r#"component {"id":"a"}"#.to_owned()], true)
        );
        // An id twice, and a member of the data without a name.
        let twice = r#"{"components":[{"id":"a"},{"id":"a"}]}"#;
        assert_eq!(
            given(true, twice),
            (vec![r#"component {"id":"a"}"#.to_owned()], true)
        );
        assert_eq!(given(true, r#"{"dataModel":{"":1,"a":2}}"#), (vec![], true));
        // The arguments as a list, and text after their end.
        assert_eq!(given(true, r#"[{"id":"a"}]"#), (vec![], true));
        assert!(given(true, r#"{"components":[]} {"#).1);
        // An answer as it was written before the tool was flat.
        let before = r#"{"messages":[{"version":"1.0","createSurface":{"surfaceId":"m","components":[{"id":"a"}]}}]}"#;
        assert_eq!(given(true, before), (vec![], true));
    }

    #[test]
    fn text_that_is_no_json_ends_the_reading_without_a_panic() {
        for text in [
            "]",
            "{]",
            r#"{"components":[}"#,
            r#"{"components":[1,,2]}"#,
            "{\"a\" 1}",
            "nul",
            r#"{"components":[{"id":"a"},]}"#,
            "\u{1F600}",
            r#"{"components":[tru]}"#,
        ] {
            for size in 1..=text.len() {
                let _ = read(true, text, size);
                let _ = read(false, text, size);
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
            let (mut reader, mut found) = (Reader::new(with % 2 == 0), Vec::new());
            for end in (0..=text.len()).step_by(1 + at % 7) {
                reader.read(&text[..end], &mut found);
            }
        }
        // As deep as the bytes allow: the depth below a value is a number, and the parser refuses it.
        let deep = format!(r#"{{"components":[{}"#, "[".repeat(100_000));
        assert_eq!(read(true, &deep, 4_096), (Vec::new(), false));
        let closed = format!(
            r#"{{"components":[{}{}]}}"#,
            "[".repeat(1_000),
            "]".repeat(1_000)
        );
        assert_eq!(read(true, &closed, 4_096), (Vec::new(), true));
    }
}
