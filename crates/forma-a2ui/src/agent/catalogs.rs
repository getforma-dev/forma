//! Several catalogs in one kit: what is refused when one is added, what a model is told of them together, and the
//! catalog that the application writes beside a component or a call.
//!
//! A model names a component and a function, and never a catalog. So no two catalogs of a kit may give one name to
//! two things, and the kit knows from a name which catalog to write.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use serde_json::{json, Value};

use super::tool::settings;
use crate::pointer::join;
use crate::{Catalog, CatalogError};

/// What a model is told only by a kit of several catalogs: that one screen may mix them.
const SEVERAL: &str = include_str!("rules-catalogs.md");

/// A catalog as a kit holds it: the document it was read from, kept for the whole schema of the tool, and its
/// generated instructions.
#[derive(Clone)]
pub(super) struct Source {
    pub(super) catalog: Arc<Catalog>,
    pub(super) document: Arc<Value>,
    pub(super) instructions: &'static str,
}

impl Source {
    /// Reads a catalog's document, and holds its instructions to it.
    pub(super) fn read(document: &Value, instructions: &'static str) -> Result<Self, CatalogError> {
        let catalog = Catalog::from_json(document)?;
        if !instructions.contains(&json!(catalog.id()).to_string()) {
            let says = "is not the catalog that the instructions are for";
            return Err(CatalogError::new("/catalogId", says));
        }
        Ok(Self {
            catalog: Arc::new(catalog),
            document: Arc::new(document.clone()),
            instructions,
        })
    }

    /// Why this catalog cannot stand beside `known` in one kit.
    pub(super) fn clash(&self, known: &Self) -> Result<(), CatalogError> {
        let (new, old) = (self.catalog.id(), known.catalog.id());
        if new == old {
            let says = format!("is {new:?}, which the kit has already");
            return Err(CatalogError::new("/catalogId", says));
        }
        let components = known.catalog.components();
        let mut names = self.catalog.components().keys();
        if let Some(name) = names.find(|name| components.contains_key(*name)) {
            let says = format!("is a component of {old:?} and of {new:?}. A model names a component and no catalog, so two catalogs of one kit share no name");
            return Err(CatalogError::new(&join("/components", name), says));
        }
        // A call without a catalog is one of the surface's catalog, wherever it stands. Two functions of one name are
        // no trouble while they take and give the same.
        let functions = known.catalog.functions();
        let mut names = self.catalog.functions().keys();
        let differs = |name: &&String| {
            let at = join("/functions", name);
            functions.contains_key(*name) && !same(&self.document, &known.document, at)
        };
        if let Some(name) = names.find(differs) {
            let says = format!("is a function of {old:?} and of {new:?}, and the two describe it differently. A model names a function and no catalog");
            return Err(CatalogError::new(&join("/functions", name), says));
        }
        Ok(())
    }
}

/// Whether two documents say the same at a place, with all that it refers to inside its own document. A definition
/// of one name may say one thing here and another there.
fn same(new: &Value, old: &Value, at: String) -> bool {
    let mut seen = HashSet::new();
    let mut waiting = vec![at];
    while let Some(at) = waiting.pop() {
        let described = new.pointer(&at);
        if described != old.pointer(&at) {
            return false;
        }
        if let Some(described) = described.filter(|_| seen.insert(at)) {
            references(described, &mut waiting);
        }
    }
    true
}

/// The places in its own document that a value refers to.
fn references(value: &Value, found: &mut Vec<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| references(item, found)),
        Value::Object(members) => {
            let reference = members.get("$ref").and_then(Value::as_str);
            found.extend(reference.and_then(|it| Some(it.strip_prefix('#')?.to_owned())));
            members.values().for_each(|inner| references(inner, found));
        }
        _ => {}
    }
}

