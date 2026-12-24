/**
 * The TypeScript the generator writes: a type for every definition, and the
 * check table in the short form `packages/shared/check.ts` reads.
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "the committed files are what the generator writes"
 */

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const WHOLE_NUMBER = /^(0|[1-9]\d*)$/;

const literal = value => (typeof value === 'string' ? `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'` : JSON.stringify(value));
const key = name => (IDENTIFIER.test(name) ? name : literal(name));
const doc = (text, indent = '') => (text === undefined ? '' : `${indent}/** ${text}. */\n`);

/**
 * `types.ts`: one exported type for each definition, in the schema's order.
 * `holds(definition)` picks the definitions of this file. The ones it uses and
 * does not hold are imported from `imports`.
 *
 * `flat` writes an object as an alias with every property in it, not as an
 * interface over its bases. Only an alias can stand where an open object is
 * asked for: TypeScript gives an interface no index signature.
 */
export function emitTypes(model, header, { holds = () => true, imports, flat = false } = {}) {
  const elsewhere = new Set();
  const nameOf = name => {
    if (!holds(model.definitions.find(definition => definition.name === name))) elsewhere.add(name);
    return name;
  };
  // A member with several tags is one member, and the members of a union inside a union are its own.
  const membersOf = type => [...new Set([...type.variants.map(variant => variant.type), ...(type.otherwise ? [type.otherwise] : [])]
    .flatMap(member => (member.kind === 'union' ? membersOf(member) : [expression(member, true)])))];
  const expression = (type, nested = false) => {
    switch (type.kind) {
      case 'ref': return nameOf(type.name);
      case 'any': return type.nonNull ? 'NonNullable<unknown>' : 'unknown';
      case 'integer': return 'number';
      case 'values': return wrap(type.values.map(literal), nested);
      case 'array': return `${expression(type.items, true)}[]`;
      case 'union': return wrap(membersOf(type), nested);
      case 'object': {
        const fields = model.properties(type);
        if (fields.length === 0) return `Record<string, ${type.rest === undefined ? 'unknown' : expression(type.rest)}>`;
        return `{ ${[...fields.map(field => `${key(field.name)}${field.required ? '' : '?'}: ${expression(field.type)}`), ...(type.closed ? [] : [OPEN])].join('; ')} }`;
      }
      default: return type.kind;
    }
  };
  const wrap = (members, nested) => (nested && members.length > 1 ? `(${members.join(' | ')})` : members.join(' | '));
  // An open object says so, unless it is a base: there the definition that composes it closes the whole shape.
  const OPEN = '[member: string]: unknown';
  const composed = new Set(model.definitions.flatMap(({ type }) => (type.kind === 'object' ? type.bases : [])));

  const blocks = model.definitions.filter(holds).map(({ name, doc: text, type }) => {
    if (type.kind !== 'object' || (type.properties.length === 0 && type.bases.length === 0)) {
      // A long union is written one member to a line.
      const members = type.kind === 'union' ? membersOf(type) : type.kind === 'values' ? type.values.map(literal) : [];
      const written = members.length > 4 ? `\n${members.map(member => `  | ${member}`).join('\n')}` : ` ${expression(type)}`;
      return `${doc(text)}export type ${name} =${written};\n`;
    }
    const all = new Map(model.properties(type).map(field => [field.name, field]));
    const own = flat ? new Map(all) : new Map(type.properties.map(field => [field.name, field]));
    const inherited = new Map((flat ? [] : type.bases).flatMap(base => model.properties({ kind: 'ref', name: base })).map(field => [field.name, field]));
    // A base's optional property that this definition requires is declared again, without the question mark.
    for (const required of type.required) {
      if (!own.has(required) && !inherited.get(required)?.required) own.set(required, all.get(required));
    }
    const fields = [...own.values()].map(field => {
      const { required, doc: fieldDoc } = all.get(field.name);
      return `${doc(fieldDoc, '  ')}  ${key(field.name)}${required ? '' : '?'}: ${expression(field.type)};\n`;
    });
    if (!type.closed && !composed.has(name)) fields.push(`${doc('Members this definition does not describe are allowed', '  ')}  ${OPEN};\n`);
    if (flat) return `${doc(text)}export type ${name} = {\n${fields.join('')}};\n`;
    const bases = type.bases.length > 0 ? ` extends ${type.bases.map(nameOf).join(', ')}` : '';
    return `${doc(text)}export interface ${name}${bases} {\n${fields.join('')}}\n`;
  });
  const imported = elsewhere.size === 0 ? '' : `import type { ${[...elsewhere].sort().join(', ')} } from '${imports}';\n\n`;
  return `${header}\n${imported}${blocks.join('\n')}`;
}

/** The constant that holds a definition's place: `RunAgentInput` is `RUN_AGENT_INPUT`. A type keeps the definition's own name. */
export const placeName = definition => definition.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();

