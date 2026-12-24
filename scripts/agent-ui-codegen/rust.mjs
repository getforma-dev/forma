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
 * | An array is not an object | serde's derive also reads a struct from an array, by position. Each struct is read through a private copy and `Object`, which refuses one |
 * | An enumeration is read from a string | serde's derive also reads one from an object with the value as its one key |
 * | The constant that chooses a member is checked | a struct is read through a private copy that has it as a field |
 * | A name is written once | what is in `additional` under a described name is left out |
 * | An absent optional is left out, never written as null | `skip_serializing_if`, and null is refused on reading |
 * | Output is stable | open objects are `BTreeMap` |
 *
 * What a type cannot carry (a closed object, a range, a pattern, a shortest
 * list) is the check table's job.
 *
 * Verified by: crates/forma-ag-ui/tests/schema_fixtures.rs > "every_valid_fixture_is_accepted_and_survives_the_types"
 */

/** The patterns a crate's `pattern.rs` has a matcher for, one table for each hand-written file. Any other pattern stops the run. */
const PATTERNS = {
  'pattern-ag-ui.rs': { '^(/([^/~]|~[01])*)*$': 'JsonPointer' },
  'pattern-a2ui.rs': {
    '^[\\p{XID_Start}_][\\p{XID_Continue}]*$': 'Identifier',
    '^[^@]': 'FunctionName',
    '^(?!@([^@]|$))': 'NotReserved',
    '^(?!Surface$)': 'NotSurface',
    '^(?!(VALIDATION_FAILED|UNALLOWED_PARENT|UNALLOWED_CHILD)$)': 'NotValidation',
    '^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(?:\\.(0|[1-9][0-9]*))?(?:-((?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\\+([0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?$': 'Version',
  },
};

const KEYWORDS = new Set(['as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'async', 'await', 'dyn', 'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'typeof', 'unsized', 'virtual', 'yield', 'try', 'gen']);

