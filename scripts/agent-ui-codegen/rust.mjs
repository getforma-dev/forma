/**
 * The Rust the generator writes: serde types for the definitions the roots
 * reach, and the check table for `check.rs`.
 *
 * The types are a tolerant reader and a strict writer:
 *
 * | Rule | How |
 * |---|---|
 * | An unknown property is ignored | no `deny_unknown_fields` |
 * | An unknown member of a union is kept | an `Unknown` variant holding the object |
 * | An unknown value of an enumeration is kept | an `Unknown(String)` variant |
 * | A known property with a wrong value is an error | the union is chosen by its constant first, then read as that member |
 * | An absent optional is left out, never written as null | `skip_serializing_if`, and null is refused on reading |
 * | Output is stable | open objects are `BTreeMap` |
 *
 * What a type cannot carry (a closed object, a range, a pattern, a shortest
 * list) is the check table's job.
 *
 * Verified by: crates/forma-ag-ui/tests/schema_fixtures.rs > "every_valid_fixture_is_accepted_and_survives_the_types"
 */

/** Patterns `check.rs` has a matcher for. Any other pattern stops the run. */
const PATTERNS = { '^(/([^/~]|~[01])*)*$': 'JsonPointer' };

const KEYWORDS = new Set(['as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'async', 'await', 'dyn', 'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'typeof', 'unsized', 'virtual', 'yield', 'try', 'gen']);

