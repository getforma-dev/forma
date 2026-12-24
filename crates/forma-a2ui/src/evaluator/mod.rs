//! The part of JSON Schema 2020-12 that catalogs use: compiled once, then run against components
//! and calls.
//!
//! A keyword it does not know stops the load, so no rule of a catalog is passed over in silence.
//! A reference to one of the standard's common types runs the generated check table, so those types
//! have one definition, and the issues of the browser.

mod compile;
mod format;

pub(crate) use compile::{Compiler, Place};

use std::collections::{BTreeMap, BTreeSet};

use regex_lite::Regex;
use serde_json::{Map, Value};

use crate::generated::check::{self as table, JsonType, Kind};
use crate::generated::schema::{CHILD, CHILD_LIST, SCHEMA};
use crate::pointer;
use format::Format;

/// How many problems one check collects. More would not help the reader of a report, and a hostile
/// value could hold a million.
pub(crate) const MAX_PROBLEMS: usize = 100;

/// How many schemas may be open inside each other during a check. The real catalogs reach 5.
const MAX_OPEN: usize = 200;

/// What is said of a property nothing describes.
const NOT_DESCRIBED: &str = "is not a property of it";

/// A set of JSON types.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Kinds(u8);

impl Kinds {
    const NAMES: [(&'static str, u8); 7] = [
        ("null", 1),
        ("boolean", 2),
        ("string", 4),
        ("number", 8 | 16),
        ("integer", 16),
        ("array", 32),
        ("object", 64),
    ];
    const NONE: Self = Self(0);
    pub(crate) const ANY: Self = Self(127);
    const OBJECT: Self = Self(64);

    fn named(name: &str) -> Option<Self> {
        let found = Self::NAMES.iter().find(|(known, _)| *known == name);
        found.map(|(_, bits)| Self(*bits))
    }

    /// The type of a value. A whole number is an integer, however it is written.
    fn of(value: &Value) -> Self {
        Self(match value {
            Value::Null => 1,
            Value::Bool(_) => 2,
            Value::String(_) => 4,
            Value::Number(number) => {
                let whole = number.is_i64()
                    || number.is_u64()
                    || number.as_f64().is_some_and(|float| float.fract() == 0.0);
                if whole {
                    16
                } else {
                    8
                }
            }
            Value::Array(_) => 32,
            Value::Object(_) => 64,
        })
    }

    fn admit(self, value: &Value) -> bool {
        self.0 & Self::of(value).0 != 0
    }

    fn and(self, other: Self) -> Self {
        Self(self.0 & other.0)
    }

    fn or(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    fn words(self) -> String {
        let named = Self::NAMES.iter().filter(|(name, bits)| {
            self.0 & bits == *bits && !(*name == "integer" && self.0 & 8 != 0)
        });
        let names: Vec<&str> = named.map(|(name, _)| *name).collect();
        names.join(" or ")
    }
}

/// What a `$ref` leads to.
#[derive(Debug, Clone, Copy)]
enum Target {
    /// A schema of this document.
    Local(usize),
    /// A common type: its place in the generated table.
    Standard(usize),
}

/// The rule for the properties a schema does not describe.
#[derive(Debug, Clone, Copy, Default)]
enum Others {
    #[default]
    Open,
    Closed,
    Each(usize),
}

#[derive(Debug, Clone, Copy)]
struct Condition {
    test: usize,
    then: Option<usize>,
    otherwise: Option<usize>,
}

/// One schema. A value must satisfy every field that is set. A number is the place of another schema.
#[derive(Debug, Clone)]
struct Node {
    never: bool,
    kinds: Kinds,
    /// The types a value can have and still pass, counting what the schema refers to and combines.
    admits: Kinds,
    allowed: Option<Vec<Value>>,
    minimum: Option<f64>,
    maximum: Option<f64>,
    above: Option<f64>,
    below: Option<f64>,
    min_length: usize,
    max_length: Option<usize>,
    pattern: Option<Regex>,
    format: Option<Format>,
    items: Option<usize>,
    min_items: usize,
    max_items: Option<usize>,
    properties: BTreeMap<String, usize>,
    required: Vec<String>,
    additional: Others,
    unevaluated: Others,
    reference: Option<Target>,
    all_of: Vec<usize>,
    any_of: Option<Vec<usize>>,
    one_of: Option<Vec<usize>>,
    not: Option<usize>,
    condition: Option<Condition>,
}

impl Default for Node {
    fn default() -> Self {
        Self {
            never: false,
            kinds: Kinds::ANY,
            admits: Kinds::ANY,
            allowed: None,
            minimum: None,
            maximum: None,
            above: None,
            below: None,
            min_length: 0,
            max_length: None,
            pattern: None,
            format: None,
            items: None,
            min_items: 0,
            max_items: None,
            properties: BTreeMap::new(),
            required: Vec::new(),
            additional: Others::Open,
            unevaluated: Others::Open,
            reference: None,
            all_of: Vec::new(),
            any_of: None,
            one_of: None,
            not: None,
            condition: None,
        }
    }
}

/// The compiled schemas of one document.
#[derive(Debug, Clone, Default)]
pub(crate) struct Schemas {
    nodes: Vec<Node>,
}

#[derive(Debug, Clone, Copy)]
enum Segment<'a> {
    Name(&'a str),
    Index(usize),
}

/// One finding: where, and what the value there must be.
#[derive(Debug, Clone)]
struct Issue<'a> {
    at: Vec<Segment<'a>>,
    /// The rest of the path, inside a value the generated table checked.
    inside: String,
    says: String,
    /// The name of the property is wrong, not its value.
    names: bool,
}

/// The findings about one value. Past the cap they are only counted.
#[derive(Debug, Clone, Default)]
struct Issues<'a> {
    kept: Vec<Issue<'a>>,
    found: bool,
}