/// The instructions of every catalog, as one text. The first is the catalog of the surface and stands as it is.
/// For one catalog that is all.
pub(super) fn told(sources: &[Source]) -> String {
    let Some((first, more)) = sources.split_first() else {
        return String::new();
    };
    let mut text = first.instructions.to_owned();
    if more.is_empty() {
        return text;
    }
    text.push_str(SEVERAL);
    // What each name says where it was written last. A model that looks for the type of a name above finds that one.
    let mut last: HashMap<&str, BTreeSet<&str>> =
        meanings(first.instructions).into_iter().collect();
    for source in more {
        text.push('\n');
        // A type that says the same where it was written last is not written again: the standard's own types are
        // more than a quarter of a small catalog's text.
        let mut rest = source.instructions;
        for (block, (name, meaning)) in
            types(source.instructions).zip(meanings(source.instructions))
        {
            let (before, after) = rest.split_once(block).unwrap_or((rest, ""));
            text.push_str(before);
            if last.get(name) != Some(&meaning) {
                text.push_str(block);
                last.insert(name, meaning);
            }
            rest = after;
        }
        text.push_str(rest);
        text.push_str(&not_taken(first, source));
    }
    text
}

/// One sentence for a further catalog whose components lack a setting that every component of the surface's
/// catalog takes, such as the `weight` of the Basic Catalog. A model that has read it eighteen times writes it for
/// the nineteenth component too.
fn not_taken(surface: &Source, further: &Source) -> String {
    let own =
        |name: &&String| !name.starts_with('@') && !["id", "component"].contains(&name.as_str());
    let of_surface = settings(surface);
    let mut every: Option<BTreeSet<&String>> = None;
    for taken in of_surface.values() {
        // A component that takes anything has no setting that marks its catalog.
        let Some(taken) = taken else {
            return String::new();
        };
        let taken: BTreeSet<&String> = taken.iter().filter(own).collect();
        every = Some(match every {
            Some(every) => every.intersection(&taken).copied().collect(),
            None => taken,
        });
    }
    // The settings of one component alone are no settings of every one.
    let every = every.filter(|_| of_surface.len() > 1).unwrap_or_default();
    let of_further = settings(further);
    let mut sentences = String::new();
    for setting in every {
        let lacks = |taken: &Option<BTreeSet<String>>| {
            taken.as_ref().is_some_and(|taken| !taken.contains(setting))
        };
        let names = of_further.iter().filter(|(_, taken)| lacks(taken));
        let names: Vec<&str> = names.map(|(name, _)| *name).collect();
        let Some((last, before)) = names.split_last() else {
            continue;
        };
        let names = if before.is_empty() {
            (*last).to_owned()
        } else {
            format!("{} and {last}", before.join(", "))
        };
        let takes = if before.is_empty() { "takes" } else { "take" };
        sentences.push_str(&format!(
            "Unlike the components of the first catalog above, {names} {takes} no `{setting}`.\n"
        ));
    }
    sentences
}

/// The types of a generated `instructions.md`, each with its lines: `type Name = ...`, and what is indented or
/// closes a bracket below it.
fn types(instructions: &str) -> impl Iterator<Item = &str> {
    let end = instructions.find("\n## Components");
    let section = &instructions[..end.map_or(instructions.len(), |end| end + 1)];
    let mut rest = section;
    std::iter::from_fn(move || {
        let start = if rest.starts_with("type ") {
            0
        } else {
            rest.find("\ntype ")? + 1
        };
        let block = &rest[start..];
        let mut length = 0;
        for (index, line) in block.split_inclusive('\n').enumerate() {
            if index > 0 && !line.starts_with([' ', '}']) {
                break;
            }
            length += line.len();
        }
        rest = &block[length..];
        Some(&block[..length])
    })
}

/// The name of each type of a generated `instructions.md`, in their order, with all that it says: its own lines, and
/// those of every type that they name.
fn meanings<'a>(instructions: &'a str) -> Vec<(&'a str, BTreeSet<&'a str>)> {
    let mut all: Vec<(&str, &str)> = Vec::new();
    for block in types(instructions) {
        all.push((block.split_whitespace().nth(1).unwrap_or_default(), block));
    }
    let meaning = |block: &'a str| {
        let mut reached = BTreeSet::new();
        let mut waiting = vec![block];
        while let Some(block) = waiting.pop() {
            if reached.insert(block) {
                let words = block.split(|one: char| one != '_' && !one.is_alphanumeric());
                let words: HashSet<&str> = words.collect();
                let named = all.iter().filter(|(name, _)| words.contains(name));
                waiting.extend(named.map(|(_, block)| *block));
            }
        }
        reached
    };
    let found = all.iter().map(|(name, block)| (*name, meaning(block)));
    found.collect()
}

