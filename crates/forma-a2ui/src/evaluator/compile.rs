//! From a catalog's JSON Schema to the nodes the evaluator runs. Whatever cannot be held to stops here.

use std::collections::BTreeMap;

use serde_json::{Map, Value};

use super::format::Format;
use super::pattern::Pattern;
use super::{
    same, standard_asks, standard_kinds, Allowed, Asks, Condition, Kinds, Node, Others, Schemas,
    Target, BINDING_KEYS,
};
use crate::catalog::{is_identifier, CatalogError, ENVELOPE_KEYS};
use crate::generated::schema::place;
use crate::pointer::join;

/// How many schemas one catalog may hold. The Basic Catalog has 228.
pub(crate) const MAX_SCHEMAS: usize = 10_000;

/// How many schemas may apply to one value inside each other, through references and combinations.
/// More is a reference that leads back to itself, or a document made to exhaust the stack.
const MAX_IN_PLACE: usize = 16;

/// The most memory all the compiled patterns of a catalog may take: a thousand small ones.
const MAX_PATTERNS: usize = 4 * 1024 * 1024;

/// The file the standard's common types are in, by the name catalogs use and by its own `$id`.
pub(crate) const COMMON_TYPES: [&str; 2] = [
    "common_types.json#/$defs/",
    "https://a2ui.org/specification/v1_0/common_types.json#/$defs/",
];

/// The common types a catalog may refer to: the 14 of `a2ui_protocol.md`, "Restricted `$ref` Targets",
/// and `ComponentCommon`, which upstream's own catalogs still wrap in.
pub(crate) const REFERENCES: [&str; 15] = [
    "ComponentId",
    "Child",
    "ChildList",
    "DynamicString",
    "DynamicNumber",
    "DynamicBoolean",
    "DynamicStringList",
    "DynamicValue",
    "AccessibilityAttributes",
    "CheckRule",
    "Checkable",
    "Action",
    "DataBinding",
    "FunctionCall",
    "ComponentCommon",
];

/// Keywords that say something to a person or a tool, and nothing about a value.
pub(crate) const ANNOTATIONS: [&str; 10] = [
    "$comment",
    "title",
    "description",
    "default",
    "examples",
    "deprecated",
    "readOnly",
    "writeOnly",
    "discriminator",
    "contentEncoding",
];

/// Where in a catalog a schema stands. It decides which names and keywords of the standard it may use.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Place {
    /// The definition of a component.
    Component,
    /// A part of a component's `allOf`.
    ComponentPart,
    /// The definition of a function.
    Function,
    /// Anything else.
    Inner,
}

impl Place {
    /// The keywords the standard adds, which the loader reads apart.
    fn own_keywords(self) -> &'static [&'static str] {
        match self {
            Self::Component => &["allowedParents", "allowedChildren", "metadata"],
            Self::Function => &["returnType", "allowedCallers", "requiresUserActivation"],
            Self::ComponentPart | Self::Inner => &[],
        }
    }

    fn allows_property(self, name: &str) -> bool {
        is_identifier(name)
            || ["@path", "@call"].contains(&name)
            || (matches!(self, Self::Component | Self::ComponentPart)
                && ENVELOPE_KEYS.iter().any(|(_, key)| *key == name))
    }
}

/// Compiles the schemas of one catalog.
#[derive(Debug)]
pub(crate) struct Compiler {
    nodes: Vec<Node>,
    /// Where each node came from, for an error found later.
    paths: Vec<String>,
    leaves: BTreeMap<String, usize>,
    /// The memory left for compiled patterns.
    pattern_bytes: usize,
}

type Compiled<T> = Result<T, CatalogError>;