/// The child of another component, as a component names it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Reference {
    /// The JSON Pointer to the id, from the component that holds it: `/children/0`.
    pub path: String,
    /// The id it names.
    pub component_id: String,
    /// For a list template, the path of the list in the data.
    pub template: Option<String>,
}

/// The properties of an object that some schema has described.
enum Described<'a> {
    Every,
    Names(Vec<&'a str>),
}

impl<'a> Described<'a> {
    fn none() -> Self {
        Self::Names(Vec::new())
    }

    fn join(&mut self, other: Self) {
        match (&mut *self, other) {
            (Self::Names(names), Self::Names(more)) => names.extend(more),
            _ => *self = Self::Every,
        }
    }

    /// The properties of `object` that no schema and no envelope describes.
    fn missing_from(
        &self,
        object: &'a Map<String, Value>,
        envelope: &[&str],
    ) -> Vec<(&'a str, &'a Value)> {
        let Self::Names(names) = self else {
            return Vec::new();
        };
        let names: BTreeSet<&str> = names.iter().chain(envelope).copied().collect();
        let entries = object.iter().map(|(name, child)| (name.as_str(), child));
        entries.filter(|(name, _)| !names.contains(name)).collect()
    }
}

/// One issue of a run, written out.
#[derive(Debug)]
pub(crate) struct Finding {
    /// The JSON Pointer from the checked value.
    pub(crate) path: String,
    /// What is wrong there.
    pub(crate) says: String,
    /// The name of the property is wrong, not its value.
    pub(crate) names: bool,
}

/// What one run found.
#[derive(Debug, Default)]
pub(crate) struct Outcome {
    pub(crate) issues: Vec<Finding>,
    pub(crate) references: Vec<Reference>,
}

/// The work left for a check. A schema can ask for far more of it than the value is long.
#[derive(Debug)]
pub(crate) struct Steps(pub(crate) usize);

impl Steps {
    fn spend(&mut self, steps: usize) -> bool {
        self.0 = self.0.saturating_sub(steps);
        self.0 > 0
    }

    pub(crate) fn exhausted(&self) -> bool {
        self.0 == 0
    }
}

