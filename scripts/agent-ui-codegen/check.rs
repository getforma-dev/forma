//! Checks a JSON value against a table of nodes and reports what it finds.
//!
//! It reports and never decides: whether an unknown property is removed, warned
//! about or refused is the caller's rule. It is safe on a hostile value: it
//! never panics and it stops at [`MAX_DEPTH`].

use serde_json::Value;

/// How deep into a value the checker reads.
pub const MAX_DEPTH: usize = 64;

/// The JSON Schema type names a node can ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JsonType {
    /// `true` or `false`.
    Boolean,
    /// A string.
    String,
    /// A number with no fraction.
    Integer,
    /// Any number.
    Number,
    /// An array.
    Array,
    /// An object.
    Object,
}

impl JsonType {
    fn name(self) -> &'static str {
        match self {
            Self::Boolean => "boolean",
            Self::String => "string",
            Self::Integer => "integer",
            Self::Number => "number",
            Self::Array => "array",
            Self::Object => "object",
        }
    }

    fn admits(self, value: &Value) -> bool {
        match (self, value) {
            (Self::Boolean, Value::Bool(_))
            | (Self::String, Value::String(_))
            | (Self::Number, Value::Number(_))
            | (Self::Array, Value::Array(_))
            | (Self::Object, Value::Object(_)) => true,
            (Self::Integer, Value::Number(number)) => {
                number.is_i64()
                    || number.is_u64()
                    || number.as_f64().is_some_and(|float| float.fract() == 0.0)
            }
            _ => false,
        }
    }
}

/// A string pattern from the schema, matched by code written for it so that
/// the crate needs no regular expression engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Pattern {
    /// `^(/([^/~]|~[01])*)*$`: an RFC 6901 JSON Pointer.
    JsonPointer,
}

impl Pattern {
    fn name(self) -> &'static str {
        match self {
            Self::JsonPointer => "a JSON Pointer",
        }
    }

    fn matches(self, text: &str) -> bool {
        match self {
            Self::JsonPointer => {
                let mut characters = text.chars();
                let mut well_escaped = true;
                while let Some(character) = characters.next() {
                    if character == '~' {
                        well_escaped &= matches!(characters.next(), Some('0' | '1'));
                    }
                }
                well_escaped && (text.is_empty() || text.starts_with('/'))
            }
        }
    }
}

/// What a described property must be.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Property {
    /// A value that satisfies the node at this place in the table.
    At(usize),
    /// Exactly this string.
    Is(&'static str),
}

/// One node of a table. A value must satisfy every field that is set.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Node {
    /// The JSON type.
    pub kind: Option<JsonType>,
    /// Any value but null.
    pub non_null: bool,
    /// The allowed strings. Empty allows every value.
    pub values: &'static [&'static str],
    /// The lowest number.
    pub minimum: Option<f64>,
    /// The highest number.
    pub maximum: Option<f64>,
    /// The pattern a string matches.
    pub pattern: Option<Pattern>,
    /// The node of every array item.
    pub items: Option<usize>,
    /// The fewest array items.
    pub min_items: usize,
    /// The described properties of an object, the required ones first.
    pub properties: &'static [(&'static str, Property)],
    /// How many of the first properties are required.
    pub required: usize,
    /// A property that `properties` does not describe is unknown.
    pub closed: bool,
    /// The string property that chooses a member of `members`.
    pub tag: Option<&'static str>,
    /// The node for each value of `tag`.
    pub members: &'static [(&'static str, usize)],
    /// A union chosen by JSON type: the nodes, each with a different `kind`.
    pub by_type: &'static [usize],
}

impl Node {
    /// The node every value satisfies. A table row sets the fields it needs over this one.
    pub const ANY: Self = Self {
        kind: None,
        non_null: false,
        values: &[],
        minimum: None,
        maximum: None,
        pattern: None,
        items: None,
        min_items: 0,
        properties: &[],
        required: 0,
        closed: false,
        tag: None,
        members: &[],
        by_type: &[],
    };
}

/// What kind of difference an [`Issue`] is, and so what its path points at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Kind {
    /// A property the object does not describe.
    Unknown,
    /// A required property that is absent.
    Missing,
    /// A value of the wrong JSON type.
    Type,
    /// A value that is not one of the allowed.
    Value,
    /// The property that chooses a union member, holding a value no member has.
    Variant,
    /// A number below the lowest allowed.
    Minimum,
    /// A number above the highest allowed.
    Maximum,
    /// An array that is too short.
    MinItems,
    /// A string that does not match its pattern.
    Pattern,
    /// A value nested deeper than [`MAX_DEPTH`], which is not read.
    Depth,
}

/// One finding: where, what, and what was expected there.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    /// A JSON Pointer into the checked value.
    pub path: String,
    /// What kind of difference it is.
    pub kind: Kind,
    /// What the table expected, in words. Empty when the kind says it all.
    pub expected: String,
}

/// Every way `value` differs from the node at `at`. An empty list means it conforms.
#[must_use]
pub fn check(schema: &[Node], at: usize, value: &Value) -> Vec<Issue> {
    let mut run = Run {
        schema,
        path: Vec::new(),
        issues: Vec::new(),
    };
    run.visit(at, value);
    run.issues
}