/** One node in the short form. `inUnion` keeps the type on a member a union chooses by type. */
function node(source, inUnion) {
  const parts = [];
  const names = pairs => `{ ${pairs.map(([name, at]) => {
    if (name === '__proto__') throw new Error('the name "__proto__" would set the prototype of the table\'s row');
    if (WHOLE_NUMBER.test(name)) throw new Error(`the name ${JSON.stringify(name)} is a whole number, which would change the order of the table's keys`);
    return `${key(name)}: ${typeof at === 'string' ? literal(at) : at}`;
  }).join(', ')} }`;
  const described = source.properties !== undefined || source.closed === true || source.rest !== undefined;
  if (source.type !== undefined && (!described || inUnion)) parts.push(`t: ${literal(source.type)}`);
  if (source.nonNull) parts.push('n: 1');
  if (source.values !== undefined) parts.push(`v: [${source.values.map(literal).join(', ')}]`);
  if (source.minimum !== undefined) parts.push(`l: ${source.minimum}`);
  if (source.maximum !== undefined) parts.push(`h: ${source.maximum}`);
  if (source.pattern !== undefined) parts.push(`x: ${new RegExp(source.pattern, 'u')}`);
  if (source.items !== undefined) parts.push(`i: ${source.items}`);
  if (source.minItems !== undefined) parts.push(`j: ${source.minItems}`);
  if (source.properties !== undefined) parts.push(`p: ${names(source.properties)}`);
  if (source.required !== undefined) parts.push(`q: ${source.required}`);
  if (source.some !== undefined) parts.push(`o: [${source.some.map(literal).join(', ')}]`);
  if (source.closed) parts.push('c: 1');
  if (source.rest !== undefined) parts.push(`a: ${source.rest}`);
  if (source.tag !== undefined) parts.push(`d: ${literal(source.tag)}`);
  if (Array.isArray(source.variants?.[0])) parts.push(`m: ${names(source.variants)}`);
  else if (source.variants !== undefined) parts.push(`u: [${source.variants.join(', ')}]`);
  if (source.otherwise !== undefined) parts.push(`e: ${source.otherwise}`);
  if (source.role !== undefined) parts.push(`r: ${literal(source.role)}`);
  if (source.urlContext !== undefined) parts.push(`w: ${literal(source.urlContext)}`);
  return parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
}

/**
 * `schema.ts`: the check table, and the place of each definition in it.
 * With `extend`, `{ constant, module }` of another table, the file holds only what it adds:
 * the first `base` nodes are that table's, and so are their places.
 *
 * `functions`, `{ constant, module, entries }`, also writes what a catalog says about each of its
 * functions beside the shape of the call: `entries` are `{ key, name, returns, gesture }`, and
 * `module` has the type of `returns`.
 */
export function emitSchema({ nodes, definitions, base, named }, { header, constant, holds, checkModule, extend, functions }) {
  const namesAt = new Map();
  for (const [name, at] of definitions) namesAt.set(at, [...(namesAt.get(at) ?? []), name]);
  const members = sources => new Set(sources.flatMap(source => (source.variants ?? []).filter(variant => typeof variant === 'number')));
  const inUnion = members(nodes);
  // The other table is written without knowing this one, so a member taken from it must already say its type.
  for (const at of members(nodes.slice(base))) {
    if (at < base && !members(nodes.slice(0, base)).has(at) && !node(nodes[at], false).startsWith('{ t:')) throw new Error(`row ${at} of ${extend.constant} is a member of a union by JSON type and does not say its type`);
  }
  const rows = nodes.map((source, at) => (at < base ? '' : `  /* ${[at, ...(namesAt.get(at) ?? [])].join(' ')} */ ${node(source, inUnion.has(at))},\n`));
  const places = [...definitions].filter(([name]) => !named.has(name)).map(([name, at]) => `export const ${placeName(name)}: Place<'${constant}'> = ${at};\n`);
  // An array spread counts as a side effect, so a bundler would keep a table nobody uses. A call marked pure is dropped.
  const [type, open, close] = extend === undefined ? [`'${constant}'`, '[', ']'] : [`'${extend.constant}' | '${constant}'`, `/* @__PURE__ */ ${extend.constant}.concat([`, '])'];
  const facts = functions === undefined ? '' : `
/**
 * Each function of the catalog: the place of its call, what it returns, and 1 when it runs only on a user's gesture.
 * Look up a name an agent sent only after \`Object.hasOwn\` finds it here: every object inherits names such as \`constructor\`.
 */
export const ${functions.constant}: Readonly<Record<string, readonly [at: Place<'${constant}'>, returns: FunctionDefinition['returnType'], gesture?: 1]>> = {
${functions.entries.map(({ key: called, name, returns, gesture }) => `  ${key(called)}: [${placeName(name)}, ${literal(returns)}${gesture ? ', 1' : ''}],\n`).join('')}};
`;
  return `${header}
import type { Place, Schema } from '${checkModule}';
${extend === undefined ? '' : `import { ${extend.constant} } from '${extend.module}';\n`}${functions === undefined ? '' : `import type { FunctionDefinition } from '${functions.module}';\n`}
/** ${holds} as a table of check nodes. The comment on a row is its place and the definitions it stands for.${extend === undefined ? '' : ` The first ${base} rows are ${extend.constant}.`} */
export const ${constant}: Schema<${type}> = ${open}
${rows.join('')}${close};

// The place of each definition in ${constant}, under its name in capitals.
${places.join('')}${facts}`;
}