impl Schemas {
    /// Holds a component or a call to the schema at `at`. A property that neither the schema nor
    /// `envelope` describes is an issue.
    ///
    /// The envelope is what the standard, not the catalog, puts on the object. When `steps` is
    /// exhausted afterwards the outcome is worth nothing.
    pub(crate) fn run(
        &self,
        at: usize,
        value: &Value,
        envelope: &[&str],
        steps: &mut Steps,
    ) -> Outcome {
        let mut run = Run {
            nodes: &self.nodes,
            envelope,
            steps,
            path: Vec::new(),
            open: 0,
            references: Vec::new(),
        };
        let mut issues = Issues::default();
        let described = run.visit(at, value, &mut issues);
        if let Value::Object(object) = value {
            for (name, _) in described.missing_from(object, envelope) {
                run.report(&mut issues, Some(name), NOT_DESCRIBED);
            }
        }
        let written = issues.kept.into_iter().map(|issue| Finding {
            path: written(&issue.at) + &issue.inside,
            says: issue.says,
            names: issue.names,
        });
        Outcome {
            issues: written.collect(),
            references: run.references,
        }
    }
}

struct Run<'a, 's> {
    nodes: &'a [Node],
    envelope: &'a [&'a str],
    steps: &'s mut Steps,
    path: Vec<Segment<'a>>,
    open: usize,
    references: Vec<Reference>,
}

