/** A rule of a declaration as what it gives a view: its type, and the one expression that the page runs for it. */
import type { Rule, Trace, Value, When } from '../define.ts';
import type { Literal } from './model.ts';
import { literal, member } from './typescript.ts';

/** One value as a view gets it, brought to its declared type. */
export interface Single {
  readonly kind: 'string' | 'number' | 'boolean';
  /** The only values it can have. */
  readonly values?: readonly Literal[];
  readonly role?: 'child' | 'action';
  /** It may be absent although the document requires it: it, or something around it, can be bound. */
  readonly loose?: boolean;
}
export interface List { readonly kind: 'list'; readonly item: Given; /** For a list of objects. */ readonly key?: string }
export interface Group { readonly kind: 'object'; readonly fields: readonly GivenField[] }
export type Given = Single | List | Group;
export interface GivenField { readonly name: string; readonly doc?: string | undefined; readonly required: boolean; readonly default?: Literal; readonly type: Given }

/** May it be undefined when the view reads it? A list, an object, a boolean, a child and an action are always there. */
export const isAbsent = ({ required, type, default: fallback }: GivenField): boolean =>
  type.kind !== 'list' && type.kind !== 'object' && type.kind !== 'boolean' && type.role === undefined && fallback === undefined && (!required || type.loose === true);

/** What a rule can name: the settings, the states with their first values, and in a list the fields of the row. */
export interface Source { readonly type: Given; readonly absent: boolean; /** Of a state. */ readonly first?: Value }
export type Sources = ReadonlyMap<string, Source>;
export interface RowsOf { readonly list: string; readonly key: string; readonly fields: Sources; /** The list is in each row of another one, so no one path from the settings leads to it. */ readonly inRows?: boolean }
type Refuse = (message: string, at?: Trace) => never;

export const names = (all: Iterable<string>): string => [...all].join(', ') || 'none';

export interface Worked { readonly type: Single; /** A setting it is worked out from can be. */ readonly absent: boolean; readonly expression?: string }

/** The type of a rule's value, and its expression over `props`, `row` and `has` (see `Has` in renderer/parts.ts). An `inPage` value has no expression: a function beside the view makes it. */
export function evaluate(target: string, rule: Rule, props: Sources, row: RowsOf | undefined, refuse: Refuse, checks = false): Worked {
  const said = `derive["${target}"]`;
  if ('inPage' in rule) {
    const { inPage: first, at } = rule;
    if (typeof first !== 'object') return { type: { kind: kindOf(first) }, absent: false };
    const { type, first: state } = props.get(first.missing) ?? refuse(`${said} names "${first.missing}", which is not a setting. There is ${names(props.keys())}`, at);
    if (!checks || row !== undefined) return refuse(`${said}: missing is what a check of the component says. The component needs checks, and the value is none of a row`, at);
    if (state !== undefined || ('role' in type && type.role !== undefined)) return refuse(`${said}: "${first.missing}" holds no value that an agent gives. Name a setting that does`, at);
    if (type.kind === 'object') return refuse(`${said}: "${first.missing}" is an object, and nobody could say when one holds nothing. Name a text, a number, a yes or no, or a list`, at);
    return { type: { kind: 'string' }, absent: false };
  }

  if ('keyIn' in rule) {
    if (row === undefined) return refuse(`${said}: keyIn is for the rows of a list. Name the list too, as in "options.${target}"`, rule.at);
    const source = props.get(rule.keyIn) ?? refuse(`${said} names "${rule.keyIn}", which is not a setting. There is ${names(props.keys())}`, rule.at);
    const held = source.type.kind === 'list' ? source.type.item : source.type;
    if (held.kind !== 'string' || held.role !== undefined) return refuse(`${said}: "${rule.keyIn}" holds no key and no list of keys. It must be a text or a list of texts. For anything else use inPage`, rule.at);
    const [key, setting] = [member('row', row.key), member('props', rule.keyIn)];
    if (source.type.kind === 'list') return { type: { kind: 'boolean' }, absent: false, expression: `has(${setting}, ${key})` };
    if (source.first === undefined) return { type: { kind: 'boolean' }, absent: false, expression: `${key} === ${setting}` };
    if (row.inRows) return refuse(`${said}: "${rule.keyIn}" is a state, and "${row.list}" is a list in each row of another. A state that names no row counts as its first value, and here nobody could say of which list. Bind a setting instead`, rule.at);
    // A state can outlive the row it names. It then counts as its first value.
    return { type: { kind: 'boolean' }, absent: false, expression: `${key} === (has(${row.list.split('.').reduce(member, 'props')}, ${setting}, ${literal(row.key)}) ? ${setting} : ${literal(source.first)})` };
  }

  const results: Value[] = [];
  let open = false;
  const walk = ({ when: name, cases, at }: When): string => {
    const dot = name.lastIndexOf('.');
    const own = name.slice(dot + 1);
    if (dot !== -1 && name.slice(0, dot) !== row?.list) return refuse(`${said} names "${name}", which is not in the same list`, at);
    const sources = dot === -1 || row === undefined ? props : row.fields;
    const { type, absent } = sources.get(own) ?? refuse(`${said} names "${name}", which is not a setting. There is ${names(sources.keys())}`, at);
    const values = type.kind === 'boolean' && type.role === undefined ? [true, false] : type.kind === 'list' || type.kind === 'object' ? undefined : type.values;
    if (values === undefined) return refuse(`${said}: "${name}" is not a choice and not true or false`, at);
    for (const value of values) if (!Object.hasOwn(cases, String(value))) refuse(`${said} has no case for "${value}", which "${name}" can be`, at);
    for (const value of Object.keys(cases)) if (!values.map(String).includes(value)) refuse(`${said} has a case for "${value}", which "${name}" cannot be. It can be ${names(values.map(String))}`, at);
    const subject = member(dot === -1 ? 'props' : 'row', own);
    const branches = values.map(value => {
      const result = cases[String(value)];
      if (typeof result === 'object') return { value, text: `(${walk(result)})` };
      if (result !== undefined) results.push(result);
      return { value, text: result === undefined ? 'undefined' : literal(result) };
    });
    // Every value has a case, so the last one needs no question, unless the setting can be absent.
    open ||= absent;
    const last = absent ? 'undefined' : branches.pop()?.text ?? 'undefined';
    return branches.map(({ value, text }) => `${type.kind === 'boolean' && !absent ? subject : `${subject} === ${literal(value)}`} ? ${text} : `).join('') + last;
  };
  const expression = walk(rule);
  const [kind = 'string', ...others] = new Set(results.map(kindOf));
  if (others.length > 0) return refuse(`${said} is a ${names([kind, ...others]).replaceAll(', ', ' in one case and a ')} in another. Give every case one type`, rule.at);
  return { expression, absent: open, type: { kind, ...(kind === 'string' && { values: [...new Set(results)] }) } };
}

const kindOf = (value: Value): Single['kind'] => (typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string');

/** A rule as data, for the server. */
export function ruleData(rule: Rule): object {
  if ('keyIn' in rule) return { keyIn: rule.keyIn };
  if ('inPage' in rule) return { inPage: rule.inPage };
  return { when: rule.when, cases: Object.fromEntries(Object.entries(rule.cases).map(([value, result]) => [value, typeof result === 'object' ? ruleData(result) : result])) };
}