const words = text => text.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/).filter(Boolean);
/** As `snake`, a name that starts with a digit gets a letter: `1.0` is `V1_0`. */
const pascal = text => (/^\d/.test(text) ? `V${words(text).join('_')}` : words(text).map(word => word[0].toUpperCase() + (word === word.toUpperCase() ? word.slice(1).toLowerCase() : word.slice(1))).join(''));
/** A name that starts with a digit, such as the protocol version `1.0`, gets a `v` in front. */
const snake = text => words(text).map(word => word.toLowerCase()).join('_').replace(/^(?=\d)/, 'v');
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
  const structs = [];
  const ref = name => ({ kind: 'ref', name });

  // A closed object that is a member of a union by constant lets the union's constant be its serde tag.
  const memberOf = new Map();
  const noteUnion = type => {
    if (type.kind !== 'union' || type.by !== 'tag') return;
    for (const { tags: [tag, ...more], type: member } of type.variants) {
      if (member.kind !== 'ref') throw new Error(`a union member that is not a definition has no Rust name (tag ${tag})`);
      if (more.length > 0) continue; // which of its constants it holds is a field of its own
      const known = memberOf.get(member.name);
      if (known !== undefined && (known.tag !== type.tag || known.value !== tag)) throw new Error(`${member.name} is a member of two unions that tag it differently`);
      memberOf.set(member.name, { tag: type.tag, value: tag });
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
      case 'number': helpers.add('Number'); return { name: 'Number', defaults: false }; // written as it was read: 1 stays 1
      case 'array': return { name: `Vec<${rustType(type.items, owner).name}>`, defaults: true };
      case 'object':
        if (model.properties(type).length === 0) {
          if (type.closed) throw new Error(`${owner}: a closed object with no property has no Rust type yet`);
          return { name: `BTreeMap<String, ${type.rest === undefined ? 'Value' : rustType(type.rest, owner).name}>`, defaults: true };
        }
        return structure(owner, undefined, type);
      case 'values': return enumeration(owner, undefined, type);
      case 'union': return union(owner, undefined, type);
      default: throw new Error(`${owner}: no Rust type for kind ${type.kind}`);
    }
  }

  /** A type as part of another by value. One that is still being written holds itself, so it is boxed. */
  const held = type => (type.unfinished ? `Box<${type.name}>` : type.name);

  function declare(name) {
    if (!named.has(name)) {
      const { doc: text, type } = model.definitions.find(definition => definition.name === name);
      named.set(name, { name, defaults: false, unfinished: true }); // a definition that holds itself is not given a default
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
    let methods = '';
    let defaults = true;
    const fields = [];
    const read = []; // the same fields, as they are read
    const names = [];
    if (membership !== undefined) read.push(`            #[serde(rename = ${string(membership.tag)})]\n            tag: String,\n`);
    // The definition's own properties come first, in its order, then the ones it composes.
    const own = new Set(type.properties.map(property => property.name));
    const all = model.properties(type);
    for (const property of [...all.filter(property => own.has(property.name)), ...all.filter(property => !own.has(property.name))]) {
      if (membership?.tag === property.name) continue;
      const field = rustType(property.type, name + pascal(property.name));
      const identifier = KEYWORDS.has(snake(property.name)) ? `r#${snake(property.name)}` : snake(property.name);
      const attributes = camel(snake(property.name)) === property.name ? [] : [`rename = ${string(property.name)}`];
      const reading = [...attributes];
      let rust = held(field);
      if (property.required) {
        const reader = field.any && field.nonNull ? 'non_null' : field.whole ? 'whole' : undefined;
        if (reader !== undefined) { helpers.add(reader); reading.push(`deserialize_with = "${reader}"`); }
        defaults &&= field.defaults;
      } else {
        rust = `Option<${held(field)}>`;
        const reader = field.any && field.nonNull ? 'present_non_null' : field.whole ? 'present_whole' : 'present';
        helpers.add(reader);
        // A null that is data (an open value that allows it) is written; a null that only stands for "absent" never is.
        const absent = field.any && field.nonNull ? 'absent' : 'Option::is_none';
        if (absent === 'absent') helpers.add('absent');
        reading.push('default', `deserialize_with = "${reader}"`);
        attributes.push(`skip_serializing_if = "${absent}"`);
      }
      names.push(identifier);
      read.push(`${reading.length > 0 ? `            #[serde(${reading.join(', ')})]\n` : ''}            ${identifier}: ${rust},\n`);
      fields.push(`${doc(prose(property.doc, `The \`${property.name}\` property`), '    ')}${attributes.length > 0 ? `    #[serde(${attributes.join(', ')})]\n` : ''}    pub ${identifier}: ${rust},\n`);
    }
    if (!type.closed) {
      const rest = type.rest === undefined ? 'Value' : rustType(type.rest, name).name;
      if (all.length === 0) throw new Error(`${name}: an open object that describes nothing is a map`);
      if (all.some(property => snake(property.name) === 'additional')) throw new Error(`${name}: "additional" is the name of the field for the other members`);
      helpers.add('write_additional');
      names.push('additional');
      read.push(`            #[serde(flatten)]\n            additional: BTreeMap<String, ${rest}>,\n`);
      fields.push(`${doc('Members this definition does not describe, kept as they arrived. One under a described name is not written', '    ')}    #[serde(flatten, serialize_with = "${name}::write_additional")]\n    pub additional: BTreeMap<String, ${rest}>,\n`);
      methods = `\nimpl ${name} {\n    fn write_additional<S: Serializer>(additional: &BTreeMap<String, ${rest}>, serializer: S) -> Result<S::Ok, S::Error> {\n        write_additional(additional, &[${all.map(property => string(property.name)).join(', ')}], serializer)\n    }\n}\n`;
    }
    const container = ['rename_all = "camelCase"'];
    if (membership !== undefined) container.push(`tag = ${string(membership.tag)}`, `rename = ${string(membership.value)}`);
    const derives = ['Debug', 'Clone', 'PartialEq', ...(defaults ? ['Default'] : []), 'Serialize'];
    const wrong = membership === undefined ? '' : `        if tag != ${string(membership.value)} {
            return Err(D::Error::custom(${string(`\`${membership.tag}\` must be \`${membership.value}\``)}));
        }
`;
    if (membership !== undefined) helpers.add('Error');
    helpers.add('Object');
    slot.code = `${doc(prose(text, `\`${name}\``))}#[derive(${derives.join(', ')})]\n#[serde(${container.join(', ')})]\npub struct ${name} {\n${fields.join('')}}\n${methods}
