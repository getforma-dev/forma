/**
 * A catalog's part of the text for a model: the types it uses, a signature for each component and each function, and its
 * own instructions. The rules that hold for every catalog, and the messages, are added where the text is used.
 *
 * It is written from the document alone. A model that is not told a format, an allowed value, a default, a required
 * mark or the shape of the data gets it wrong, so each of them stands beside its setting.
 */
import type { CatalogDocument } from './read.ts';
import type { RawSchema } from './model.ts';
import { COMMON_TYPES } from './standard.ts';

const oneLine = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
const nameOf = ($ref: string): string => $ref.slice($ref.lastIndexOf('/') + 1);
const key = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : JSON.stringify(name));

const EXAMPLES: Readonly<Record<string, string>> = { date: '2026-01-31', time: '09:30:00Z', 'date-time': '2026-01-31T09:30:00Z', uri: 'https://example.com/a', email: 'name@example.com' };

/** The formats of a value's own text, and not of the fields inside it, which say theirs themselves. */
function formatsOf(schema: RawSchema): string[] {
  const { format, items, then } = schema;
  const parts = [...(schema.oneOf ?? []), ...(schema.anyOf ?? []), ...(schema.allOf ?? []), ...(items ? [items] : []), ...(typeof then === 'object' && then !== null ? [then as RawSchema] : [])];
  return [...new Set([...(typeof format === 'string' ? [format] : []), ...parts.flatMap(formatsOf)])];
}
/** What else a model must know about the value a setting holds. */
function hint(schema: RawSchema): string {
  const formats = formatsOf(schema).map(format => (EXAMPLES[format] === undefined ? format : `${format} "${EXAMPLES[format]}"`));
  return formats.length > 0 ? ` A fixed value is written as ${formats.join(' or ')}.` : '';
}
const about = (schema: RawSchema): string => (oneLine(schema.description) + hint(schema)).trim();
const comment = (text: string): string => (text === '' ? '' : `  // ${text}`);

/** The settings of a schema, with its `allOf` parts folded in. */
interface Settings { readonly properties: Readonly<Record<string, RawSchema>>; readonly required: readonly string[] }
function settingsOf(schema: RawSchema): Settings {
  const parts = (schema.allOf ?? []).map(part => settingsOf(part.$ref === undefined ? part : COMMON_TYPES[nameOf(part.$ref)] ?? {}));
  return {
    properties: Object.assign({}, ...parts.map(part => part.properties), schema.properties) as Settings['properties'],
    required: [...parts.flatMap(part => part.required), ...(schema.required ?? [])],
  };
}

/** What a number or a list must keep to, beside its type. */
function limits({ type, minimum, maximum, minItems, pattern }: RawSchema): string {
  const said = [
    ...(type === 'integer' ? ['whole'] : []),
    ...(minimum === undefined ? [] : [`at least ${minimum}`]), ...(maximum === undefined ? [] : [`at most ${maximum}`]),
    ...(minItems ? [`at least ${minItems}`] : []), ...(pattern === undefined ? [] : [`matches ${pattern}`]),
  ];
  return said.length > 0 ? ` /* ${said.join(', ').replaceAll('*/', '* /')} */` : '';
}

/** A schema as a type. An object whose fields have something to say has one on each line, indented by `indent`. */
function typeOf(schema: RawSchema, indent: string): string {
  if (schema.$ref !== undefined) return nameOf(schema.$ref);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map(value => JSON.stringify(value)).join(' | ');
  const union = schema.oneOf ?? (schema.properties ? undefined : schema.anyOf);
  if (union) return union.map(member => typeOf(member, indent)).join(' | ');
  if (schema.allOf && !schema.properties) return [...new Set(schema.allOf.map(part => typeOf(part, indent)).filter(type => type !== 'any'))].join(' & ') || 'any';
  if (schema.type === 'array') {
    const item = schema.items ? typeOf(schema.items, indent) : 'any';
    return `${/^[^{].* [|&] /.test(item) || / \*\/$/.test(item) ? `(${item})` : item}[]${limits(schema)}`;
  }
  if (schema.type === 'object') {
    if (!schema.properties) return typeof schema.additionalProperties === 'object' ? `{[name: string]: ${typeOf(schema.additionalProperties, indent)}}` : 'object';
    const fields = fieldsOf({ properties: schema.properties, required: schema.required ?? [] }, `${indent}  `);
    if (fields.every(field => field.about === '')) return `{${fields.map(field => field.text).join('; ')}}`;
    return `{\n${fields.map(field => `${indent}  ${field.text}${comment(field.about)}`).join('\n')}\n${indent}}`;
  }
  return `${schema.type === 'integer' ? 'number' : schema.type ?? 'any'}${limits(schema)}`;
}

const fieldsOf = ({ properties, required }: Settings, indent: string): { text: string; about: string }[] => Object.entries(properties).map(([name, schema]) => ({
  text: `${key(name)}${required.includes(name) ? '' : '?'}: ${typeOf(schema, indent)}${schema.default === undefined ? '' : ` = ${JSON.stringify(schema.default)}`}`,
  about: about(schema),
}));