impl<'a> Run<'a, '_> {
    fn report(&self, issues: &mut Issues<'a>, name: Option<&'a str>, says: impl Into<String>) {
        issues.found = true;
        if issues.kept.len() < MAX_PROBLEMS {
            let mut at = self.path.clone();
            at.extend(name.map(Segment::Name));
            let says = says.into();
            issues.kept.push(Issue {
                at,
                inside: String::new(),
                names: says == NOT_DESCRIBED,
                says,
            });
        }
    }

    fn inside(
        &mut self,
        segment: Segment<'a>,
        at: usize,
        value: &'a Value,
        issues: &mut Issues<'a>,
    ) {
        self.path.push(segment);
        self.visit(at, value, issues);
        self.path.pop();
    }

    fn visit(&mut self, at: usize, value: &'a Value, issues: &mut Issues<'a>) -> Described<'a> {
        let nodes = self.nodes;
        let Some(node) = nodes.get(at) else {
            return Described::Every;
        };
        if self.open == MAX_OPEN {
            self.steps.0 = 0;
        }
        if !self.steps.spend(1) {
            return Described::Every;
        }
        self.open += 1;
        let described = self.node(node, value, issues);
        self.open -= 1;
        described
    }

    fn node(&mut self, node: &'a Node, value: &'a Value, issues: &mut Issues<'a>) -> Described<'a> {
        if node.never {
            self.report(issues, None, "is not allowed");
            return Described::Every;
        }
        if !node.kinds.admit(value) {
            self.report(issues, None, format!("must be {}", node.kinds.words()));
            return Described::Every;
        }
        if let Some(allowed) = &node.allowed {
            if !allowed.iter().any(|one| same(one, value)) {
                self.report(issues, None, one_of(allowed));
                return Described::Every;
            }
        }
        match value {
            Value::Number(number) => self.number(node, number.as_f64().unwrap_or(f64::NAN), issues),
            Value::String(text) => self.text(node, text, issues),
            Value::Array(items) => self.array(node, items, issues),
            _ => {}
        }

        let mut described = Described::none();
        match node.reference {
            Some(Target::Local(target)) => described.join(self.visit(target, value, issues)),
            Some(Target::Standard(target)) => described.join(self.standard(target, value, issues)),
            None => {}
        }
        for part in &node.all_of {
            described.join(self.visit(*part, value, issues));
        }
        if let Some(members) = &node.any_of {
            described.join(self.union(members, false, value, issues));
        }
        if let Some(members) = &node.one_of {
            described.join(self.union(members, true, value, issues));
        }
        if node
            .not
            .is_some_and(|not| self.passes(not, value).is_some())
        {
            self.report(issues, None, "is a value the catalog rules out");
        }
        if let Some(condition) = node.condition {
            let next = match self.passes(condition.test, value) {
                Some(found) => {
                    described.join(found);
                    condition.then
                }
                None => condition.otherwise,
            };
            if let Some(next) = next {
                described.join(self.visit(next, value, issues));
            }
        }
        if let Value::Object(object) = value {
            self.object(node, object, &mut described, issues);
        }
        described
    }

    fn number(&self, node: &Node, number: f64, issues: &mut Issues<'a>) {
        if let Some(minimum) = node.minimum.filter(|minimum| number < *minimum) {
            self.report(issues, None, format!("must be {minimum} or more"));
        }
        if let Some(maximum) = node.maximum.filter(|maximum| number > *maximum) {
            self.report(issues, None, format!("must be {maximum} or less"));
        }
        if let Some(above) = node.above.filter(|above| number <= *above) {
            self.report(issues, None, format!("must be more than {above}"));
        }
        if let Some(below) = node.below.filter(|below| number >= *below) {
            self.report(issues, None, format!("must be less than {below}"));
        }
    }

    fn text(&mut self, node: &Node, text: &str, issues: &mut Issues<'a>) {
        if node.min_length > 0 || node.max_length.is_some() {
            self.steps.spend(text.len());
            let length = text.chars().count();
            if length < node.min_length {
                let says = format!("must have {} characters or more", node.min_length);
                self.report(issues, None, says);
            }
            if let Some(most) = node.max_length.filter(|most| length > *most) {
                self.report(
                    issues,
                    None,
                    format!("must have {most} characters or fewer"),
                );
            }
        }
        if let Some(pattern) = &node.pattern {
            // The time to match grows with the text, so it is paid for before it is spent.
            if self.steps.spend(text.len()) && !pattern.is_match(text) {
                self.report(issues, None, format!("must match {pattern}"));
            }
        }
        if let Some(format) = node.format.filter(|format| !format.admits(text)) {
            self.report(issues, None, format!("must be {}", format.words()));
        }
    }

    fn array(&mut self, node: &Node, items: &'a [Value], issues: &mut Issues<'a>) {
        if items.len() < node.min_items {
            self.report(
                issues,
                None,
                format!("must have {} items or more", node.min_items),
            );
        }
        if let Some(most) = node.max_items.filter(|most| items.len() > *most) {
            self.report(issues, None, format!("must have {most} items or fewer"));
        }
        if let Some(at) = node.items {
            for (index, item) in items.iter().enumerate() {
                self.inside(Segment::Index(index), at, item, issues);
            }
        }
    }

    fn object(
        &mut self,
        node: &'a Node,
        object: &'a Map<String, Value>,
        described: &mut Described<'a>,
        issues: &mut Issues<'a>,
    ) {
        self.steps.spend(object.len());
        for name in &node.required {
            if !object.contains_key(name) {
                self.report(issues, Some(name), "is required");
            }
        }
        // The envelope belongs to the object at the root, not to what is inside it.
        let envelope: &[&str] = if self.path.is_empty() {
            self.envelope
        } else {
            &[]
        };
        let mut own = Vec::new();
        for (name, child) in object {
            if let Some(at) = node.properties.get(name) {
                self.inside(Segment::Name(name), *at, child, issues);
                own.push(name.as_str());
            } else if !envelope.contains(&name.as_str()) {
                self.other(node.additional, name, child, issues);
            }
        }
        described.join(match node.additional {
            Others::Open => Described::Names(own),
            _ => Described::Every,
        });
        if !matches!(node.unevaluated, Others::Open) {
            for (name, child) in described.missing_from(object, envelope) {
                self.other(node.unevaluated, name, child, issues);
            }
            *described = Described::Every;
        }
    }

    fn other(&mut self, rule: Others, name: &'a str, child: &'a Value, issues: &mut Issues<'a>) {
        match rule {
            Others::Open => {}
            Others::Closed => self.report(issues, Some(name), NOT_DESCRIBED),
            Others::Each(at) => self.inside(Segment::Name(name), at, child, issues),
        }
    }

    /// What the schema describes of a value that passes it.
    fn passes(&mut self, at: usize, value: &'a Value) -> Option<Described<'a>> {
        let held = self.references.len();
        let mut issues = Issues::default();
        let described = self.visit(at, value, &mut issues);
        if issues.found {
            self.references.truncate(held);
            return None;
        }
        Some(described)
    }

    /// `anyOf`, or `oneOf` when `one` is set. When no member passes, the issues are those of the
    /// member the value was meant for, if its shape tells, as in the browser's tables.
    fn union(
        &mut self,
        members: &'a [usize],
        one: bool,
        value: &'a Value,
        issues: &mut Issues<'a>,
    ) -> Described<'a> {
        let mut described = Described::none();
        let mut failed = Vec::new();
        let mut passed = 0;
        for member in members {
            let held = self.references.len();
            let mut own = Issues::default();
            let found = self.visit(*member, value, &mut own);
            if own.found {
                self.references.truncate(held);
                failed.push((*member, own));
            } else {
                passed += 1;
                described.join(found);
            }
        }
        if passed == 0 {
            failed.retain(|(member, _)| self.admits(*member).admit(value));
            if failed.is_empty() {
                let kinds = members.iter().map(|member| self.admits(*member));
                let words = kinds.fold(Kinds::NONE, Kinds::or).words();
                self.report(issues, None, format!("must be {words}"));
                return described;
            }
            if failed.len() > 1 {
                failed.retain(|(member, _)| self.fits(*member, value));
            }
            match <[_; 1]>::try_from(failed) {
                Ok([(_, own)]) => {
                    let room = MAX_PROBLEMS.saturating_sub(issues.kept.len());
                    issues.found = true;
                    issues.kept.extend(own.kept.into_iter().take(room));
                }
                Err(_) => self.report(issues, None, "matches none of the forms the catalog allows"),
            }
        } else if one && passed > 1 {
            self.report(
                issues,
                None,
                "matches more than one form where the catalog allows one",
            );
        }
        described
    }

    fn admits(&self, at: usize) -> Kinds {
        self.nodes.get(at).map_or(Kinds::ANY, |node| node.admits)
    }

    /// Whether the required and the constant properties of a schema say that an object is meant for it.
    /// Schemas nest only so deep in place, which the compiler holds, so this ends.
    fn fits(&self, at: usize, value: &Value) -> bool {
        let Some(node) = self.nodes.get(at) else {
            return true;
        };
        let Value::Object(object) = value else {
            return node.admits.admit(value);
        };
        node.required.iter().all(|name| object.contains_key(name))
            && node.properties.iter().all(|(name, at)| {
                let constant = self.nodes.get(*at).and_then(|node| node.allowed.as_deref());
                match (constant, object.get(name)) {
                    (Some([constant]), Some(value)) => same(constant, value),
                    _ => true,
                }
            })
            && node.all_of.iter().all(|part| self.fits(*part, value))
            && match node.reference {
                Some(Target::Local(at)) => self.fits(at, value),
                Some(Target::Standard(at)) => standard_fits(at, object),
                None => true,
            }
    }

    fn standard(&mut self, at: usize, value: &'a Value, issues: &mut Issues<'a>) -> Described<'a> {
        self.steps.spend(match value {
            Value::Array(items) => items.len(),
            Value::Object(object) => object.len(),
            _ => 0,
        });
        let found = table::check(SCHEMA, at, value);
        // A component's own `id` is no reference to a child.
        let own_id = matches!(self.path.as_slice(), [Segment::Name("id")]);
        if found.is_empty() && !own_id {
            self.refer(at, value);
        }
        issues.found |= !found.is_empty();
        let room = MAX_PROBLEMS.saturating_sub(issues.kept.len());
        issues
            .kept
            .extend(found.into_iter().take(room).map(|issue| Issue {
                at: self.path.clone(),
                says: words(&issue),
                names: about_a_name(&issue),
                inside: issue.path,
            }));
        match SCHEMA.get(at) {
            Some(node) if !node.properties.is_empty() && !node.closed => {
                Described::Names(node.properties.iter().map(|(name, _)| *name).collect())
            }
            // The other common types are closed, or a union of closed ones.
            _ => Described::Every,
        }
    }

    fn refer(&mut self, at: usize, value: &Value) {
        let path = written(&self.path);
        let mut add = |path: String, id: &Value, template: Option<&Value>| {
            if let Value::String(id) = id {
                self.references.push(Reference {
                    path,
                    component_id: id.clone(),
                    template: template.and_then(Value::as_str).map(str::to_owned),
                });
            }
        };
        match value {
            _ if at == CHILD => add(path, value, None),
            Value::Array(ids) if at == CHILD_LIST => {
                for (index, id) in ids.iter().enumerate() {
                    add(format!("{path}/{index}"), id, None);
                }
            }
            Value::Object(template) if at == CHILD_LIST => {
                if let Some(id) = template.get("componentId") {
                    add(format!("{path}/componentId"), id, template.get("path"));
                }
            }
            _ => {}
        }
    }
}