impl Compiler {
    /// Starts with the names of the document's own definitions, so that they can refer to each other.
    pub(crate) fn new<'a>(
        leaves: impl IntoIterator<Item = (&'a String, &'a Value)>,
    ) -> Compiled<Self> {
        let mut compiler = Self {
            nodes: Vec::new(),
            paths: Vec::new(),
            leaves: BTreeMap::new(),
            pattern_bytes: MAX_PATTERNS,
        };
        let leaves: Vec<_> = leaves.into_iter().collect();
        for (name, _) in &leaves {
            let at = compiler.reserve(&join("/$defs", name))?;
            compiler.leaves.insert((*name).clone(), at);
        }
        for (at, (name, schema)) in leaves.into_iter().enumerate() {
            let node = compiler.node(schema, &join("/$defs", name), Place::Inner)?;
            compiler.fill(at, node);
        }
        Ok(compiler)
    }

    /// Compiles one schema and gives its place.
    pub(crate) fn add(&mut self, schema: &Value, path: &str, place: Place) -> Compiled<usize> {
        let at = self.reserve(path)?;
        let node = self.node(schema, path, place)?;
        self.fill(at, node);
        Ok(at)
    }

    /// Ends the compilation: every reference leads somewhere, and none leads back to itself.
    pub(crate) fn finish(mut self) -> Compiled<Schemas> {
        let mut depths = vec![None; self.nodes.len()];
        for at in 0..self.nodes.len() {
            if self.depth(at, 0, &mut depths).is_none() {
                return Err(CatalogError::new(
                    self.paths.get(at).map_or("", String::as_str),
                    "refers to itself, or combines too many schemas inside each other",
                ));
            }
        }
        Ok(Schemas { nodes: self.nodes })
    }

    fn reserve(&mut self, path: &str) -> Compiled<usize> {
        if self.nodes.len() >= MAX_SCHEMAS {
            let says = format!("is past the {MAX_SCHEMAS} schemas a catalog may hold");
            return Err(CatalogError::new(path, says));
        }
        self.nodes.push(Node::default());
        self.paths.push(path.to_owned());
        Ok(self.nodes.len() - 1)
    }

    fn fill(&mut self, at: usize, node: Node) {
        if let Some(slot) = self.nodes.get_mut(at) {
            *slot = node;
        }
    }

    /// How deep schemas nest in place under this one, and, on the way back, what each admits.
    fn depth(&mut self, at: usize, above: usize, depths: &mut Vec<Option<usize>>) -> Option<usize> {
        if let Some(depth) = depths.get(at).copied().flatten() {
            return (above + depth <= MAX_IN_PLACE).then_some(depth);
        }
        if above >= MAX_IN_PLACE {
            return None;
        }
        let node = self.nodes.get(at)?;
        let local = match node.reference {
            Some(Target::Local(target)) => Some(target),
            _ => None,
        };
        let every: Vec<usize> = node.all_of.iter().copied().chain(local).collect();
        let unions: Vec<Vec<usize>> = node.any_of.iter().chain(&node.one_of).cloned().collect();
        let condition = node.condition.map(|c| [Some(c.test), c.then, c.otherwise]);
        let rest = condition.into_iter().flatten().flatten().chain(node.not);
        let mut admits = node.kinds;
        if let Some(allowed) = &node.allowed {
            let kinds = allowed.values.iter().map(Kinds::of);
            admits = admits.and(kinds.fold(Kinds::NONE, Kinds::or));
        }
        if let Some(Target::Standard(target)) = node.reference {
            admits = admits.and(standard_kinds(target));
        }

        let all = every
            .iter()
            .copied()
            .chain(unions.iter().flatten().copied());
        let mut deepest = 0;
        for next in all.chain(rest).collect::<Vec<_>>() {
            deepest = deepest.max(self.depth(next, above + 1, depths)?);
        }
        let of = |at: &usize| self.nodes.get(*at).map_or(Kinds::ANY, |node| node.admits);
        for part in &every {
            admits = admits.and(of(part));
        }
        for members in &unions {
            admits = admits.and(members.iter().map(of).fold(Kinds::NONE, Kinds::or));
        }
        let parts = every.iter().chain(unions.iter().flatten());
        let asks = parts.filter_map(|part| Some(self.nodes.get(*part)?.asks));
        let asks = asks.fold(own_asks(self.nodes.get(at)?), Asks::max);
        if let Some(node) = self.nodes.get_mut(at) {
            node.admits = admits;
            node.asks = asks;
        }
        if let Some(slot) = depths.get_mut(at) {
            *slot = Some(deepest + 1);
        }
        Some(deepest + 1)
    }

    fn node(&mut self, schema: &Value, path: &str, place: Place) -> Compiled<Node> {
        let mut node = Node::default();
        let object = match schema {
            Value::Object(object) => object,
            Value::Bool(allowed) => {
                node.never = !allowed;
                return Ok(node);
            }
            _ => return Err(CatalogError::new(path, "must be a schema")),
        };
        for (keyword, value) in object {
            let at = join(path, keyword);
            self.keyword(&mut node, keyword, value, &at, place)?;
        }
        if let Some(test) = object.get("if") {
            let mut branch = |keyword: &str| {
                let schema = object.get(keyword);
                schema
                    .map(|schema| self.add(schema, &join(path, keyword), Place::Inner))
                    .transpose()
            };
            let (then, otherwise) = (branch("then")?, branch("else")?);
            let test = self.add(test, &join(path, "if"), Place::Inner)?;
            node.condition = Some(Condition {
                test,
                then,
                otherwise,
            });
        }
        Ok(node)
    }

    fn keyword(
        &mut self,
        node: &mut Node,
        keyword: &str,
        value: &Value,
        at: &str,
        place: Place,
    ) -> Compiled<()> {
        match keyword {
            "$ref" => node.reference = Some(self.target(value, at)?),
            "type" => node.kinds = kinds(value, at)?,
            "const" => narrow(node, std::slice::from_ref(value)),
            "enum" => narrow(node, list(value, at)?),
            "minimum" => node.minimum = Some(number(value, at)?),
            "maximum" => node.maximum = Some(number(value, at)?),
            "exclusiveMinimum" => node.above = Some(number(value, at)?),
            "exclusiveMaximum" => node.below = Some(number(value, at)?),
            "minLength" => node.min_length = count(value, at)?,
            "maxLength" => node.max_length = Some(count(value, at)?),
            "minItems" => node.min_items = count(value, at)?,
            "maxItems" => node.max_items = Some(count(value, at)?),
            "pattern" => {
                // The engine never goes back in the text, so there is nothing it could do these with.
                let pattern = Pattern::new(text(value, at)?).ok_or_else(|| {
                    CatalogError::new(at, "is not a pattern this loader can run: it is read as RegExp reads it with the u flag, without look-around, back-reference or \\p class, and it has a size limit")
                })?;
                let left = self.pattern_bytes.checked_sub(pattern.size);
                self.pattern_bytes = left.ok_or_else(|| {
                    let says =
                        format!("is past the {MAX_PATTERNS} bytes for the patterns of a catalog");
                    CatalogError::new(at, says)
                })?;
                node.pattern = Some(pattern);
            }
            "format" => {
                node.format =
                    Some(Format::named(text(value, at)?).ok_or_else(|| {
                        CatalogError::new(at, "is not a format this loader checks")
                    })?);
            }
            "items" => node.items = Some(self.add(value, at, Place::Inner)?),
            "properties" => {
                for (name, schema) in object(value, at)? {
                    let at = join(at, name);
                    if !place.allows_property(name) {
                        return Err(CatalogError::new(
                            &at,
                            "is not a Unicode identifier (UAX #31)",
                        ));
                    }
                    let schema = self.add(schema, &at, Place::Inner)?;
                    node.properties.insert(name.clone(), schema);
                }
            }
            "required" => {
                for name in list(value, at)? {
                    node.required.push(text(name, at)?.to_owned());
                }
            }
            "additionalProperties" => node.additional = self.others(value, at)?,
            "unevaluatedProperties" => node.unevaluated = self.others(value, at)?,
            "allOf" => {
                let part = match place {
                    Place::Component | Place::ComponentPart => Place::ComponentPart,
                    _ => Place::Inner,
                };
                node.all_of = self.members(value, at, part)?;
            }
            "anyOf" => node.any_of = Some(self.members(value, at, Place::Inner)?),
            "oneOf" => node.one_of = Some(self.members(value, at, Place::Inner)?),
            "not" => node.not = Some(self.add(value, at, Place::Inner)?),
            // Read together, once the whole object is known.
            "if" | "then" | "else" => {}
            _ if ANNOTATIONS.contains(&keyword)
                || keyword.starts_with("x-")
                || place.own_keywords().contains(&keyword) => {}
            _ => {
                return Err(CatalogError::new(
                    at,
                    "is not a keyword this loader can hold a value to",
                ))
            }
        }
        Ok(())
    }

    fn members(&mut self, value: &Value, at: &str, place: Place) -> Compiled<Vec<usize>> {
        let members = list(value, at)?;
        if members.is_empty() {
            return Err(CatalogError::new(at, "must not be empty"));
        }
        let members = members.iter().enumerate();
        members
            .map(|(index, member)| self.add(member, &format!("{at}/{index}"), place))
            .collect()
    }

    fn others(&mut self, value: &Value, at: &str) -> Compiled<Others> {
        Ok(match value {
            Value::Bool(false) => Others::Closed,
            _ => Others::Each(self.add(value, at, Place::Inner)?),
        })
    }

    fn target(&self, value: &Value, at: &str) -> Compiled<Target> {
        let reference = text(value, at)?;
        if let Some(name) = reference.strip_prefix("#/$defs/") {
            let found = self.leaves.get(name).copied();
            return found.map(Target::Local).ok_or_else(|| {
                CatalogError::new(at, "refers to no leaf definition of this catalog")
            });
        }
        let name = COMMON_TYPES
            .iter()
            .find_map(|file| reference.strip_prefix(file));
        name.filter(|name| REFERENCES.contains(name))
            .and_then(place)
            .map(Target::Standard)
            .ok_or_else(|| {
                CatalogError::new(
                    at,
                    "must refer to a leaf definition of this catalog or to one of the standard's common types. Nothing is fetched",
                )
            })
    }
}

