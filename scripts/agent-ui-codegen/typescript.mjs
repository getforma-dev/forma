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

/** `types.ts`: one exported type for each definition, in the schema's order. */
export function emitTypes(model, header) {
  const expression = (type, nested = false) => {
    switch (type.kind) {
      case 'ref': return type.name;
      case 'any': return type.nonNull ? 'NonNullable<unknown>' : 'unknown';
      case 'integer': return 'number';
      case 'values': return wrap(type.values.map(literal), nested);
      case 'array': return `${expression(type.items, true)}[]`;
      case 'union': return wrap(type.variants.map(variant => expression(variant.type, true)), nested);
      case 'object': {
        const fields = model.properties(type);
        if (fields.length === 0) return 'Record<string, unknown>';
        return `{ ${[...fields.map(field => `${key(field.name)}${field.required ? '' : '?'}: ${expression(field.type)}`), ...(type.closed ? [] : [OPEN])].join('; ')} }`;
      }
      default: return type.kind;
    }
  };
  const wrap = (members, nested) => (nested && members.length > 1 ? `(${members.join(' | ')})` : members.join(' | '));
  // An open object says so, unless it is a base: there the definition that composes it closes the whole shape.
  const OPEN = '[member: string]: unknown';
  const composed = new Set(model.definitions.flatMap(({ type }) => (type.kind === 'object' ? type.bases : [])));

  const blocks = model.definitions.map(({ name, doc: text, type }) => {
    if (type.kind !== 'object' || (type.properties.length === 0 && type.bases.length === 0)) {
      // A long union is written one member to a line.
      const members = type.kind === 'union' ? type.variants.map(variant => expression(variant.type, true)) : type.kind === 'values' ? type.values.map(literal) : [];
      const written = members.length > 4 ? `\n${members.map(member => `  | ${member}`).join('\n')}` : ` ${expression(type)}`;
      return `${doc(text)}export type ${name} =${written};\n`;
    }
    const all = new Map(model.properties(type).map(field => [field.name, field]));
    const own = new Map(type.properties.map(field => [field.name, field]));
    const inherited = new Map(type.bases.flatMap(base => model.properties({ kind: 'ref', name: base })).map(field => [field.name, field]));
    // A base's optional property that this definition requires is declared again, without the question mark.
    for (const required of type.required) {
      if (!own.has(required) && !inherited.get(required)?.required) own.set(required, all.get(required));
    }
    const fields = [...own.values()].map(field => {
      const { required, doc: fieldDoc } = all.get(field.name);
      return `${doc(fieldDoc, '  ')}  ${key(field.name)}${required ? '' : '?'}: ${expression(field.type)};\n`;
    });
    if (!type.closed && !composed.has(name)) fields.push(`${doc('Members this definition does not describe are allowed', '  ')}  ${OPEN};\n`);
    const bases = type.bases.length > 0 ? ` extends ${type.bases.join(', ')}` : '';
    return `${doc(text)}export interface ${name}${bases} {\n${fields.join('')}}\n`;
  });
  return `${header}\n${blocks.join('\n')}`;
}

/** The constant that holds a definition's place: `RunAgentInput` is `RUN_AGENT_INPUT`. A type keeps the definition's own name. */
export const placeName = definition => definition.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();

/** One node in the short form. `inUnion` keeps the type on a member a union chooses by type. */
function node(source, inUnion) {
  const parts = [];
  const names = pairs => `{ ${pairs.map(([name, at]) => {
    if (WHOLE_NUMBER.test(name)) throw new Error(`the name ${JSON.stringify(name)} is a whole number, which would change the order of the table's keys`);
    return `${key(name)}: ${typeof at === 'string' ? literal(at) : at}`;
  }).join(', ')} }`;
  const described = source.properties !== undefined || source.closed === true;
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
  if (source.closed) parts.push('c: 1');
  if (source.tag !== undefined) parts.push(`d: ${literal(source.tag)}`, `m: ${names(source.variants)}`);
  else if (source.variants !== undefined) parts.push(`u: [${source.variants.join(', ')}]`);
  return parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
}

/** `schema.ts`: the check table, and the place of each definition in it. */
export function emitSchema({ nodes, definitions }, { header, constant, standard, checkModule }) {
  const namesAt = new Map();
  for (const [name, at] of definitions) namesAt.set(at, [...(namesAt.get(at) ?? []), name]);
  const inUnion = new Set(nodes.flatMap(source => (source.tag === undefined ? source.variants ?? [] : [])));
  const rows = nodes.map((source, at) => `  /* ${[at, ...(namesAt.get(at) ?? [])].join(' ')} */ ${node(source, inUnion.has(at))},\n`);
  const places = [...definitions].map(([name, at]) => `export const ${placeName(name)} = ${at};\n`);
  return `${header}
import type { Schema } from '${checkModule}';

/** ${standard} as a table of check nodes. The comment on a row is its place and the definitions it stands for. */
export const ${constant}: Schema = [
${rows.join('')}];

// The place of each definition in ${constant}, under its name in capitals.
${places.join('')}`;
}