enum Segment<'a> {
    Name(&'a str),
    Index(usize),
}

struct Run<'a> {
    schema: &'a [Node],
    path: Vec<Segment<'a>>,
    issues: Vec<Issue>,
}

impl<'a> Run<'a> {
    fn report(&mut self, kind: Kind, expected: impl Into<String>, name: Option<&str>) {
        let mut path = String::new();
        let names = self.path.iter().map(|segment| match segment {
            Segment::Name(name) => (*name).to_owned(),
            Segment::Index(index) => index.to_string(),
        });
        for segment in names.chain(name.map(str::to_owned)) {
            path.push('/');
            path.push_str(&segment.replace('~', "~0").replace('/', "~1"));
        }
        self.issues.push(Issue {
            path,
            kind,
            expected: expected.into(),
        });
    }

    fn inside(&mut self, segment: Segment<'a>, at: usize, value: &'a Value) {
        self.path.push(segment);
        if self.path.len() > MAX_DEPTH {
            self.report(Kind::Depth, MAX_DEPTH.to_string(), None);
        } else {
            self.visit(at, value);
        }
        self.path.pop();
    }

    fn visit(&mut self, at: usize, value: &'a Value) {
        let schema = self.schema;
        let Some(node) = schema.get(at) else { return };

        if !node.by_type.is_empty() {
            let kinds = || {
                node.by_type
                    .iter()
                    .filter_map(|member| schema.get(*member)?.kind)
            };
            let member = node.by_type.iter().find(|member| {
                schema
                    .get(**member)
                    .and_then(|node| node.kind)
                    .is_some_and(|kind| kind.admits(value))
            });
            return match member {
                Some(member) => self.visit(*member, value),
                None => self.report(
                    Kind::Type,
                    kinds().map(JsonType::name).collect::<Vec<_>>().join(" or "),
                    None,
                ),
            };
        }

        if node.tag.is_some() || !node.properties.is_empty() || node.closed {
            let Value::Object(object) = value else {
                return self.report(Kind::Type, "object", None);
            };
            if let Some(tag) = node.tag {
                return match object.get(tag) {
                    None => self.report(Kind::Missing, "", Some(tag)),
                    Some(Value::String(chosen)) => {
                        match node.members.iter().find(|(name, _)| name == chosen) {
                            Some((_, member)) => self.visit(*member, value),
                            None => self.report(
                                Kind::Variant,
                                list(node.members.iter().map(|(name, _)| *name)),
                                Some(tag),
                            ),
                        }
                    }
                    Some(_) => self.report(Kind::Type, "string", Some(tag)),
                };
            }
            for (name, _) in node.properties.iter().take(node.required) {
                if !object.contains_key(*name) {
                    self.report(Kind::Missing, "", Some(name));
                }
            }
            for (name, child) in object {
                match node
                    .properties
                    .iter()
                    .find(|(described, _)| described == name)
                {
                    Some((_, Property::At(child_at))) => {
                        self.inside(Segment::Name(name), *child_at, child)
                    }
                    Some((_, Property::Is(constant))) => {
                        if child.as_str() != Some(constant) {
                            self.report(Kind::Value, list([*constant]), Some(name));
                        }
                    }
                    None if node.closed => self.report(Kind::Unknown, "", Some(name)),
                    None => {}
                }
            }
            return;
        }

        if let Some(kind) = node.kind {
            if !kind.admits(value) {
                return self.report(Kind::Type, kind.name(), None);
            }
        }
        if node.non_null && value.is_null() {
            return self.report(Kind::Type, "not null", None);
        }
        if !node.values.is_empty()
            && !value
                .as_str()
                .is_some_and(|text| node.values.contains(&text))
        {
            return self.report(Kind::Value, list(node.values.iter().copied()), None);
        }
        match value {
            Value::Number(number) => {
                let number = number.as_f64().unwrap_or(f64::NAN);
                if let Some(minimum) = node.minimum.filter(|minimum| number < *minimum) {
                    self.report(Kind::Minimum, minimum.to_string(), None);
                }
                if let Some(maximum) = node.maximum.filter(|maximum| number > *maximum) {
                    self.report(Kind::Maximum, maximum.to_string(), None);
                }
            }
            Value::String(text) => {
                if let Some(pattern) = node.pattern.filter(|pattern| !pattern.matches(text)) {
                    self.report(Kind::Pattern, pattern.name(), None);
                }
            }
            Value::Array(items) => {
                if items.len() < node.min_items {
                    self.report(Kind::MinItems, node.min_items.to_string(), None);
                }
                if let Some(item_at) = node.items {
                    for (index, item) in items.iter().enumerate() {
                        self.inside(Segment::Index(index), item_at, item);
                    }
                }
            }
            _ => {}
        }
    }
}

fn list<'a>(values: impl IntoIterator<Item = &'a str>) -> String {
    values
        .into_iter()
        .map(|value| format!("{value:?}"))
        .collect::<Vec<_>>()
        .join(", ")
}