const words = text => text.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
const pascal = text => words(text).map(word => word[0].toUpperCase() + (word === word.toUpperCase() ? word.slice(1).toLowerCase() : word.slice(1))).join('');
const snake = text => words(text).map(word => word.toLowerCase()).join('_');
const screaming = text => snake(text).toUpperCase();
const camel = text => text.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
const string = text => JSON.stringify(text);
const doc = (text, indent = '') => `${indent}/// ${text.replace(/\s+/g, ' ')}.\n`;
/** A description from the schema, with what rustdoc would read as a link, a tag or code escaped. */
const prose = (text, otherwise) => (text === undefined ? otherwise : text.replace(/[\\[\]<>\`]/g, '\\$&'));

/** `types.rs`, and the test helper that reads each type by its definition's name. */
export function emitRustTypes(model, roots, { header, crate }) {
  const items = [];
  const named = new Map(); // definition name -> { name, defaults }
  const helpers = new Set();
  const ref = name => ({ kind: 'ref', name });

  // A closed object that is a member of a union by constant lets the union's constant be its serde tag.
  const memberOf = new Map();
  const noteUnion = type => {
    if (type.kind !== 'union' || type.tag === undefined) return;
    for (const variant of type.variants) {
      if (variant.type.kind !== 'ref') throw new Error(`a union member that is not a definition has no Rust name (tag ${variant.tag})`);
      const known = memberOf.get(variant.type.name);
      if (known !== undefined && (known.tag !== type.tag || known.value !== variant.tag)) throw new Error(`${variant.type.name} is a member of two unions that tag it differently`);
      memberOf.set(variant.type.name, { tag: type.tag, value: variant.tag });
    }
  };
  for (const definition of model.definitions) noteUnion(definition.type);

  /** The Rust type for a model type. `owner` names a type that has to be declared for it. */
  function rustType(type, owner) {
    switch (type.kind) {
      case 'ref': return declare(type.name);
      case 'any': return { name: 'Value', defaults: true, any: true, nonNull: type.nonNull };
      case 'boolean': return { name: 'bool', defaults: true };
      case 'string': return { name: 'String', defaults: true };
      case 'integer': return { name: type.minimum >= 0 ? 'u64' : 'i64', defaults: true, whole: true };
      case 'number': return { name: 'f64', defaults: true };
      case 'array': return { name: `Vec<${rustType(type.items, owner).name}>`, defaults: true };
      case 'object':
        if (model.properties(type).length === 0) {
          if (type.closed) throw new Error(`${owner}: a closed object with no property has no Rust type yet`);
          return { name: 'BTreeMap<String, Value>', defaults: true };
        }
        return structure(owner, undefined, type);
      case 'values': return enumeration(owner, undefined, type);
      case 'union': return union(owner, undefined, type);
      default: throw new Error(`${owner}: no Rust type for kind ${type.kind}`);
    }
  }

  function declare(name) {
    if (!named.has(name)) {
      const { doc: text, type } = model.definitions.find(definition => definition.name === name);
      named.set(name, { name, defaults: false }); // a definition that holds itself is not given a default
      const made = type.kind === 'object' && model.properties(type).length > 0 ? structure(name, text, type)
        : type.kind === 'values' ? enumeration(name, text, type)
        : type.kind === 'union' ? union(name, text, type)
        : alias(name, text, rustType(type, name));
      named.set(name, { ...made, name });
    }
    return named.get(name);
  }

  function alias(name, text, target) {
    items.push({ name, code: `${doc(prose(text, `\`${name}\``))}pub type ${name} = ${target.name};\n` });
    return target;
  }

  function structure(name, text, type) {
    const slot = { name, code: '' };
    items.push(slot);
    const membership = type.closed ? memberOf.get(name) : undefined;
    let defaults = true;
    const fields = [];
    // The definition's own properties come first, in its order, then the ones it composes.
    const own = new Set(type.properties.map(property => property.name));
    const all = model.properties(type);
    for (const property of [...all.filter(property => own.has(property.name)), ...all.filter(property => !own.has(property.name))]) {
      if (membership?.tag === property.name) continue;
      const field = rustType(property.type, name + pascal(property.name));
      const identifier = KEYWORDS.has(snake(property.name)) ? `r#${snake(property.name)}` : snake(property.name);
      const attributes = [];
      if (camel(snake(property.name)) !== property.name) attributes.push(`rename = ${string(property.name)}`);
      let rust = field.name;
      if (property.required) {
        const reader = field.any && field.nonNull ? 'non_null' : field.whole ? 'whole' : undefined;
        if (reader !== undefined) { helpers.add(reader); attributes.push(`deserialize_with = "${reader}"`); }
        defaults &&= field.defaults;
      } else {
        rust = `Option<${field.name}>`;
        const reader = field.any && field.nonNull ? 'present_non_null' : field.whole ? 'present_whole' : 'present';
        helpers.add(reader);
        // A null that is data (an open value that allows it) is written; a null that only stands for "absent" never is.
        const absent = field.any && field.nonNull ? 'absent' : 'Option::is_none';
        if (absent === 'absent') helpers.add('absent');
        attributes.push('default', `deserialize_with = "${reader}"`, `skip_serializing_if = "${absent}"`);
      }
      fields.push(`${doc(prose(property.doc, `The \`${property.name}\` property`), '    ')}${attributes.length > 0 ? `    #[serde(${attributes.join(', ')})]\n` : ''}    pub ${identifier}: ${rust},\n`);
    }
    if (!type.closed) {
      fields.push(`${doc('Members this definition does not describe, kept as they arrived', '    ')}    #[serde(flatten)]\n    pub additional: BTreeMap<String, Value>,\n`);
    }
    const container = ['rename_all = "camelCase"'];
    if (membership !== undefined) container.push(`tag = ${string(membership.tag)}`, `rename = ${string(membership.value)}`);
    const derives = ['Debug', 'Clone', 'PartialEq', ...(defaults ? ['Default'] : []), 'Serialize', 'Deserialize'];
    slot.code = `${doc(prose(text, `\`${name}\``))}#[derive(${derives.join(', ')})]\n#[serde(${container.join(', ')})]\npub struct ${name} {\n${fields.join('')}}\n`;
    return { name, defaults };
  }

  function enumeration(name, text, type) {
    if (type.values.some(value => typeof value !== 'string')) throw new Error(`${name}: only strings are written as a Rust enumeration`);
    const variants = type.values.map(value => `    #[serde(rename = ${string(value)})]\n    ${pascal(value)},\n`);
    if (type.values.length === 1) {
      // One allowed value is a constant, not an enumeration that can grow: another value is an error.
      items.push({ name, code: `${doc(prose(text, `The one value \`${type.values[0]}\``))}#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]\npub enum ${name} {\n${doc(`\`${type.values[0]}\``, '    ')}    #[default]\n${variants[0]}}\n` });
      return { name, defaults: true };
    }
    const documented = type.values.map((value, index) => `${doc(`\`${value}\``, '    ')}${variants[index]}`);
    items.push({ name, code: `${doc(prose(text, `The values of \`${name}\``))}#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]\n#[non_exhaustive]\npub enum ${name} {\n${documented.join('')}${doc('A value this version does not know, kept as it arrived', '    ')}    #[serde(untagged)]\n    Unknown(String),\n}\n` });
    return { name, defaults: false };
  }

  function union(name, text, type) {
    const slot = { name, code: '' };
    items.push(slot);
    const head = `${doc(prose(text, `The forms of \`${name}\``))}#[derive(Debug, Clone, PartialEq, Serialize)]\n#[serde(untagged)]\n`;
    const reader = body => `\nimpl<'de> Deserialize<'de> for ${name} {\n    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {\n${body}    }\n}\n`;
    helpers.add('member');
    if (type.tag === undefined) {
      const variants = type.variants.map(variant => ({ json: model.jsonType(variant.type), rust: rustType(variant.type, name + pascal(model.jsonType(variant.type))).name }));
      const names = variants.map(variant => variant.json);
      slot.code = `${head}pub enum ${name} {\n${variants.map(variant => `${doc(`${variant.json === 'object' || variant.json === 'array' ? 'An' : 'A'} ${variant.json}`, '    ')}    ${pascal(variant.json)}(${variant.rust}),\n`).join('')}}\n`
        + reader(`        match Value::deserialize(deserializer)? {\n${variants.map(variant => `            value @ Value::${{ boolean: 'Bool', string: 'String', number: 'Number', array: 'Array', object: 'Object' }[variant.json]}(_) => member(value).map(Self::${pascal(variant.json)}),\n`).join('')}            _ => Err(D::Error::custom(${string(`expected ${names.join(' or ')}`)})),\n        }\n`);
      return { name, defaults: false };
    }
    helpers.add('tagged');
    const variants = type.variants.map(variant => ({ tag: variant.tag, variant: pascal(variant.tag), rust: declare(variant.type.name).name }));
    slot.code = `${head}#[non_exhaustive]\n#[allow(clippy::large_enum_variant)] // members are read and written far more often than they are moved\npub enum ${name} {\n${variants.map(variant => `${doc(`\`${variant.tag}\``, '    ')}    ${variant.variant}(${variant.rust}),\n`).join('')}${doc('A member this version does not know, kept as it arrived', '    ')}    Unknown(BTreeMap<String, Value>),\n}\n`
      + reader(`        let (tag, value) = tagged(deserializer, ${string(type.tag)})?;\n        match tag.as_str() {\n${variants.map(variant => `            ${string(variant.tag)} => member(value).map(Self::${variant.variant}),\n`).join('')}            _ => member(value).map(Self::Unknown),\n        }\n`);
    return { name, defaults: false };
  }

  for (const root of roots) declare(root);

  const HELPERS = {
    present: `/// Reads an optional property that is present. Null is not a way to write "absent", so it is an error.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}
`,
    non_null: `/// Reads a value that may be any JSON but null.
fn non_null<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Value, D::Error> {
    match Value::deserialize(deserializer)? {
        Value::Null => Err(D::Error::custom("null is not a value here")),
        value => Ok(value),
    }
}
`,
    present_non_null: `/// Reads an optional property that may be any JSON but null.
fn present_non_null<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<Value>, D::Error> {
    match Value::deserialize(deserializer)? {
        Value::Null => Err(D::Error::custom("an absent property is left out, not written as null")),
        value => Ok(Some(value)),
    }
}
`,
    whole: `/// Reads a whole number as JSON Schema does: \`1.0\` is the integer 1.
fn whole<'de, D: Deserializer<'de>, T: TryFrom<i64> + TryFrom<u64>>(deserializer: D) -> Result<T, D::Error> {
    let number = Number::deserialize(deserializer)?;
    let refuse = || D::Error::custom(format_args!("{number} is not a whole number in range"));
    if let Some(value) = number.as_u64() {
        return T::try_from(value).map_err(|_| refuse());
    }
    if let Some(value) = number.as_i64() {
        return T::try_from(value).map_err(|_| refuse());
    }
    match number.as_f64() {
        // Up to 2^53 every whole number is exact in a float, so the cast loses nothing.
        Some(float) if float.fract() == 0.0 && float.abs() <= 9_007_199_254_740_992.0 => {
            T::try_from(float as i64).map_err(|_| refuse())
        }
        _ => Err(refuse()),
    }
}
`,
    present_whole: `/// Reads an optional whole number that is present.
fn present_whole<'de, D: Deserializer<'de>, T: TryFrom<i64> + TryFrom<u64>>(deserializer: D) -> Result<Option<T>, D::Error> {
    whole(deserializer).map(Some)
}
`,
    absent: `/// Whether an optional property is left out: null is never written for one.
fn absent(value: &Option<Value>) -> bool {
    matches!(value, None | Some(Value::Null))
}
`,
    tagged: `/// Reads an object and the string property that says which member of a union it is.
fn tagged<'de, D: Deserializer<'de>>(deserializer: D, tag: &'static str) -> Result<(String, Value), D::Error> {
    let object = Map::deserialize(deserializer)?;
    match object.get(tag) {
        Some(Value::String(chosen)) => Ok((chosen.clone(), Value::Object(object))),
        Some(_) => Err(D::Error::custom(format_args!("\`{tag}\` must be a string"))),
        None => Err(D::Error::missing_field(tag)),
    }
}
`,
    member: `/// Reads a value as the member a union chose, so an error names that member's own field.
fn member<T: DeserializeOwned, E: Error>(value: Value) -> Result<T, E> {
    T::deserialize(value).map_err(E::custom)
}
`,
  };
  for (const needs of [['present_whole', 'whole'], ['whole', 'Error'], ['non_null', 'Error'], ['present_non_null', 'Error'], ['tagged', 'Error'], ['member', 'Error']]) {
    if (helpers.has(needs[0])) helpers.add(needs[1]);
  }
  const de = ['DeserializeOwned', 'Error'].filter(name => name === 'Error' ? helpers.has('Error') : helpers.has('member'));
  const json = [...(helpers.has('tagged') ? ['Map'] : []), ...(helpers.has('whole') ? ['Number'] : []), 'Value'];
  const types = `${header}
use std::collections::BTreeMap;

${de.length > 0 ? `use serde::de::{${de.join(', ')}};\n` : ''}use serde::{Deserialize, Deserializer, Serialize};
use serde_json::${json.length > 1 ? `{${json.join(', ')}}` : json[0]};

${Object.keys(HELPERS).filter(name => helpers.has(name)).map(name => HELPERS[name]).join('\n')}
${items.map(item => item.code).join('\n')}`;

  const typed = `${header}
use ${crate}::types::*;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;

fn through<T: DeserializeOwned + Serialize>(value: Value) -> Result<Value, serde_json::Error> {
    serde_json::to_value(serde_json::from_value::<T>(value)?)
}

/// Reads \`value\` as the type of the named definition and writes it back.
/// \`None\` when the crate has no type of that name.
pub(crate) fn reserialize(definition: &str, value: Value) -> Option<Result<Value, serde_json::Error>> {
    Some(match definition {
${[...named.keys()].map(name => `        ${string(name)} => through::<${name}>(value),\n`).join('')}        _ => return None,
    })
}
`;
  return { types, typed };
}