/// What a schema asks for where a binding stands, without what it combines.
fn own_asks(node: &Node) -> Asks {
    if BINDING_KEYS
        .iter()
        .any(|key| node.properties.contains_key(*key))
    {
        return Asks::Binding;
    }
    if let Some(Target::Standard(target)) = node.reference {
        return standard_asks(target);
    }
    let rules = |others: &Others| !matches!(others, Others::Open);
    let of_object = (node.kinds != Kinds::ANY && node.kinds.and(Kinds::OBJECT) != Kinds::NONE)
        || !node.properties.is_empty()
        || !node.required.is_empty()
        || rules(&node.additional)
        || rules(&node.unevaluated);
    if of_object {
        Asks::Settings
    } else {
        Asks::Nothing
    }
}

/// Allows only these values, and of an earlier list only those in both.
fn narrow(node: &mut Node, allowed: &[Value]) {
    let kept = |one: &&Value| {
        let earlier = node.allowed.as_ref();
        earlier.is_none_or(|earlier| earlier.values.iter().any(|other| same(one, other)))
    };
    node.allowed = Some(Allowed::new(allowed.iter().filter(kept).cloned().collect()));
}

fn kinds(value: &Value, at: &str) -> Compiled<Kinds> {
    let named = |value: &Value| {
        let kind = value.as_str().and_then(Kinds::named);
        kind.ok_or_else(|| CatalogError::new(at, "must name JSON types"))
    };
    match value {
        Value::Array(names) if !names.is_empty() => names
            .iter()
            .try_fold(Kinds::NONE, |kinds, name| Ok(kinds.or(named(name)?))),
        _ => named(value),
    }
}

fn text<'a>(value: &'a Value, at: &str) -> Compiled<&'a str> {
    value
        .as_str()
        .ok_or_else(|| CatalogError::new(at, "must be a string"))
}

fn list<'a>(value: &'a Value, at: &str) -> Compiled<&'a [Value]> {
    let items = value.as_array().map(Vec::as_slice);
    items.ok_or_else(|| CatalogError::new(at, "must be an array"))
}

fn object<'a>(value: &'a Value, at: &str) -> Compiled<&'a Map<String, Value>> {
    value
        .as_object()
        .ok_or_else(|| CatalogError::new(at, "must be an object"))
}

fn number(value: &Value, at: &str) -> Compiled<f64> {
    value
        .as_f64()
        .ok_or_else(|| CatalogError::new(at, "must be a number"))
}

fn count(value: &Value, at: &str) -> Compiled<usize> {
    let count = value.as_u64().and_then(|count| usize::try_from(count).ok());
    count.ok_or_else(|| CatalogError::new(at, "must be a whole number, 0 or more"))
}
