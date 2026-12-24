/**
 * JSON Schema to a small model the emitters share.
 *
 * Every keyword is either read here or listed as an annotation. Anything else
 * stops the run with the JSON Pointer to it, so a keyword upstream starts to
 * use is never ignored without a decision.
 *
 * A type in the model is one of:
 *
 * | kind | fields |
 * |---|---|
 * | `any` | `nonNull` |
 * | `boolean`, `string` | `pattern` on a string |
 * | `integer`, `number` | `minimum`, `maximum` |
 * | `values` | `values` (a `const` is a list of one) |
 * | `array` | `items`, `minItems` |
 * | `object` | `bases`, own `properties`, `required` names, `closed`, `some` names of which one is required, `rest` for the type of every other property, `names` for the pattern their names match |
 * | `union` | `by`: `type`, `tag` or `key`, `variants`, and `otherwise` for the member no tag or key chooses |
 * | `ref` | `name` of a definition |
 *
 * A union is chosen by one string property (`by: 'tag'`, the property in `tag`,
 * each variant with its `tags`), by which one of several properties is present
 * (`by: 'key'`, each variant with its `key`), or by JSON type (`by: 'type'`).
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "an unknown keyword stops the run and names where it is"
 */

/** Keywords that describe and never constrain. */
const ANNOTATIONS = ['$schema', '$id', '$anchor', 'title', 'description', 'default', 'contentEncoding'];

/** Where each constraining keyword is allowed. `'*'` is every schema. */
const KEYWORDS = {
  $ref: '*', type: '*', const: '*', enum: '*', oneOf: '*', not: '*',
  pattern: ['string'],
  minimum: ['integer', 'number'], maximum: ['integer', 'number'],
  items: ['array'], minItems: ['array'],
  properties: ['object'], required: ['object'], allOf: ['object'],
  additionalProperties: ['object'], unevaluatedProperties: ['object'],
};
/** Keywords read only for a source that says it is `composed`. */
const COMPOSED_KEYWORDS = {
  allOf: '*', anyOf: ['object'], propertyNames: ['object'], patternProperties: ['object'],
  minProperties: ['object'], maxProperties: ['object'],
};
const TYPES = ['boolean', 'string', 'integer', 'number', 'array', 'object'];
const JSON_SCHEMA = 'https://json-schema.org/draft/2020-12/schema';