function property(at) {
  return typeof at === 'string' ? `Property::Is(${string(at)})` : `Property::At(${at})`;
}

function row(source) {
  const fields = [];
  if (source.type !== undefined) fields.push(`kind: Some(JsonType::${pascal(source.type)})`);
  if (source.nonNull) fields.push('non_null: true');
  if (source.values !== undefined) {
    if (source.values.some(value => typeof value !== 'string')) throw new Error('only strings are written as allowed values in the Rust table');
    fields.push(`values: &[${source.values.map(string).join(', ')}]`);
  }
  for (const bound of ['minimum', 'maximum']) {
    if (source[bound] === undefined) continue;
    if (!Number.isSafeInteger(source[bound])) throw new Error(`the ${bound} ${source[bound]} is not written exactly in the Rust table`);
    fields.push(`${bound}: Some(${source[bound]}.0)`);
  }
  if (source.pattern !== undefined) {
    if (!Object.hasOwn(PATTERNS, source.pattern)) throw new Error(`check.rs has no matcher for the pattern ${source.pattern}`);
    fields.push(`pattern: Some(Pattern::${PATTERNS[source.pattern]})`);
  }
  if (source.items !== undefined) fields.push(`items: Some(${source.items})`);
  if (source.minItems !== undefined) fields.push(`min_items: ${source.minItems}`);
  if (source.properties !== undefined) fields.push(`properties: &[${source.properties.map(([name, at]) => `(${string(name)}, ${property(at)})`).join(', ')}]`);
  if (source.required !== undefined) fields.push(`required: ${source.required}`);
  if (source.closed) fields.push('closed: true');
  if (source.tag !== undefined) fields.push(`tag: Some(${string(source.tag)})`, `members: &[${source.variants.map(([tag, at]) => `(${string(tag)}, ${at})`).join(', ')}]`);
  else if (source.variants !== undefined) fields.push(`by_type: &[${source.variants.join(', ')}]`);
  return `Node { ${[...fields, '..Node::ANY'].join(', ')} }`;
}