function component(name: string, schema: RawSchema, shared: Definitions): string {
  const { component: _, ...properties } = settingsOf(schema).properties;
  const placed = (limit: unknown, words: string): string[] => (Array.isArray(limit) ? [`${words}: ${limit.join(', ')}.`] : []);
  const head = [oneLine(schema.description), ...placed(schema.allowedParents, 'Sits only in'), ...placed(schema.allowedChildren, 'Holds only')].filter(text => text !== '').join(' ');
  const lines = fieldsOf({ properties, required: settingsOf(schema).required }, '  ').map(field => `  ${field.text}${comment(field.about)}\n`);
  return `${head === '' ? '' : `// ${head}\n`}${name} {\n${lines.join('')}}\n${actions(schema, properties, shared)}`;
}

type Definitions = Readonly<Record<string, RawSchema>>;
/** Can the setting itself be bound? One with a field that can be is not, and has no path to name. */
function isBound({ $ref, oneOf = [] }: RawSchema, shared: Definitions): boolean {
  if ($ref?.startsWith('#/$defs/')) return isBound(shared[nameOf($ref)] ?? {}, shared);
  return $ref === undefined ? oneOf.some(member => isBound(member, shared)) : /^(Dynamic\w+|DataBinding)$/.test(nameOf($ref));
}

/** The actions, which the standard's schema has no place for: the event's name, and what each part of its context carries. */
function actions(schema: RawSchema, properties: Settings['properties'], shared: Definitions): string {
  const declared = (schema.metadata as { extensions?: { dev_getforma_actions?: { actions?: Record<string, { event: string; context?: Record<string, RawSchema & { setting?: string }> }> } } } | undefined)?.extensions?.dev_getforma_actions?.actions ?? {};
  return Object.entries(declared).map(([name, { event, context = {} }]) => {
    const parts = Object.entries(context).map(([part, value]) => {
      const { setting } = value;
      const carried = setting === undefined ? `<${typeOf(value, '')}${about(value) === '' ? '' : `: ${about(value)}`}>` : isBound(properties[setting] ?? {}, shared) ? `{"@path": <the path "${setting}" is bound to>}` : `<the value of "${setting}">`;
      return `${JSON.stringify(part)}: ${carried}`;
    });
    return `// Write "${name}" as {"event": {"name": ${JSON.stringify(event)}${parts.length > 0 ? `, "context": {${parts.join(', ')}}` : ''}}}.\n`;
  }).join('');
}

function functionLine(name: string, schema: RawSchema): string {
  const args = schema.properties?.args ?? {};
  const fields = fieldsOf(settingsOf(args), '').map(field => `${field.text}${field.about === '' ? '' : ` /* ${field.about} */`}`);
  const either = args.anyOf ? ` Needs at least one of: ${args.anyOf.map(({ required = [] }) => required.join(' and ')).join(', ')}.` : '';
  return `${name}({${fields.join('; ')}}): ${String(schema.returnType)}${comment(`${oneLine(schema.description)}${either}${schema.requiresUserActivation === true ? ' Only from an action.' : ''}`)}\n`;
}

/** These are said in words, or in the signature of each component. */
const SAID = ['ComponentId', 'Child', 'Checkable', 'ComponentCommon', 'FunctionCommon', 'IndexSystemFunction', 'FunctionCall', 'Extensions'];

/** The standard's types that some schemas reach, in the standard's order. */
function commonTypes(...schemas: unknown[]): string[] {
  const found = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    const { $ref } = value as RawSchema;
    const name = typeof $ref === 'string' ? nameOf($ref) : undefined;
    if (name !== undefined && !found.has(name) && Object.hasOwn(COMMON_TYPES, name)) {
      found.add(name);
      if (name !== 'IndexSystemFunction') visit(COMMON_TYPES[name]);
    }
    Object.values(value).forEach(visit);
  };
  schemas.forEach(visit);
  return Object.keys(COMMON_TYPES).filter(name => found.has(name));
}

export function emitInstructions(document: CatalogDocument): string {
  const { components, functions = {}, $defs = {}, title, description, instructions } = document;
  const { anyComponent: _, anyFunction: __, ...own } = $defs;
  const used = commonTypes(components, functions, own);
  const type = ([name, schema]: readonly [string, RawSchema]): string => `type ${name} = ${typeOf(schema, '')}${comment(about(schema))}\n`;
  const callable = Object.entries(functions);
  const head = [typeof title === 'string' ? title : 'Catalog', oneLine(description)].filter(text => text !== '').join('. ');
  return `# ${head}

Its "catalogId" is ${JSON.stringify(document.catalogId)}. The types${callable.length > 0 ? ', components and functions' : ' and components'} are written as TypeScript-like signatures. \`?\` marks an optional setting and \`=\` its default. You write JSON.

## Types
type ComponentId = string  // A letter or _, then letters, digits and _
${used.includes('Child') ? 'type Child = ComponentId  // The id of one other component\n' : ''}${used.filter(name => !SAID.includes(name)).map(name => type([name, COMMON_TYPES[name] ?? {}])).join('')}${used.includes('FunctionCall') ? 'type FunctionCall = {"@call": name; args: {…}}  // Calls a function by name. {"@call": "@index", args?: {offset?: number}} gives the item\'s position (from 0) inside a list template\n' : ''}${Object.entries(own).map(type).join('')}
## Components
Written as {"id": ComponentId, "component": "<name>", …settings}.

${Object.entries(components).map(([name, schema]) => component(name, schema, own)).join('\n')}
${callable.length > 0 ? `## Functions\nWritten as {"@call": "<name>", "args": {…}}.\n\n${callable.map(([name, schema]) => functionLine(name, schema)).join('')}` : 'This catalog has no functions.\n'}${typeof instructions === 'string' ? `\n## Instructions of this catalog\n${instructions.trim()}\n` : ''}`;
}