export class SchemaError extends Error {
  constructor(pointer, message) {
    super(`${pointer || '#'}: ${message}`);
    this.name = 'SchemaError';
    this.pointer = pointer;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const escape = segment => String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
const unescape = segment => segment.replace(/~1/g, '/').replace(/~0/g, '~');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Equal but for the descriptions. */
const sameShape = (a, b) => {
  const bare = value => JSON.stringify(value, (key, member) => (key === 'doc' ? undefined : member));
  return bare(a) === bare(b);
};

/**
 * Take one constraint out of a schema, in place. The pointer starts with the file it is in.
 * `was` is the constraint as it was when that was decided: a pointer to nothing, or to something else, went stale.
 */
export function leaveOut(schemaOf, pointer, was) {
  const [file, path = ''] = pointer.split('#');
  const steps = path.split('/').slice(1).map(unescape);
  const last = steps.pop();
  const holder = steps.reduce((value, step) => value?.[step], schemaOf(file));
  if (last === undefined || holder?.[last] === undefined) throw new SchemaError(pointer, 'is listed as left out and is not in the schema');
  if (!same(holder[last], was)) throw new SchemaError(pointer, `is listed as left out and has changed: it is now ${JSON.stringify(holder[last])}`);
  if (Array.isArray(holder)) holder[last] = {}; // the entries after it keep their place
  else delete holder[last];
}

/** The first sentence of a description, on one line. */
export function firstSentence(text) {
  if (typeof text !== 'string') return undefined;
  const line = text.replace(/\s+/g, ' ').trim().replace(/^Optional\. /, '');
  const end = line.search(/[.:;](?= [A-Z])|\. *$/);
  return (end === -1 ? line : line.slice(0, end)).replace(/\*\//g, '* /') || undefined;
}

/**
 * Read one schema document, or several that refer to each other.
 *
 * Several are given as `[{ file, schema, root, rename, sections }]`. A reference
 * between them is matched by file name. `root` names the definition the whole
 * document stands for, and `rename` gives some of its `$defs` another name.
 * `sections` are other places that hold definitions:
 * `{ [property]: { suffix, base } }` reads each member as a definition named
 * with the suffix, composed with the base and closed.
 *
 * | Option | Meaning |
 * |---|---|
 * | `composed` | the source composes and closes its schemas in the ways only A2UI's do. Without it they stop the run |
 * | `annotations` | more keywords that only describe |
 * | `formats` | the pattern that a string with this `format` must match. Any other format only describes |
 * | `names` | `{ [pointer]: name }`: an inline schema that becomes a definition |
 * | `unread` | `{ [pointer]: { was, reason } }`: a constraint the model leaves out on purpose, and what it said then |
 * | `enumerations` | `{ [name]: { values, doc } }`: definitions that no schema holds |
 *
 * Returns `{ composed, definitions, type(name), resolve(type), properties(type), jsonType(type) }`: the
 * definitions in file order as `{ name, doc, type, file }`. One from a section also has
 * `section`, its `key` there and its `schema`.
 */
export function readModel(source, options = {}) {
  const { composed = false, names = {}, unread = {}, enumerations = {} } = options;
  const files = new Map((Array.isArray(source) ? source : [{ file: '', schema: source }])
    .map(entry => [entry.file, { ...entry, schema: structuredClone(entry.schema) }]));
  const annotations = new Set([...ANNOTATIONS, ...(options.annotations ?? [])]);
  const keywords = composed ? { ...KEYWORDS, ...COMPOSED_KEYWORDS } : KEYWORDS;

  const fail = (pointer, message) => { throw new SchemaError(pointer, message); };

  // Every definition by where it is, and where each name is.
  const places = new Map();
  const pointers = new Map();
  const definitions = new Map();
  const reading = new Set();
  const place = (pointer, name, file, read, member) => {
    if (pointers.has(name)) fail(pointer, `the name ${name} is taken by ${pointers.get(name)}`);
    pointers.set(name, pointer);
    places.set(pointer, { name, file, read, member });
  };

  for (const [pointer, { was }] of Object.entries(unread)) leaveOut(name => files.get(name)?.schema, pointer, was);
  for (const { file, schema, root, rename = {}, sections = {} } of files.values()) {
    if (!isObject(schema) || (root === undefined && !isObject(schema.$defs))) fail(file && `${file}#`, 'expected a schema with $defs');
    if (root !== undefined) {
      const { $defs: _, ...whole } = schema;
      place(`${file}#`, root, file, pointer => ({ schema: whole, type: read(whole, pointer) }));
    }
    for (const [name, member] of Object.entries(schema.$defs ?? {})) {
      place(`${file}#/$defs/${escape(name)}`, rename[name] ?? name, file, pointer => ({ schema: member, type: read(member, pointer) }));
    }
    for (const [section, { suffix, base }] of Object.entries(sections)) {
      if (!isObject(schema[section])) fail(`${file}#/${section}`, 'expected an object of schemas');
      for (const [name, member] of Object.entries(schema[section])) {
        place(`${file}#/${section}/${escape(name)}`, name[0].toUpperCase() + name.slice(1) + suffix, file, pointer => {
          const type = read(member, pointer);
          if (type.kind !== 'object' || type.closed) fail(pointer, 'expected an open object');
          const closed = { ...type, bases: [base, ...type.bases], closed: true };
          properties(closed, pointer);
          return { schema: member, type: closed };
        }, { section, key: name, schema: member });
      }
    }
  }

  function definition(name) {
    if (definitions.has(name) || name === 'JsonSchema') return definitions.get(name) ?? jsonSchema();
    if (reading.has(name)) return undefined; // a cycle: the caller keeps the reference by name
    reading.add(name);
    const pointer = pointers.get(name);
    const { file, read, member } = places.get(pointer);
    const { schema, type } = read(pointer);
    definitions.set(name, { name, doc: firstSentence(schema.description), type, file, ...member });
    reading.delete(name);
    return definitions.get(name);
  }

  /** Any JSON Schema document. The model knows it is a boolean or an object and no more. */
  function jsonSchema() {
    const open = { kind: 'object', bases: [], properties: [], required: [], closed: false };
    definitions.set('JsonSchema', {
      name: 'JsonSchema',
      doc: 'A JSON Schema document',
      type: { kind: 'union', by: 'type', variants: [{ type: { kind: 'boolean' } }, { type: open }] },
      file: [...files.keys()][0],
    });
    return definitions.get('JsonSchema');
  }

  /** The name of the definition a `$ref` stands for. */
  function target($ref, pointer) {
    if (composed && $ref === JSON_SCHEMA) return 'JsonSchema';
    const [path, fragment = ''] = String($ref).split('#');
    const file = path === '' ? pointer.slice(0, pointer.indexOf('#')) : path.slice(path.lastIndexOf('/') + 1);
    if (!files.has(file) || (!composed && !/^\/\$defs\/[^/~]+$/.test(fragment))) fail(`${pointer}/$ref`, `only "#/$defs/<name>" is read, not ${JSON.stringify($ref)}`);
    const found = places.get(`${file}#${fragment}`);
    if (found === undefined) fail(`${pointer}/$ref`, `$ref names ${JSON.stringify(unescape(fragment.slice(fragment.lastIndexOf('/') + 1)))}, which $defs does not hold`);
    return found.name;
  }

  // A type that needs other definitions to be decided waits until one asks for it, or until all are read.
  const waiting = new Map();
  const later = compute => {
    const type = { kind: 'waiting' };
    waiting.set(type, compute);
    return type;
  };
  function settle(type) {
    if (type.kind !== 'waiting') return type;
    const compute = waiting.get(type);
    if (compute === undefined) fail('#', 'a definition is needed before it is complete: it refers to itself');
    waiting.delete(type);
    return Object.assign(type, compute());
  }

  /** The type a reference stands for, through any chain of references. */
  function resolve(type) {
    let seen = 0;
    while (settle(type).kind === 'ref') {
      const found = definition(type.name);
      if (!found || seen++ > pointers.size) fail(pointers.get(type.name), 'the definition is needed before it is complete: it refers to itself');
      type = found.type;
    }
    return type;
  }

  /** Every property of an object type, its bases' first, with a name declared twice narrowed to both. */
  function properties(type, pointer = '#') {
    const object = resolve(type);
    if (object.kind !== 'object') fail(pointer, 'only an object has properties');
    const merged = new Map();
    for (const base of object.bases) {
      for (const property of properties({ kind: 'ref', name: base }, pointer)) merged.set(property.name, property);
    }
    for (const property of object.properties) {
      const inherited = merged.get(property.name);
      merged.set(property.name, inherited === undefined ? { ...property, required: false } : {
        ...inherited,
        doc: property.doc ?? inherited.doc,
        type: narrow(inherited.type, property.type, `${pointer}/properties/${escape(property.name)}`),
      });
    }
    for (const name of object.required) {
      const property = merged.get(name);
      if (property === undefined) fail(`${pointer}/required`, `${JSON.stringify(name)} is required and not described`);
      merged.set(name, { ...property, required: true });
    }
    return [...merged.values()];
  }

  /** The one type that satisfies both, for the cases the schemas use. */
  function narrow(a, b, pointer) {
    return both(a, b, pointer) ?? fail(pointer, `cannot combine ${resolve(a).kind} with ${resolve(b).kind}`);
  }

  /** As `narrow`, or undefined when no value satisfies both. */
  function both(a, b, pointer) {
    if (same(a, b)) return b;
    const [left, right] = [resolve(a), resolve(b)];
    if (left.kind === 'any' && right.kind === 'any') return { kind: 'any', nonNull: left.nonNull || right.nonNull };
    if (left.kind === 'any') return b;
    if (right.kind === 'any') return a;
    if (left.kind === 'values' && right.kind === 'values') {
      if (right.values.every(value => left.values.includes(value))) return b;
      return left.values.every(value => right.values.includes(value)) ? a : undefined;
    }
    for (const [one, other, kept] of [[left, right, b], [right, left, a]]) {
      if (one.kind !== 'string') continue;
      if (other.kind === 'string' && (one.pattern === undefined || one.pattern === other.pattern)) return kept;
      if (other.kind === 'values' && other.values.every(value => typeof value === 'string')) {
        const fits = other.values.filter(value => one.pattern === undefined || new RegExp(one.pattern, 'u').test(value));
        if (fits.length === other.values.length) return kept;
        if (fits.length === 0) return undefined;
      }
    }
    if (composed && left.kind === 'union') return bothUnion(left, b, pointer);
    if (composed && right.kind === 'union') return bothUnion(right, a, pointer);
    if (composed && left.kind === 'object' && right.kind === 'object') return bothObjects(a, b, pointer);
    return fail(pointer, `cannot combine ${left.kind} with ${right.kind}`);
  }

  /** A union and another type: the members that can satisfy it, each narrowed by it. */
  function bothUnion(union, other, pointer) {
    if (union.by === 'type') {
      const wanted = jsonType(other);
      const member = union.variants.find(variant => jsonType(variant.type) === wanted);
      return member && both(member.type, other, pointer);
    }
    const variants = union.variants.flatMap(variant => {
      const type = both(variant.type, other, pointer);
      return type === undefined ? [] : [{ ...variant, type }];
    });
    const otherwise = union.otherwise && both(union.otherwise, other, pointer);
    if (variants.length === 0) return otherwise;
    return { ...union, variants, ...(otherwise === undefined ? {} : { otherwise }) };
  }

  /** Two objects as one. A closed one forbids what it does not describe, so the other's property goes. */
  function bothObjects(a, b, pointer) {
    const sides = [a, b].map(type => {
      const { bases, required, closed, rest, names, some, without } = resolve(type);
      if (rest !== undefined || names !== undefined || some !== undefined || without !== undefined) fail(pointer, 'only plain objects are combined');
      const inherited = bases.flatMap(base => properties({ kind: 'ref', name: base }));
      return {
        type,
        closed,
        described: new Map(properties({ ...resolve(type), required: [] }, pointer).map(property => [property.name, property])),
        required: new Set([...inherited.filter(property => property.required).map(property => property.name), ...required]),
      };
    });
    const [left, right] = sides;
    const required = new Set([...left.required, ...right.required]);
    const kept = new Map();
    for (const name of new Set([...left.described.keys(), ...right.described.keys(), ...required])) {
      const [one, other] = [left.described.get(name), right.described.get(name)];
      const type = one && other ? both(one.type, other.type, pointer) : (one ?? other)?.type;
      const forbidden = sides.some(side => side.closed && !side.described.has(name));
      if (type !== undefined && !forbidden) kept.set(name, { name, doc: other?.doc ?? one?.doc, type });
      else if (required.has(name)) return undefined;
      else if (!forbidden) fail(pointer, `the two descriptions of ${JSON.stringify(name)} have no value in common`);
    }
    // One of the two may already say it all. Then its name is kept.
    const closed = left.closed || right.closed;
    const says = side => side.closed === closed && same([...side.required].sort(), [...required].sort()) && side.described.size === kept.size
      && [...kept.values()].every(({ name, type }) => sameShape(side.described.get(name)?.type, type));
    return sides.find(says)?.type ?? { kind: 'object', bases: [], properties: [...kept.values()], required: [...required], closed };
  }

  /** The JSON type a value of this type always has, or undefined when it can have several. */
  function jsonType(type) {
    const resolved = resolve(type);
    if (resolved.kind === 'values') {
      const types = new Set(resolved.values.map(value => (value === null ? 'null' : typeof value)));
      return types.size === 1 ? [...types][0] : undefined;
    }
    if (resolved.kind === 'union') return resolved.by === 'type' ? undefined : 'object';
    return resolved.kind === 'any' ? undefined : resolved.kind === 'integer' ? 'number' : resolved.kind;
  }

  /** Read a schema. One with a name of its own becomes a definition, and the reference to it is returned. */
  function read(schema, pointer) {
    const name = Object.hasOwn(names, pointer) ? names[pointer] : undefined;
    if (name === undefined) return readHere(schema, pointer);
    named.add(pointer);
    return define(name, pointer, schema?.description, readHere(schema, pointer));
  }
  const named = new Set();
  const repeated = [];
  function define(name, pointer, description, type) {
    const reference = { kind: 'ref', name };
    if (definitions.has(name)) repeated.push({ pointer, name, type });
    else {
      if (pointers.has(name)) fail(pointer, `the name ${name} is taken by ${pointers.get(name)}`);
      pointers.set(name, pointer);
      definitions.set(name, { name, doc: firstSentence(description), type, file: pointer.slice(0, pointer.indexOf('#')) });
    }
    return reference;
  }

  function readHere(schema, pointer) {
    if (!isObject(schema)) fail(pointer, 'expected a schema object');
    for (const keyword of Object.keys(schema)) {
      if (!annotations.has(keyword) && !Object.hasOwn(keywords, keyword)) fail(`${pointer}/${escape(keyword)}`, `unknown keyword ${JSON.stringify(keyword)}`);
    }
    const has = keyword => Object.hasOwn(schema, keyword);
    const only = (...allowed) => {
      for (const keyword of Object.keys(schema)) {
        if (!annotations.has(keyword) && !allowed.includes(keyword)) fail(`${pointer}/${escape(keyword)}`, `${JSON.stringify(keyword)} is not read beside ${JSON.stringify(allowed[0])}`);
      }
    };

    if (composed && has('allOf') && !has('unevaluatedProperties') && !has('properties')) {
      only('allOf', 'type');
      return all(schema, pointer);
    }
    if (composed && has('oneOf') && (has('properties') || has('required'))) return exclusive(schema, pointer);

    let nonNull = false;
    let refused; // a pattern, for the values "not" names on a string
    if (has('not') && !(composed && (schema.type === 'string' || schema.type === 'object'))) {
      if (!same(schema.not, { type: 'null' })) fail(`${pointer}/not`, 'only {"type":"null"} is read under "not"');
      nonNull = true;
    } else if (has('not') && schema.type === 'string') refused = noneOf(schema.not, `${pointer}/not`);

    if (has('$ref')) {
      const name = target(schema.$ref, pointer);
      if (name === 'JsonSchema' && schema.type === 'object') {
        only('$ref', 'type');
        return definition(name).type.variants[1].type;
      }
      only('$ref', 'not');
      definition(name);
      const reference = { kind: 'ref', name, ...(schema['x-a2ui-url-context'] === undefined ? {} : { urlContext: schema['x-a2ui-url-context'] }) };
      return nonNull ? narrow(reference, { kind: 'any', nonNull }, pointer) : reference;
    }

    if (has('oneOf')) {
      only('oneOf', ...(composed && schema.type === 'object' ? ['type'] : []));
      return union(schema.oneOf, `${pointer}/oneOf`);
    }

    if (has('const') || has('enum')) {
      only(has('const') ? 'const' : 'enum', 'type');
      const values = has('const') ? [schema.const] : schema.enum;
      if (!Array.isArray(values) || values.length === 0) fail(`${pointer}/enum`, 'expected a list of values');
      for (const value of values) {
        if (!['string', 'number', 'boolean'].includes(typeof value)) fail(pointer, 'only strings, numbers and booleans are read as allowed values');
        if (has('type') && typeof value !== (schema.type === 'integer' ? 'number' : schema.type)) fail(`${pointer}/type`, `${JSON.stringify(value)} is not of type ${schema.type}`);
      }
      return { kind: 'values', values };
    }

    if (!has('type')) {
      only('not');
      return { kind: 'any', nonNull };
    }
    const kind = schema.type;
    if (!TYPES.includes(kind)) fail(`${pointer}/type`, `type ${JSON.stringify(kind)} is not read`);
    if (nonNull) fail(`${pointer}/not`, '"not" is only read on a schema with no type');
    for (const keyword of Object.keys(schema)) {
      const where = keywords[keyword];
      if (where !== undefined && where !== '*' && !where.includes(kind)) fail(`${pointer}/${escape(keyword)}`, `${JSON.stringify(keyword)} is not read on type ${kind}`);
    }

    if (kind === 'string') {
      if (refused !== undefined) only('not', 'type');
      const pattern = refused ?? schema.pattern ?? options.formats?.[schema.format];
      if (pattern === undefined) return { kind };
      try {
        new RegExp(pattern, 'u');
      } catch (error) {
        fail(`${pointer}/pattern`, error.message);
      }
      return { kind, pattern };
    }
    if (kind === 'integer' || kind === 'number') {
      const type = { kind };
      for (const bound of ['minimum', 'maximum']) {
        if (!has(bound)) continue;
        if (typeof schema[bound] !== 'number') fail(`${pointer}/${bound}`, 'expected a number');
        type[bound] = schema[bound];
      }
      return type;
    }
    if (kind === 'array') {
      const type = { kind, items: has('items') ? read(schema.items, `${pointer}/items`) : { kind: 'any', nonNull: false } };
      if (has('minItems')) {
        if (!Number.isInteger(schema.minItems) || schema.minItems < 0) fail(`${pointer}/minItems`, 'expected a whole number');
        type.minItems = schema.minItems;
      }
      return type;
    }
    if (kind === 'object') return object(schema, pointer);
    return { kind };
  }

  /** The pattern of the strings a "not" lets through: `{const}`, `{enum}` or `{pattern}` turned round. */
  function noneOf(not, pointer) {
    const keyword = isObject(not) && Object.keys(not).length === 1 ? Object.keys(not)[0] : undefined;
    const values = keyword === 'const' ? [not.const] : keyword === 'enum' ? not.enum : undefined;
    if (values?.every(value => /^\w+$/.test(value))) return `^(?!${values.length === 1 ? values[0] : `(${values.join('|')})`}$)`;
    if (keyword === 'pattern' && not.pattern.startsWith('^')) return `^(?!${not.pattern.slice(1)})`;
    return fail(pointer, 'only plain names or one pattern from the start are read under "not" here');
  }

  /** An `allOf` on its own: what satisfies every part. */
  function all(schema, pointer) {
    if (!Array.isArray(schema.allOf) || schema.allOf.length === 0) fail(`${pointer}/allOf`, 'expected a list of schemas');
    const requires = required => ({ kind: 'object', bases: [], properties: [], required, closed: false });
    // A part that only requires a property describes nothing of its own.
    const parts = schema.allOf.map((entry, index) => (isObject(entry) && same(Object.keys(entry), ['required']) ? requires(entry.required) : read(entry, `${pointer}/allOf/${index}`)));
    const plain = parts.every(part => part.kind === 'object' || (part.kind === 'ref' && resolve(part).kind === 'object'));
    if (plain) return object({ type: 'object', allOf: schema.allOf }, pointer, parts);
    if (schema.type === 'object') parts.push(requires([]));
    return later(() => parts.reduce((left, right, index) => both(left, right, `${pointer}/allOf/${index}`)
      ?? fail(`${pointer}/allOf/${index}`, 'no value satisfies this part and the ones before it')));
  }

  function object(schema, pointer, parts) {
    if (Object.hasOwn(schema, 'allOf') && !Array.isArray(schema.allOf)) fail(`${pointer}/allOf`, 'expected a list of schemas');
    if (Object.hasOwn(schema, 'properties') && !isObject(schema.properties)) fail(`${pointer}/properties`, 'expected an object of schemas');
    const inline = { properties: [], required: [] };
    const bases = (parts ?? (schema.allOf ?? []).map((entry, index) => read(entry, `${pointer}/allOf/${index}`))).flatMap((base, index) => {
      const at = `${pointer}/allOf/${index}`;
      if (composed && base.kind === 'any') return [];
      if (composed && base.kind === 'object' && base.bases.length === 0 && !base.closed) {
        if (['rest', 'names', 'some', 'without'].some(rule => base[rule] !== undefined)) fail(at, 'only properties and required names are read in a part of an "allOf"');
        inline.properties.push(...base.properties);
        inline.required.push(...base.required);
        return [];
      }
      if (base.kind !== 'ref' || resolve(base).kind !== 'object') fail(at, 'only a reference to an object definition is read under "allOf"');
      if (resolve(base).closed) fail(at, 'a closed object cannot be composed into another');
      return [base.name];
    });
    for (const keyword of ['additionalProperties', 'unevaluatedProperties']) {
      if (Object.hasOwn(schema, keyword) && typeof schema[keyword] !== 'boolean' && !(composed && keyword === 'additionalProperties')) fail(`${pointer}/${keyword}`, 'only true or false is read');
    }
    if (schema.additionalProperties === false && !composed) fail(`${pointer}/additionalProperties`, 'false is not read here: this source closes an object with "unevaluatedProperties"');
    if (schema.additionalProperties === false && bases.length > 0) fail(`${pointer}/additionalProperties`, 'false does not see the properties an "allOf" adds');
    if (schema.unevaluatedProperties === true) fail(`${pointer}/unevaluatedProperties`, 'only false is read');
    const required = schema.required ?? [];
    if (!Array.isArray(required) || required.some(name => typeof name !== 'string')) fail(`${pointer}/required`, 'expected a list of names');
    const own = Object.entries(schema.properties ?? {}).map(([name, property]) => ({
      name,
      doc: firstSentence(property.description),
      type: read(property, `${pointer}/properties/${escape(name)}`),
    }));
    const type = {
      kind: 'object', bases, properties: [...inline.properties, ...own], required: [...inline.required, ...required],
      closed: schema.unevaluatedProperties === false || schema.additionalProperties === false,
    };
    if (isObject(schema.additionalProperties)) type.rest = read(schema.additionalProperties, `${pointer}/additionalProperties`);
    restrict(type, schema, pointer);
    properties(type, pointer); // every base combines, and every required name is described
    return type;
  }

  /** What only a composed source says about an object: its names, and names of which one is required. */
  function restrict(type, schema, pointer) {
    for (const keyword of ['minProperties', 'maxProperties']) {
      if (Object.hasOwn(schema, keyword)) fail(`${pointer}/${keyword}`, 'is only read beside a "oneOf" that requires one property of several');
    }
    if (schema.propertyNames !== undefined || schema.patternProperties !== undefined) {
      if (type.properties.length > 0 || type.bases.length > 0) fail(pointer, 'a rule for names is only read on an object that describes no property');
    }
    if (schema.propertyNames !== undefined) {
      if (!same(Object.keys(schema.propertyNames), ['not'])) fail(`${pointer}/propertyNames`, 'only "not" is read here');
      type.names = noneOf(schema.propertyNames.not, `${pointer}/propertyNames/not`);
    }
    if (schema.patternProperties !== undefined) {
      const entries = Object.entries(schema.patternProperties);
      if (entries.length !== 1 || !same(entries[0][1], {}) || schema.additionalProperties !== false) fail(`${pointer}/patternProperties`, 'only one pattern for every name, with any value, is read');
      type.names = entries[0][0];
      type.closed = false; // the pattern says which names are allowed
    }
    if (schema.anyOf !== undefined) {
      if (schema.anyOf.some(entry => !same(Object.keys(entry), ['required']) || entry.required.length !== 1)) fail(`${pointer}/anyOf`, 'only a list of single required names is read');
      type.some = schema.anyOf.map(entry => entry.required[0]);
    }
    if (schema.not !== undefined) {
      const absent = same(Object.keys(schema.not), ['anyOf']) && Array.isArray(schema.not.anyOf) ? schema.not.anyOf.map(entry => (same(Object.keys(entry), ['required']) && entry.required.length === 1 ? entry.required[0] : undefined)) : undefined;
      if (absent === undefined || absent.includes(undefined)) fail(`${pointer}/not`, 'only a list of names that must be absent is read here');
      type.without = absent;
    }
  }

  /**
   * An object whose `oneOf` only says which one of several properties is there.
   * It becomes a union by key of the same object, once with each.
   */
  function exclusive(schema, pointer) {
    const { oneOf, minProperties, maxProperties, ...rest } = schema;
    const branches = oneOf.map((branch, index) => {
      const at = `${pointer}/oneOf/${index}`;
      const { required, not, ...others } = isObject(branch) ? branch : {};
      if (!Array.isArray(required) || Object.keys(others).length > 0) fail(at, 'only required names are read beside "properties"');
      const own = required.filter(name => oneOf.every((other, position) => position === index || !other.required?.includes(name)));
      if (own.length !== 1) fail(at, 'does not require one property that the others leave out');
      return { at, key: own[0], required, not };
    });
    const keys = branches.map(branch => branch.key);
    for (const { at, key, not } of branches) {
      if (not !== undefined && !same(not, { required: keys.filter(other => other !== key) })) fail(`${at}/not`, 'only the other branch\'s property is read here');
    }
    const whole = object(rest, pointer);
    const variants = branches.map(({ at, key, required }) => {
      const type = {
        ...whole,
        properties: whole.properties.filter(property => property.name === key || !keys.includes(property.name)),
        required: [...new Set([...whole.required, ...required])],
      };
      properties(type, at);
      if (minProperties !== undefined || maxProperties !== undefined) {
        // Exactly as many properties as are required: no other can be there.
        if (minProperties !== maxProperties || type.required.length !== maxProperties) fail(`${pointer}/maxProperties`, 'is not the number of properties each branch requires');
        type.closed = true;
      }
      if (names[at] === undefined) return { key, type };
      named.add(at);
      return { key, type: define(names[at], at, whole.properties.find(property => property.name === key).doc, type) };
    });
    return { kind: 'union', by: 'key', variants };
  }

  /** A `oneOf` must be decidable from the value: by one constant property, by which property is there, or by JSON type. */
  function union(entries, pointer) {
    if (!Array.isArray(entries) || entries.length < 2) fail(pointer, 'expected two or more schemas');
    const variants = entries.map((entry, index) => read(entry, `${pointer}/${index}`));
    return later(() => decide(variants, pointer));
  }

  function decide(variants, pointer) {
    if (variants.every(variant => jsonType(variant) === 'object')) {
      return byTag(variants, pointer) ?? (composed ? byKey(variants) : undefined)
        ?? fail(pointer, 'the object variants share no required property with a different constant in each');
    }
    const types = variants.map(jsonType);
    const objects = variants.filter((_, index) => types[index] === 'object');
    if (composed && objects.length > 1) {
      const first = types.indexOf('object');
      const chosen = decide(objects, pointer);
      return decide(variants.flatMap((variant, index) => (types[index] !== 'object' ? [variant] : index === first ? [chosen] : [])), pointer);
    }
    if (types.some(type => type === undefined) || new Set(types).size !== types.length) {
      fail(pointer, 'the variants are told apart neither by one constant property nor by JSON type');
    }
    return { kind: 'union', by: 'type', variants: variants.map(type => ({ type })) };
  }

  /** The objects a variant can be: itself, or the members of the union it is. */
  function members(variant) {
    const type = resolve(variant);
    if (type.kind !== 'union') return [variant];
    return [...type.variants.map(member => member.type), ...(type.otherwise ? [type.otherwise] : [])].flatMap(members);
  }

  function byTag(variants, pointer) {
    // The constants a property can have in a variant, or 'any' when it is required to be some other string.
    const constants = (variant, name) => {
      const found = members(variant).map(member => {
        const property = properties(member, pointer).find(candidate => candidate.name === name && candidate.required);
        const type = property && resolve(property.type);
        if (type?.kind === 'values' && type.values.every(value => typeof value === 'string') && (composed || type.values.length === 1)) return type.values;
        return composed && type?.kind === 'string' ? 'any' : undefined;
      });
      return found.every(value => same(value, found[0])) ? found[0] : undefined;
    };
    for (const { name } of properties(members(variants[0])[0], pointer)) {
      const found = variants.map(variant => constants(variant, name));
      const tags = found.filter(Array.isArray).flat();
      if (found.includes(undefined) || tags.length === 0 || new Set(tags).size !== tags.length || found.filter(value => value === 'any').length > 1) continue;
      const otherwise = variants[found.indexOf('any')];
      // The variant for every other string must not also take one of the constants.
      if (otherwise !== undefined && members(otherwise).some(member => tags.some(tag => new RegExp(resolve(properties(member).find(property => property.name === name).type).pattern ?? '', 'u').test(tag)))) continue;
      return {
        kind: 'union', by: 'tag', tag: name,
        variants: variants.flatMap((type, index) => (found[index] === 'any' ? [] : [{ tags: found[index], type }])),
        ...(otherwise === undefined ? {} : { otherwise }),
      };
    }
    return undefined;
  }

  function byKey(variants) {
    const described = variants.map(variant => members(variant).map(member => properties(member)));
    const chosen = variants.map((variant, index) => {
      const required = described[index].map(list => list.filter(property => property.required).map(property => property.name));
      return required[0].find(name => required.every(list => list.includes(name))
        && described.every((other, position) => position === index || other.every(list => list.every(property => property.name !== name))));
    });
    const keys = chosen.filter(key => key !== undefined);
    const open = variants.filter((_, index) => chosen[index] === undefined);
    // At most one variant has no property of its own, and then it says that the others' are absent.
    if (keys.length === 0 || open.length > 1 || open.some(variant => !same(resolve(variant).without, keys))) return undefined;
    if (variants.some((variant, index) => chosen[index] !== undefined && members(variant).some(member => !resolve(member).closed))) return undefined;
    const result = { kind: 'union', by: 'key', variants: variants.flatMap((type, index) => (chosen[index] === undefined ? [] : [{ key: chosen[index], type }])) };
    if (open.length > 0) {
      const { without: _, ...otherwise } = resolve(open[0]);
      result.otherwise = otherwise;
    }
    return result;
  }

  for (const { file, schema, root, sections = {} } of files.values()) {
    if (root === undefined) {
      for (const keyword of Object.keys(schema)) {
        if (!annotations.has(keyword) && keyword !== '$defs' && keyword !== '$ref' && !Object.hasOwn(sections, keyword)) fail(`${file}#/${escape(keyword)}`, `unknown keyword ${JSON.stringify(keyword)} at the root`);
      }
      // The root only says which definition a whole document is; it must still name one.
      if (Object.hasOwn(schema, '$ref')) read({ $ref: schema.$ref }, `${file}#`);
    }
  }
  for (const { name } of places.values()) definition(name);
  while (waiting.size > 0) settle(waiting.keys().next().value);
  for (const pointer of Object.keys(names)) if (!named.has(pointer)) fail(pointer, 'is given a name and is not in the schema');
  for (const { pointer, name, type } of repeated) {
    if (!sameShape(type, definitions.get(name).type)) fail(pointer, `is named ${name}, which has another shape at ${pointers.get(name)}`);
  }
  for (const [name, { values, doc }] of Object.entries(enumerations)) definitions.set(name, { name, doc, type: { kind: 'values', values }, file: '' });

  // File order: each definition, then the inline schemas in it that have a name.
  const inside = new Map();
  for (const [name, at] of [...pointers].sort(([, x], [, y]) => (x < y ? -1 : 1))) {
    if (places.has(at)) continue;
    const owner = [...places.keys()].filter(pointer => at.startsWith(`${pointer}/`)).sort((x, y) => y.length - x.length)[0];
    inside.set(owner, [...(inside.get(owner) ?? []), name]);
  }
  const order = new Set([...[...places].flatMap(([pointer, { name }]) => [name, ...(inside.get(pointer) ?? [])]), ...definitions.keys()]);
  return {
    composed,
    definitions: [...order].map(name => definitions.get(name)),
    type: name => definitions.get(name)?.type,
    resolve,
    properties,
    jsonType,
  };
}
