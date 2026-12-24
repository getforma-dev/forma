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
 * | `object` | `bases`, own `properties`, `required` names, `closed` |
 * | `union` | `tag` and `variants` by constant, or `variants` by JSON type |
 * | `ref` | `name` of a definition |
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "an unknown keyword stops the run and names where it is"
 */

/** Keywords that describe and never constrain. */
const ANNOTATIONS = new Set(['$schema', '$id', '$anchor', 'title', 'description', 'default', 'contentEncoding']);

/** Where each constraining keyword is allowed. `'*'` is every schema. */
const KEYWORDS = {
  $ref: '*', type: '*', const: '*', enum: '*', oneOf: '*', not: '*',
  pattern: ['string'],
  minimum: ['integer', 'number'], maximum: ['integer', 'number'],
  items: ['array'], minItems: ['array'],
  properties: ['object'], required: ['object'], allOf: ['object'],
  additionalProperties: ['object'], unevaluatedProperties: ['object'],
};
const TYPES = ['boolean', 'string', 'integer', 'number', 'array', 'object'];

export class SchemaError extends Error {
  constructor(pointer, message) {
    super(`${pointer || '#'}: ${message}`);
    this.name = 'SchemaError';
    this.pointer = pointer;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const escape = segment => String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The first sentence of a description, on one line. */
export function firstSentence(text) {
  if (typeof text !== 'string') return undefined;
  const line = text.replace(/\s+/g, ' ').trim();
  const end = line.search(/[.:;](?= [A-Z])|\. *$/);
  return (end === -1 ? line : line.slice(0, end)).replace(/\*\//g, '* /') || undefined;
}

/**
 * Read one schema document.
 * Returns `{ definitions, type(name), properties(type), jsonType(type) }`: the
 * definitions in file order as `{ name, doc, type }`.
 */
export function readModel(document) {
  if (!isObject(document) || !isObject(document.$defs)) throw new SchemaError('', 'expected a schema with $defs');
  const definitions = new Map();
  const reading = new Set();

  const fail = (pointer, message) => { throw new SchemaError(pointer, message); };

  function definition(name, from) {
    if (!Object.hasOwn(document.$defs, name)) fail(from, `$ref names ${JSON.stringify(name)}, which $defs does not hold`);
    if (!definitions.has(name)) {
      if (reading.has(name)) return undefined; // a cycle: the caller keeps the reference by name
      reading.add(name);
      const schema = document.$defs[name];
      const type = read(schema, `#/$defs/${escape(name)}`);
      definitions.set(name, { name, doc: firstSentence(schema.description), type });
      reading.delete(name);
    }
    return definitions.get(name);
  }

  /** The type a reference stands for, through any chain of references. */
  function resolve(type) {
    let seen = 0;
    while (type.kind === 'ref') {
      const target = definition(type.name, '#');
      if (!target || seen++ > definitions.size) fail(`#/$defs/${escape(type.name)}`, 'the definition is needed before it is complete: it refers to itself');
      type = target.type;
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
    if (same(a, b)) return b;
    const [left, right] = [resolve(a), resolve(b)];
    if (left.kind === 'any' && right.kind === 'any') return { kind: 'any', nonNull: left.nonNull || right.nonNull };
    if (left.kind === 'any') return b;
    if (right.kind === 'any') return a;
    const strings = type => type.kind === 'string' && type.pattern === undefined;
    const allStrings = type => type.kind === 'values' && type.values.every(value => typeof value === 'string');
    if (strings(left) && allStrings(right)) return b;
    if (allStrings(left) && strings(right)) return a;
    if (left.kind === 'values' && right.kind === 'values') {
      if (right.values.every(value => left.values.includes(value))) return b;
      if (left.values.every(value => right.values.includes(value))) return a;
    }
    return fail(pointer, `cannot combine ${left.kind} with ${right.kind}`);
  }

  /** The JSON type a value of this type always has, or undefined when it can have several. */
  function jsonType(type) {
    const resolved = resolve(type);
    if (resolved.kind === 'values') {
      const types = new Set(resolved.values.map(value => (value === null ? 'null' : typeof value)));
      return types.size === 1 ? [...types][0] : undefined;
    }
    if (resolved.kind === 'union') return resolved.tag === undefined ? undefined : 'object';
    return resolved.kind === 'any' ? undefined : resolved.kind === 'integer' ? 'number' : resolved.kind;
  }

  function read(schema, pointer) {
    if (!isObject(schema)) fail(pointer, 'expected a schema object');
    for (const keyword of Object.keys(schema)) {
      if (!ANNOTATIONS.has(keyword) && !Object.hasOwn(KEYWORDS, keyword)) fail(`${pointer}/${escape(keyword)}`, `unknown keyword ${JSON.stringify(keyword)}`);
    }
    const has = keyword => Object.hasOwn(schema, keyword);
    const only = (...allowed) => {
      for (const keyword of Object.keys(schema)) {
        if (!ANNOTATIONS.has(keyword) && !allowed.includes(keyword)) fail(`${pointer}/${escape(keyword)}`, `${JSON.stringify(keyword)} is not read beside ${JSON.stringify(allowed[0])}`);
      }
    };

    let nonNull = false;
    if (has('not')) {
      if (!same(schema.not, { type: 'null' })) fail(`${pointer}/not`, 'only {"type":"null"} is read under "not"');
      nonNull = true;
    }

    if (has('$ref')) {
      only('$ref', 'not');
      const match = /^#\/\$defs\/([^/~]+)$/.exec(schema.$ref);
      if (!match) fail(`${pointer}/$ref`, `only "#/$defs/<name>" is read, not ${JSON.stringify(schema.$ref)}`);
      definition(match[1], `${pointer}/$ref`);
      const reference = { kind: 'ref', name: match[1] };
      return nonNull ? narrow(reference, { kind: 'any', nonNull }, pointer) : reference;
    }

    if (has('oneOf')) {
      only('oneOf');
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
      const where = KEYWORDS[keyword];
      if (where !== undefined && where !== '*' && !where.includes(kind)) fail(`${pointer}/${escape(keyword)}`, `${JSON.stringify(keyword)} is not read on type ${kind}`);
    }

    if (kind === 'string') {
      if (!has('pattern')) return { kind };
      try {
        new RegExp(schema.pattern, 'u');
      } catch (error) {
        fail(`${pointer}/pattern`, error.message);
      }
      return { kind, pattern: schema.pattern };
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

  function object(schema, pointer) {
    if (Object.hasOwn(schema, 'allOf') && !Array.isArray(schema.allOf)) fail(`${pointer}/allOf`, 'expected a list of schemas');
    if (Object.hasOwn(schema, 'properties') && !isObject(schema.properties)) fail(`${pointer}/properties`, 'expected an object of schemas');
    const bases = (schema.allOf ?? []).map((entry, index) => {
      const at = `${pointer}/allOf/${index}`;
      const base = read(entry, at);
      if (base.kind !== 'ref' || resolve(base).kind !== 'object') fail(at, 'only a reference to an object definition is read under "allOf"');
      if (resolve(base).closed) fail(at, 'a closed object cannot be composed into another');
      return base.name;
    });
    for (const keyword of ['additionalProperties', 'unevaluatedProperties']) {
      if (Object.hasOwn(schema, keyword) && typeof schema[keyword] !== 'boolean') fail(`${pointer}/${keyword}`, 'only true or false is read');
    }
    if (schema.additionalProperties === false) fail(`${pointer}/additionalProperties`, 'false is not read yet: the schemas read so far close an object with "unevaluatedProperties"');
    if (schema.unevaluatedProperties === true) fail(`${pointer}/unevaluatedProperties`, 'only false is read');
    const required = schema.required ?? [];
    if (!Array.isArray(required) || required.some(name => typeof name !== 'string')) fail(`${pointer}/required`, 'expected a list of names');
    const own = Object.entries(schema.properties ?? {}).map(([name, property]) => ({
      name,
      doc: firstSentence(property.description),
      type: read(property, `${pointer}/properties/${escape(name)}`),
    }));
    const type = { kind: 'object', bases, properties: own, required, closed: schema.unevaluatedProperties === false };
    properties(type, pointer); // every base combines, and every required name is described
    return type;
  }

  /** A `oneOf` must be decidable from the value: by one constant property, or by JSON type. */
  function union(entries, pointer) {
    if (!Array.isArray(entries) || entries.length < 2) fail(pointer, 'expected two or more schemas');
    const variants = entries.map((entry, index) => read(entry, `${pointer}/${index}`));
    if (variants.every(variant => resolve(variant).kind === 'object')) {
      const constants = variant => new Map(properties(variant, pointer)
        .filter(property => property.required && resolve(property.type).kind === 'values' && resolve(property.type).values.length === 1 && typeof resolve(property.type).values[0] === 'string')
        .map(property => [property.name, resolve(property.type).values[0]]));
      const candidates = variants.map(constants);
      for (const tag of candidates[0].keys()) {
        const tags = candidates.map(candidate => candidate.get(tag));
        if (tags.every(value => value !== undefined) && new Set(tags).size === tags.length) {
          return { kind: 'union', tag, variants: variants.map((type, index) => ({ tag: tags[index], type })) };
        }
      }
      fail(pointer, 'the object variants share no required property with a different constant in each');
    }
    const types = variants.map(jsonType);
    if (types.some(type => type === undefined) || new Set(types).size !== types.length) {
      fail(pointer, 'the variants are told apart neither by one constant property nor by JSON type');
    }
    return { kind: 'union', variants: variants.map(type => ({ type })) };
  }

  for (const keyword of Object.keys(document)) {
    if (!ANNOTATIONS.has(keyword) && keyword !== '$defs' && keyword !== '$ref') fail(`#/${escape(keyword)}`, `unknown keyword ${JSON.stringify(keyword)} at the root`);
  }
  // The root only says which definition a whole document is; it must still name one.
  if (Object.hasOwn(document, '$ref')) read({ $ref: document.$ref }, '#');
  for (const name of Object.keys(document.$defs)) definition(name, '#/$defs');
  return {
    definitions: Object.keys(document.$defs).map(name => definitions.get(name)),
    type: name => definitions.get(name)?.type,
    resolve,
    properties,
    jsonType,
  };
}