impl<'de> Deserialize<'de> for ${name} {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", expecting = ${string(`an object, ${name}`)})]
        struct Read {
${read.join('')}        }
        let Read { ${[...names, ...(membership === undefined ? [] : ['tag'])].join(', ')} } = Read::deserialize(Object(deserializer))?;
${wrong}        Ok(Self { ${names.join(', ')} })
    }
}
`;
    structs.push(name);
    return { name, defaults };
  }

  function enumeration(name, text, type) {
    if (type.values.some(value => typeof value !== 'string')) throw new Error(`${name}: only strings are written as a Rust enumeration`);
    const variants = type.values.map(value => `${doc(`\`${value}\``, '    ')}${type.values.length === 1 ? '    #[default]\n' : ''}    #[serde(rename = ${string(value)})]\n    ${pascal(value)},\n`).join('');
    // Read from a string and from nothing else: what serde derives also takes an object with the value as its one key.
    const reader = (value, last) => `\nimpl<'de> Deserialize<'de> for ${name} {\n    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {\n        let text = String::deserialize(deserializer)?;\n        ${value} text.as_str() {\n${type.values.map(known => `            ${string(known)} => ${last.of(`Self::${pascal(known)}`)},\n`).join('')}            _ => ${last.other},\n        }${last.end}\n    }\n}\n`;
    if (type.values.length === 1) {
      // One allowed value is a constant, not an enumeration that can grow: another value is an error.
      helpers.add('Error');
      items.push({ name, code: `${doc(prose(text, `The one value \`${type.values[0]}\``))}#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize)]\npub enum ${name} {\n${variants}}\n${reader('match', { of: known => `Ok(${known})`, other: `Err(D::Error::custom(${string(`expected \`${type.values[0]}\``)}))`, end: '' })}` });
      return { name, defaults: true };
    }
    items.push({ name, code: `${doc(prose(text, `The values of \`${name}\``))}#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]\n#[non_exhaustive]\npub enum ${name} {\n${variants}${doc('A value this version does not know, kept as it arrived', '    ')}    #[serde(untagged)]\n    Unknown(String),\n}\n${reader('Ok(match', { of: known => known, other: 'Self::Unknown(text)', end: ')' })}` });
    return { name, defaults: false };
  }

  function union(name, text, type) {
    const slot = { name, code: '' };
    items.push(slot);
    const head = `${doc(prose(text, `The forms of \`${name}\``))}#[derive(Debug, Clone, PartialEq, Serialize)]\n#[serde(untagged)]\n`;
    const reader = body => `\nimpl<'de> Deserialize<'de> for ${name} {\n    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {\n${body}    }\n}\n`;
    helpers.add('member');
    if (type.by === 'type') {
      const variants = type.variants.map(variant => {
        const json = model.jsonType(variant.type);
        const chosen = model.resolve(variant.type);
        // The object forms are told apart by the property that is there, and are variants of this union too.
        if (chosen.kind === 'union' && chosen.by === 'key' && variant.type.kind !== 'ref') {
          const { declared, read } = keyed(chosen, name);
          return { json, declared, arm: `Value::Object(object) => ${read('            ')}` };
        }
        const token = { boolean: 'Bool', string: 'String', number: 'Number', array: 'Array', object: 'Object' }[json];
        const rust = held(rustType(variant.type, name + pascal(json)));
        return {
          json,
          declared: [{ variant: pascal(json), rust, text: `${json === 'object' || json === 'array' ? 'An' : 'A'} ${json}` }],
          arm: `value @ Value::${token}(_) => member(value).map(Self::${pascal(json)})`,
        };
      });
      const names = variants.map(variant => variant.json);
      slot.code = `${head}pub enum ${name} {\n${variants.flatMap(variant => variant.declared).map(written).join('')}}\n`
        + reader(`        match Value::deserialize(deserializer)? {\n${variants.map(({ arm }) => `            ${arm},\n`).join('')}            _ => Err(D::Error::custom(${string(`expected ${names.join(' or ')}`)})),\n        }\n`);
      return { name, defaults: false };
    }
    if (type.by === 'key') {
      const { declared, read } = keyed(type, name, true);
      slot.code = `${head}#[non_exhaustive]\n#[allow(clippy::large_enum_variant)] // members are read and written far more often than they are moved\npub enum ${name} {\n${declared.map(written).join('')}}\n`
        + reader(`        let object = Map::deserialize(deserializer)?;\n        ${read('        ')}\n`);
      return { name, defaults: false };
    }
    helpers.add('tagged');
    const variants = type.variants.map(({ tags, type: member }) => ({ tags, variant: tags.length === 1 ? pascal(tags[0]) : without(member.name, name), text: `\`${tags.join('` or `')}\``, rust: held(declare(member.name)) }));
    const otherwise = type.otherwise === undefined
      ? { variant: 'Unknown', text: 'A member this version does not know, kept as it arrived', rust: 'BTreeMap<String, Value>' }
      : { variant: without(type.otherwise.name, name), text: 'Any other', rust: held(declare(type.otherwise.name)) };
    slot.code = `${head}${type.otherwise === undefined ? '#[non_exhaustive]\n' : ''}#[allow(clippy::large_enum_variant)] // members are read and written far more often than they are moved\npub enum ${name} {\n${[...variants, otherwise].map(written).join('')}}\n`
      + reader(`        let (tag, value) = tagged(deserializer, ${string(type.tag)})?;\n        match tag.as_str() {\n${variants.map(variant => `            ${variant.tags.map(string).join(' | ')} => member(value).map(Self::${variant.variant}),\n`).join('')}            _ => member(value).map(Self::${otherwise.variant}),\n        }\n`);
    return { name, defaults: false };
  }

  const written = ({ variant, rust, text }) => `${doc(text, '    ')}    ${variant}(${rust}),\n`;
  /** A member's name less the last words it shares with its union: `CatalogFunctionCall` in `FunctionCall` is `Catalog`. */
  const without = (name, owner) => {
    const [own, shared] = [words(name), words(owner)];
    while (own.length > 1 && own.at(-1) === shared.pop()) own.pop();
    return own.join('');
  };

  /**
   * The variants of a union by key, and the match that reads `object` as one of them.
   * A union that stands alone keeps an object with none of the keys as `Unknown`: a newer
   * message is such an object. One inside a union by JSON type refuses it.
   */
  function keyed(type, owner, alone = false) {
    helpers.add('chosen');
    const declared = type.variants.map(({ key, type: member }) => ({ key, variant: pascal(key), text: `The one with \`${key}\``, rust: held(rustType(member, owner + pascal(key))) }));
    let last = `Err(D::Error::custom(${string(`expected an object with ${declared.map(({ key }) => key).join(' or ')}`)}))`;
    if (type.otherwise !== undefined) {
      declared.push({ variant: 'Object', text: 'Any other object', rust: rustType(type.otherwise, `${owner}Object`).name });
      last = 'member(Value::Object(object)).map(Self::Object)';
    } else if (alone) {
      declared.push({ variant: 'Unknown', text: 'A member this version does not know, kept as it arrived', rust: 'BTreeMap<String, Value>' });
      last = 'member(Value::Object(object)).map(Self::Unknown)';
    }
    const known = declared.filter(({ key }) => key !== undefined);
    const read = indent => `match chosen(&object, &[${known.map(({ key }) => string(key)).join(', ')}])? {\n${known.map(({ key, variant }) => `${indent}    Some(${string(key)}) => member(Value::Object(object)).map(Self::${variant}),\n`).join('')}${indent}    _ => ${last},\n${indent}}`;
    return { declared, read };
  }

  for (const root of roots) declare(root);

  const HELPERS = {
    Object: `/// Reads a struct from an object and from nothing else. What serde derives also takes an array, by position.
struct Object<D>(D);

impl<'de, D: Deserializer<'de>> Deserializer<'de> for Object<D> {
    type Error = D::Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, D::Error> {
        self.0.deserialize_map(visitor)
    }

    forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string bytes byte_buf option unit
        unit_struct newtype_struct seq tuple tuple_struct map struct enum identifier ignored_any
    }
}
`,
    write_additional: `/// Writes the members a definition does not describe. A described name among them is left out, or the object would hold it twice.
fn write_additional<S: Serializer, T: Serialize>(additional: &BTreeMap<String, T>, described: &[&str], serializer: S) -> Result<S::Ok, S::Error> {
    serializer.collect_map(additional.iter().filter(|(name, _)| !described.contains(&name.as_str())))
}
`,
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
    chosen: `/// Which one of the properties that choose a member an object has. Two of them is an error.
fn chosen<E: Error>(object: &Map<String, Value>, keys: &[&'static str]) -> Result<Option<&'static str>, E> {
    let mut present = keys.iter().copied().filter(|key| object.contains_key(*key));
    let first = present.next();
    match present.next() {
        None => Ok(first),
        Some(second) => Err(E::custom(format_args!("\`{}\` and \`{second}\` cannot both be there", first.unwrap_or_default()))),
    }
}
`,
    member: `/// Reads a value as the member a union chose, so an error names that member's own field.
fn member<T: DeserializeOwned, E: Error>(value: Value) -> Result<T, E> {
    T::deserialize(value).map_err(E::custom)
}
`,
  };
  for (const needs of [['present_whole', 'whole'], ['whole', 'Error'], ['non_null', 'Error'], ['present_non_null', 'Error'], ['tagged', 'Error'], ['chosen', 'Error'], ['chosen', 'Map'], ['tagged', 'Map'], ['whole', 'Number'], ['member', 'Error']]) {
    if (helpers.has(needs[0])) helpers.add(needs[1]);
  }
  const de = [...(helpers.has('member') ? ['DeserializeOwned'] : []), ...(helpers.has('Error') ? ['Error'] : []), ...(helpers.has('Object') ? ['Visitor'] : [])];
  const json = [...['Map', 'Number'].filter(name => helpers.has(name)), 'Value'];
  const types = `${header}
use std::collections::BTreeMap;

${de.length > 0 ? `use serde::de::{${de.join(', ')}};\n` : ''}use serde::{${helpers.has('Object') ? 'forward_to_deserialize_any, ' : ''}Deserialize, Deserializer, Serialize${helpers.has('write_additional') ? ', Serializer' : ''}};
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

/// Reads JSON as one type and writes it back.
pub(crate) type Through = fn(Value) -> Result<Value, serde_json::Error>;

/// Every generated struct, by name.
pub(crate) const STRUCTS: &[(&str, Through)] = &[
${structs.map(name => `    (${string(name)}, through::<${name}>),\n`).join('')}];
`;
  return { types, typed };
}

