// The --props spec of `forma add page` ("theme:String,count:u32") to the TS
// props type, the browser defaults, and the Rust #[derive(PageProps)] struct.
// The struct comes from F9's emitter (props-rust.ts, vendored from
// @getforma/compiler) under D31: a TS `number` is `f64` unless the spec names a
// narrower Rust numeric type, which goes to the emitter as a validated
// override. Nothing is guessed: an unknown type, a bad or repeated name, or an
// emitter diagnostic is a usage error that names the field.

import { UsageError } from '../core/codes.js';
import { quoteArg } from '../core/render.js';
import { SHELL, type Door } from './door.js';
import { pagePropsRust } from './props-rust.js';
import type { SchemaField } from './schema.js';

export type TsType = 'string' | 'number' | 'boolean';

export interface PropField {
  /** The TS (wire) name, as written in the spec. */
  name: string;
  ts: TsType;
  /** The Rust type the field gets: String, bool, f64 or the override. */
  rust: string;
  /** The Rust field identifier the emitter chose (snake_case, r# for keywords). */
  ident: string;
}

/** Spec type → TS type and, for numbers, the Rust type (D31). */
const TYPES: Readonly<Record<string, { ts: TsType; rust: string }>> = Object.freeze({
  String: { ts: 'string', rust: 'String' },
  string: { ts: 'string', rust: 'String' },
  bool: { ts: 'boolean', rust: 'bool' },
  boolean: { ts: 'boolean', rust: 'bool' },
  number: { ts: 'number', rust: 'f64' },
  f64: { ts: 'number', rust: 'f64' },
  f32: { ts: 'number', rust: 'f32' },
  i8: { ts: 'number', rust: 'i8' },
  i16: { ts: 'number', rust: 'i16' },
  i32: { ts: 'number', rust: 'i32' },
  i64: { ts: 'number', rust: 'i64' },
  isize: { ts: 'number', rust: 'isize' },
  u8: { ts: 'number', rust: 'u8' },
  u16: { ts: 'number', rust: 'u16' },
  u32: { ts: 'number', rust: 'u32' },
  u64: { ts: 'number', rust: 'u64' },
  usize: { ts: 'number', rust: 'usize' },
});

export const PROP_TYPES: readonly string[] = Object.freeze(Object.keys(TYPES));
const TS_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const MAX_FIELDS = 64;

export interface PropsPlan {
  fields: PropField[];
  /** The struct block(s) for src/main.rs, without the emitter's header and `use` line. */
  rustStruct: string;
}

/** Parses `name:Type,...` into fields; an empty or absent spec is a page with no props. */
export function parsePropsSpec(spec: string | undefined, door: Door = SHELL): { name: string; type: string }[] {
  const refuse = (why: string) => new UsageError(`${door.arg('props')}: ${why}`, door.help);
  if (spec === undefined || spec.trim() === '') return [];
  const out: { name: string; type: string }[] = [];
  const seen = new Set<string>();
  for (const raw of spec.split(',')) {
    const part = raw.trim();
    const colon = part.indexOf(':');
    if (colon === -1) throw refuse(`${quoteArg(part)} is not name:Type (for example theme:String,count:u32)`);
    const name = part.slice(0, colon).trim();
    const type = part.slice(colon + 1).trim();
    if (!TS_NAME.test(name) || name.length > 64) {
      throw refuse(`${quoteArg(name)} is not a TypeScript field name supported by the page generator. Use 1 to 64 ASCII letters, digits, _ or $. Do not start with a digit.`);
    }
    if (!Object.hasOwn(TYPES, type)) {
      throw refuse(`${name} has type ${quoteArg(type)}; use one of ${PROP_TYPES.join(', ')}`);
    }
    if (name === '__proto__') throw refuse('__proto__ is not a field of an object; pick another name');
    if (seen.has(name)) throw refuse(`${name} is given twice`);
    seen.add(name);
    out.push({ name, type });
  }
  if (out.length > MAX_FIELDS) throw refuse(`at most ${MAX_FIELDS} fields`);
  return out;
}

/**
 * A props spec as one argument of a shell line: its fields as they were read,
 * in quotes that keep a `$` of a field name from the shell.
 */
export function propsArgument(spec: string): string {
  const text = parsePropsSpec(spec).map(({ name, type }) => `${name}:${type}`).join(',');
  return text.includes('$') ? `'${text}'` : `"${text}"`;
}

/**
 * The props plan for one page: the struct `structName` from the emitter, with
 * every non-f64 number passed as an override and validated there.
 */
export function planProps(spec: string | undefined, structName: string, source: string, door: Door = SHELL): PropsPlan {
  const parsed = parsePropsSpec(spec, door);
  const schema: SchemaField[] = parsed.map(({ name, type }, i) => ({
    name,
    file: source,
    line: 1,
    column: i + 1,
    type: { kind: TYPES[type]!.ts },
  }));
  const overrides: Record<string, string> = {};
  for (const { name, type } of parsed) if (TYPES[type]!.ts === 'number' && TYPES[type]!.rust !== 'f64') overrides[name] = TYPES[type]!.rust;
  const result = pagePropsRust([schema], { name: structName, source, overrides });
  if (result.diagnostics.length) {
    const first = result.diagnostics[0]!;
    throw new UsageError(`${door.arg('props')}: ${first.path ? `${first.path}: ` : ''}${first.message}`, door.help);
  }
  // Drop the emitter's header and `use forma_ir::PageProps;`: main.rs has its own import.
  const body = result.source.split('\n\n').slice(1).join('\n\n').trimEnd();
  const idents = [...body.matchAll(/^ {4}pub ((?:r#)?[a-z_][a-z0-9_]*): /gm)].map((m) => m[1]!);
  if (idents.length !== parsed.length) throw new Error('the emitted struct does not have one field per prop');
  const fields = parsed.map(({ name, type }, i) => ({ name, ts: TYPES[type]!.ts, rust: TYPES[type]!.rust, ident: idents[i]! }));
  // A page with no props declares no type for the emitter's comment to name (BB-260).
  return { fields, rustStruct: fields.length > 0 ? body : body.replace(/^\/\/\/ TypeScript: (\S+).*/, '/// $1 takes no props') };
}

/** The Rust value a generated handler passes for a field until the app computes a real one. */
export function rustDefault(field: PropField): string {
  if (field.rust === 'String') return 'String::new()';
  if (field.rust === 'bool') return 'false';
  if (field.rust === 'f64' || field.rust === 'f32') return '0.0';
  return '0';
}

/** The TS literal the page's browser mount passes for a field. */
export function tsDefault(field: PropField): string {
  return field.ts === 'string' ? "''" : field.ts === 'boolean' ? 'false' : '0';
}