fn written(segments: &[Segment<'_>]) -> String {
    let mut path = String::new();
    for segment in segments {
        match segment {
            Segment::Name(name) => pointer::push(&mut path, name),
            Segment::Index(index) => pointer::push(&mut path, &index.to_string()),
        }
    }
    path
}

fn standard_fits(at: usize, object: &Map<String, Value>) -> bool {
    SCHEMA.get(at).is_some_and(|node| {
        let required = node.properties.iter().take(node.required);
        let chosen = node.members.is_empty()
            || node.tag.is_some_and(|tag| object.contains_key(tag))
            || node
                .members
                .iter()
                .any(|(name, _)| object.contains_key(*name));
        chosen && required.clone().all(|(name, _)| object.contains_key(*name))
    })
}

/// The JSON types a common type admits.
fn standard_kinds(at: usize) -> Kinds {
    let Some(node) = SCHEMA.get(at) else {
        return Kinds::ANY;
    };
    if !node.by_type.is_empty() {
        let kinds = node.by_type.iter().map(|member| standard_kinds(*member));
        return kinds.fold(Kinds::NONE, Kinds::or);
    }
    match node.kind {
        Some(JsonType::Boolean) => Kinds(2),
        Some(JsonType::String) => Kinds(4),
        Some(JsonType::Number) => Kinds(8 | 16),
        Some(JsonType::Integer) => Kinds(16),
        Some(JsonType::Array) => Kinds(32),
        Some(JsonType::Object) => Kinds::OBJECT,
        None if !node.members.is_empty() => Kinds::OBJECT,
        None => Kinds::ANY,
    }
}

/// Whether an issue is about the name of a property. Of the values, only that of `@call` can break a
/// pattern under a key with an `@`, and there the key is right.
pub(crate) fn about_a_name(issue: &table::Issue) -> bool {
    match issue.kind {
        Kind::Unknown => true,
        Kind::Pattern => !issue.path.ends_with("/@call"),
        _ => false,
    }
}

/// What an issue of the generated table says, in the words of this module.
pub(crate) fn words(issue: &table::Issue) -> String {
    let expected = &issue.expected;
    match issue.kind {
        Kind::Unknown => NOT_DESCRIBED.to_owned(),
        Kind::Missing => "is required".to_owned(),
        Kind::Type => format!("must be {expected}"),
        Kind::Value if !expected.contains(", ") => format!("must be {expected}"),
        Kind::Value => format!("must be one of {expected}"),
        Kind::Variant => format!("must be, or have, one of {expected}"),
        Kind::Conflict => format!("has more than one of {expected}"),
        Kind::Minimum => format!("must be {expected} or more"),
        Kind::Maximum => format!("must be {expected} or less"),
        Kind::MinItems => format!("must have {expected} items or more"),
        Kind::Pattern => format!("must be {expected}"),
        Kind::Depth => format!("is nested deeper than {expected}"),
    }
}

/// Equal as JSON: `1` and `1.0` are one number.
fn same(one: &Value, other: &Value) -> bool {
    match (one, other) {
        (Value::Number(one), Value::Number(other)) if one.is_f64() || other.is_f64() => {
            one.as_f64() == other.as_f64()
        }
        (Value::Array(one), Value::Array(other)) => {
            one.len() == other.len() && one.iter().zip(other).all(|(one, other)| same(one, other))
        }
        (Value::Object(one), Value::Object(other)) => {
            one.len() == other.len()
                && one
                    .iter()
                    .all(|(name, one)| other.get(name).is_some_and(|other| same(one, other)))
        }
        _ => one == other,
    }
}

fn one_of(allowed: &[Value]) -> String {
    let words: Vec<String> = allowed.iter().map(Value::to_string).collect();
    match words.as_slice() {
        [only] => format!("must be {only}"),
        _ => format!("must be one of {}", words.join(", ")),
    }
}