function property(at) {
  return typeof at === 'string' ? `Property::Is(${string(at)})` : `Property::At(${at})`;
}

function row(source, patterns) {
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
    if (!Object.hasOwn(PATTERNS[patterns], source.pattern)) throw new Error(`${patterns} has no matcher for the pattern ${source.pattern}`);
    fields.push(`pattern: Some(Pattern::${PATTERNS[patterns][source.pattern]})`);
  }
  if (source.items !== undefined) fields.push(`items: Some(${source.items})`);
  if (source.minItems !== undefined) fields.push(`min_items: ${source.minItems}`);
  if (source.properties !== undefined) fields.push(`properties: &[${source.properties.map(([name, at]) => `(${string(name)}, ${property(at)})`).join(', ')}]`);
  if (source.required !== undefined) fields.push(`required: ${source.required}`);
  if (source.closed) fields.push('closed: true');
  if (source.some !== undefined) throw new Error('the Rust table has no field for "one of these names is required"');
  if (source.rest !== undefined) fields.push(`rest: Some(${source.rest})`);
  if (source.tag !== undefined) fields.push(`tag: Some(${string(source.tag)})`);
  if (Array.isArray(source.variants?.[0])) fields.push(`members: &[${source.variants.map(([tag, at]) => `(${string(tag)}, ${at})`).join(', ')}]`);
  else if (source.variants !== undefined) fields.push(`by_type: &[${source.variants.join(', ')}]`);
  if (source.otherwise !== undefined) fields.push(`otherwise: Some(${source.otherwise})`);
  return `Node { ${[...fields, '..Node::ANY'].join(', ')} }`;
}

