/**
 * The TypeScript the generator writes: a type for every definition, and the
 * check table in the short form `packages/shared/check.ts` reads.
 *
 * Verified by: scripts/agent-ui-codegen.test.mjs > "the committed files are what the generator writes"
 */

import type { CheckNode, CheckTable } from './checks.ts';
import type { Definition, Described, Literal, Model, Property, Type, UnionType } from './model.ts';

export const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
export const WHOLE_NUMBER = /^(0|[1-9]\d*)$/;

/** A value as the source text of a literal. A text cannot end its quotes or its line. */
export const literal = (value: Literal): string => (typeof value === 'string' ? `'${JSON.stringify(value).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'` : JSON.stringify(value));
/** A name as an object literal or a type writes it. */
export const key = (name: string): string => (IDENTIFIER.test(name) ? name : literal(name));
/** One property of a value, as an expression reads it. */
export const member = (of: string, name: string): string => (IDENTIFIER.test(name) ? `${of}.${name}` : `${of}[${literal(name)}]`);
export const doc = (text: string | undefined, indent = ''): string => (text === undefined ? '' : `${indent}/** ${text}. */\n`);

export interface TypesOptions { readonly holds?: (definition: Definition) => boolean; readonly imports?: string; readonly flat?: boolean }

/**
 * `types.ts`: one exported type for each definition, in the schema's order.
 * `holds(definition)` picks the definitions of this file. The ones it uses and
 * does not hold are imported from `imports`.
 *
 * `flat` writes an object as an alias with every property in it, not as an
 * interface over its bases. Only an alias can stand where an open object is
 * asked for: TypeScript gives an interface no index signature.
 */