/** `schema.rs`: the check table, the place of each definition in it, and a lookup by name. */
export function emitRustSchema({ nodes, definitions }, { header, standard }) {
  const namesAt = new Map();
  for (const [name, at] of definitions) namesAt.set(at, [...(namesAt.get(at) ?? []), name]);
  const used = name => nodes.some(source => row(source).includes(`${name}::`));
  const imports = ['JsonType', 'Node', 'Pattern', 'Property'].filter(name => name === 'Node' || used(name));
  return `${header}
use super::check::{${imports.join(', ')}};

/// ${standard} as a table of check nodes, for [\`check\`](super::check::check).
/// The comment on a row is its place and the definitions it stands for.
pub static SCHEMA: &[Node] = &[
${nodes.map((source, at) => `    /* ${[at, ...(namesAt.get(at) ?? [])].join(' ')} */ ${row(source)},\n`).join('')}];

${[...definitions].map(([name, at]) => `/// The place of \`${name}\` in [\`SCHEMA\`].\npub const ${screaming(name)}: usize = ${at};\n`).join('')}
/// The place of a definition in [\`SCHEMA\`], by the name the schema gives it.
#[must_use]
pub fn place(definition: &str) -> Option<usize> {
    Some(match definition {
${[...definitions].map(([name]) => `        ${string(name)} => ${screaming(name)},\n`).join('')}        _ => return None,
    })
}
`;
}

/** `mod.rs`: the generated modules. The checker is formatted like hand-written code, because it is. */
export function emitRustModule({ header, standard }) {
  return `${header}
//! What the generator writes from the vendored ${standard} schema.

pub mod check;
/// The schema as a table of check nodes for [\`check::check\`], and the place of each definition in it.
#[rustfmt::skip]
pub mod schema;
/// The schema's definitions as serde types: a tolerant reader and a strict writer.
///
/// An unknown property is ignored, and an unknown union member or enumeration value is kept in an
/// \`Unknown\` variant. A known property with a wrong value is an error, and so is null for an optional one.
/// An absent optional is left out when written. What a type cannot carry (a closed object, a range, a
/// pattern, a shortest list) is found by [\`check::check\`] with [\`schema::SCHEMA\`].
#[rustfmt::skip]
pub mod types;
`;
}