/// Whether the catalogs that the kit writes are put into a value, or taken out of it.
#[derive(Clone, Copy, PartialEq)]
enum Catalogs {
    Written,
    Left,
}

/// Writes the catalog beside each component and each call of `message` that is not of the surface's catalog, which
/// is the first. A page reads a component without one, and a call without one, as the surface's.
pub(super) fn name_catalogs(message: &mut Value, sources: &[Source]) {
    let bodies = message.as_object_mut().into_iter();
    let bodies = bodies.flat_map(|message| message.values_mut());
    let components = bodies.filter_map(|body| body.get_mut("components")?.as_array_mut());
    for component in components.flatten() {
        component_catalog(component, sources, Catalogs::Written);
    }
}

/// A component of a surface as a model writes it: without its metadata, and without the catalog beside it and
/// beside its calls, whether the kit wrote it or the application named the surface's own. A model that is shown one
/// would write it again, and is refused for it.
pub(super) fn as_a_model_writes(component: &Value, sources: &[Source]) -> Value {
    let mut component = component.clone();
    if let Some(members) = component.as_object_mut() {
        members.remove("@metadata");
    }
    component_catalog(&mut component, sources, Catalogs::Left);
    component
}

fn component_catalog(component: &mut Value, sources: &[Source], how: Catalogs) {
    let Some((surface, more)) = sources.split_first() else {
        return;
    };
    let kind = component.get("component").and_then(Value::as_str);
    let of = kind.and_then(|kind| {
        let has = |source: &&Source| source.catalog.components().contains_key(kind);
        more.iter().find(has)
    });
    if let Some(members) = component.as_object_mut() {
        named(members, "@catalogId", surface, of, how);
    }
    call_catalogs(component, surface, more, how);
}

/// The catalog of every call in a value. Only a call whose function no other than a further catalog has needs one.
fn call_catalogs(value: &mut Value, surface: &Source, more: &[Source], how: Catalogs) {
    match value {
        Value::Array(items) => {
            for item in items {
                call_catalogs(item, surface, more, how);
            }
        }
        Value::Object(members) => {
            let call = members.get("@call").and_then(Value::as_str);
            let name = call.filter(|name| !surface.catalog.functions().contains_key(*name));
            let of = name.and_then(|name| {
                let has = |source: &&Source| source.catalog.functions().contains_key(name);
                more.iter().find(has)
            });
            if call.is_some() {
                named(members, "catalogId", surface, of, how);
            }
            for inner in members.values_mut() {
                call_catalogs(inner, surface, more, how);
            }
        }
        _ => {}
    }
}

/// Writes the further catalog `of` under `key` where there is none. Or takes away that one, or the surface's own,
/// which says nothing that its absence does not.
fn named(
    members: &mut serde_json::Map<String, Value>,
    key: &str,
    surface: &Source,
    of: Option<&Source>,
    how: Catalogs,
) {
    let written = members.get(key).and_then(Value::as_str);
    let is = |source: &Source| written == Some(source.catalog.id());
    match (how, of) {
        (Catalogs::Written, Some(of)) if !members.contains_key(key) => {
            members.insert(key.to_owned(), json!(of.catalog.id()));
        }
        (Catalogs::Left, of) if is(surface) || of.is_some_and(is) => {
            members.remove(key);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_type_is_its_first_line_and_what_is_indented_or_closes_below_it() {
        let text = "# A catalog\n\n## Types\ntype Id = string  // A name\ntype Row = {\n  id: Id\n} | Id  // One row\ntype Last = number\n\n## Components\ntype Not = string\n";
        let found: Vec<&str> = types(text).collect();
        assert_eq!(
            found,
            [
                "type Id = string  // A name\n",
                "type Row = {\n  id: Id\n} | Id  // One row\n",
                "type Last = number\n"
            ]
        );
        assert_eq!(types("no types here").count(), 0);
    }
}