/** `schema.rs`: the check table, the place of each definition in it, and a lookup by name. */
export function emitRustSchema({ nodes, definitions }, { header, standard, patterns }) {
  const namesAt = new Map();
  for (const [name, at] of definitions) namesAt.set(at, [...(namesAt.get(at) ?? []), name]);
  const used = name => nodes.some(source => row(source, patterns).includes(`${name}::`));
  const imports = ['JsonType', 'Node', 'Pattern', 'Property'].filter(name => name === 'Node' || used(name));
  return `${header}
use super::check::{${imports.join(', ')}};

/// ${standard} as a table of check nodes, for [\`check\`](super::check::check).
/// The comment on a row is its place and the definitions it stands for.
pub static SCHEMA: &[Node] = &[
${nodes.map((source, at) => `    /* ${[at, ...(namesAt.get(at) ?? [])].join(' ')} */ ${row(source, patterns)},\n`).join('')}];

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
export function emitRustModule({ header, standard, plural }) {
  return `${header}
//! What the generator writes from the vendored ${standard} ${plural ? 'schemas' : 'schema'}.

pub mod check;
mod pattern;
/// The schema as a table of check nodes for [\`check::check\`], and the place of each definition in it.
#[rustfmt::skip]
pub mod schema;
/// The schema's definitions as serde types: a tolerant reader and a strict writer.
///
/// An object is read from a JSON object only, and an enumeration from a string only.
/// An unknown property is ignored, and an unknown union member or enumeration value is kept in an
/// \`Unknown\` variant. A known property with a wrong value is an error, and so is null for an optional one.
/// An absent optional is left out when written. What a type cannot carry (a closed object, a range, a
/// pattern, a shortest list) is found by [\`check::check\`] with [\`schema::SCHEMA\`].
#[rustfmt::skip]
pub mod types;
`;
}