export function emitTypes(model: Model, header: string, { holds = () => true, imports, flat = false }: TypesOptions = {}): string {
  const elsewhere = new Set<string>();
  const nameOf = (name: string): string => {
    const found = model.definitions.find(definition => definition.name === name);
    if (found === undefined || !holds(found)) elsewhere.add(name);
    return name;
  };
  // A member with several tags is one member, and the members of a union inside a union are its own.
  const membersOf = (type: UnionType): string[] => [...new Set([...type.variants.map(variant => variant.type), ...(type.otherwise ? [type.otherwise] : [])]
    .flatMap(member => (member.kind === 'union' ? membersOf(member) : [expression(member, true)])))];
  const expression = (type: Type, nested = false): string => {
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
  const wrap = (members: readonly string[], nested: boolean): string => (nested && members.length > 1 ? `(${members.join(' | ')})` : members.join(' | '));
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
    const all = new Map(model.properties(type).map((field): [string, Property] => [field.name, field]));
    const own = new Map<string, Described>(flat ? all : type.properties.map(field => [field.name, field]));
    const inherited = new Map((flat ? [] : type.bases).flatMap(base => model.properties({ kind: 'ref', name: base })).map(field => [field.name, field]));
    // A base's optional property that this definition requires is declared again, without the question mark.
    for (const required of type.required) {
      const field = all.get(required);
      if (field !== undefined && !own.has(required) && !inherited.get(required)?.required) own.set(required, field);
    }
    const fields = [...own.values()].map(field => {
      const { required = false, doc: fieldDoc } = all.get(field.name) ?? {};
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
export const placeName = (definition: string): string => definition.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();

/** One node in the short form. `inUnion` keeps the type on a member a union chooses by type. */
function node(source: CheckNode, inUnion: boolean): string {
  const parts: string[] = [];
  const names = (pairs: readonly (readonly [string, number | string])[]): string => `{ ${pairs.map(([name, at]) => {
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
  if (source.variants !== undefined) {
    const byName = source.variants.filter(variant => typeof variant !== 'number');
    parts.push(byName.length > 0 ? `m: ${names(byName)}` : `u: [${source.variants.join(', ')}]`);
  }
  if (source.otherwise !== undefined) parts.push(`e: ${source.otherwise}`);
  if (source.role !== undefined) parts.push(`r: ${literal(source.role)}`);
  if (source.urlContext !== undefined) parts.push(`w: ${literal(source.urlContext)}`);
  return parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
}

/**
 * The rows of a table that are not of the table it extends, one to a line. The comment on a row is its place and the definitions it stands for.
 *
 * The other table is written without knowing this one, so an object in it says its type only if a union there needs that.
 * Where a union here is the first to choose such a row by JSON type, it gets a row of its own that says it, after all others.
 */
export function tableRows({ nodes, definitions, base, apart = 0 }: CheckTable): string[] {
  const namesAt = new Map<number, string[]>();
  for (const [name, at] of definitions) namesAt.set(at, [...(namesAt.get(at) ?? []), name]);
  const members = (sources: readonly CheckNode[]): Set<number> => new Set(sources.flatMap(source => (source.variants ?? []).filter(variant => typeof variant === 'number')));
  const before = members(nodes.slice(0, base));
  const added = nodes.slice(base);
  const untyped = [...members(added)].filter(at => at < base && !before.has(at) && !node(nodes[at] ?? {}, false).startsWith('{ t:'));
  // Such a row would stand after those that are apart, and the table before them would not hold it.
  if (apart > 0 && untyped.length > 0) throw new Error('a table with rows apart has a union that is the first to choose a row of the other table by JSON type');
  const again = new Map(untyped.map((at, index) => [at, nodes.length + index]));
  const inUnion = new Set([...members(added), ...again.values()]);
  return [...added, ...untyped.map(at => nodes[at] ?? {})].map((source, index) => {
    const at = base + index;
    const variants = source.variants?.map(variant => (typeof variant === 'number' ? again.get(variant) ?? variant : variant));
    return `/* ${[at, ...(namesAt.get(at) ?? [])].join(' ')} */ ${node({ ...source, ...(variants && { variants }) }, inUnion.has(at))},\n`;
  });
}

export interface SchemaOptions {
  readonly header: string; readonly constant: string; readonly holds: string; readonly checkModule: string;
  readonly extend?: { readonly constant: string; readonly module: string } | undefined;
  readonly functions?: { readonly constant: string; readonly module: string; readonly entries: readonly { readonly key: string; readonly name: string; readonly returns: string; readonly gesture: boolean }[] } | undefined;
  readonly id?: string | undefined;
  /** The second table, for the rows that `buildChecks` was told to keep apart: its name, what it holds, and a name for those rows by themselves. */
  readonly apart?: { readonly constant: string; readonly holds: string; readonly rows: string } | undefined;
}

/**
 * `schema.ts`: the check table, and the place of each definition in it.
 * With `extend`, `{ constant, module }` of another table, the file holds only what it adds:
 * the first `base` nodes are that table's, and so are their places.
 *
 * `functions`, `{ constant, module, entries }`, also writes what a catalog says about each of its
 * functions beside the shape of the call: `entries` are `{ key, name, returns, gesture }`, and
 * `module` has the type of `returns`.
 *
 * `id` is written as `<constant>_ID`: a catalog that was generated apart from this table names the rows it starts with.
 *
 * `apart`, `{ constant, holds, rows }`, writes the last rows of the table, as many as `table.apart` says, as a second
 * table that starts with the first. A page that names only the first does not carry them. They are written before the
 * first table, under the name `rows`, for one reason: "a page pays for the Basic Catalog only through its own entry" in
 * scripts/agent-ui-codegen-a2ui.test.mjs looks for the name of a component, of an icon and of a function in this order,
 * and the row that chooses a component has the only such name before those of the icons.
 */
export function emitSchema(table: CheckTable, { header, constant, holds, checkModule, extend, functions, id, apart }: SchemaOptions): string {
  const { definitions, base, named, nodes } = table;
  const whole = apart === undefined ? nodes.length : nodes.length - (table.apart ?? 0);
  const places = [...definitions].filter(([name]) => !named.has(name)).map(([name, at]) => `export const ${placeName(name)}: Place<'${at < whole ? constant : apart?.constant}'> = ${at};\n`);
  // An array spread counts as a side effect, so a bundler would keep a table nobody uses. A call marked pure is dropped.
  const [type, open, close] = extend === undefined ? [`'${constant}'`, '[', ']'] : [`'${extend.constant}' | '${constant}'`, `/* @__PURE__ */ ${extend.constant}.concat([`, '])'];
  const rows = tableRows(table).map(row => `  ${row}`);
  const [first, second] = apart === undefined ? ['', ''] : [`
/** The last ${nodes.length - whole} rows of ${apart.constant}. Only the file has them first: in the table they come after all others. */
const ${apart.rows}: Schema = [
${rows.slice(whole - base).join('')}];
`, `
/** ${apart.holds} The first ${whole} rows are ${constant}. */
export const ${apart.constant}: Schema<${type} | '${apart.constant}'> = /* @__PURE__ */ ${constant}.concat(${apart.rows});
`];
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
${extend === undefined ? '' : `import { ${extend.constant} } from '${extend.module}';\n`}${functions === undefined ? '' : `import type { FunctionDefinition } from '${functions.module}';\n`}${first}
/** ${holds} as a table of check nodes. The comment on a row is its place and the definitions it stands for.${extend === undefined ? '' : ` The first ${base} rows are ${extend.constant}.`} */
export const ${constant}: Schema<${type}> = ${open}
${rows.slice(0, whole - base).join('')}${close};
${second}
// The place of each definition in ${apart?.constant ?? constant}, under its name in capitals.
${places.join('')}${id === undefined ? '' : `
/** Names the rows of ${constant}. A catalog that was generated over other rows does not fit them. */
export const ${constant}_ID = ${literal(id)};
`}${facts}`;
}
