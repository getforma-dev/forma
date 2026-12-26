// What a page can draw and call: the components and functions of one catalog, each with the table that checks it.
import type { Schema } from '../../../shared/check.js';
import { A2UI_SCHEMA, A2UI_SCHEMA_ID } from '../generated/schema.js';
import type { FunctionDefinition, Metadata } from '../generated/types.js';
import type { Json } from './json.js';
import type { Environment } from './surface.js';

/** One catalog a page is built with. Nothing changes it after it is made. `I` is what the renderer draws a component with. */
export interface Catalog<I = unknown> {
  /** An address that carries the catalog's version. */
  readonly id: string;
  readonly protocolVersion: '1.0';
  readonly components: Readonly<Record<string, ComponentEntry<I>>>;
  readonly functions: Readonly<Record<string, FunctionEntry>>;
  readonly metadata?: Metadata;
  /** The catalog as JSON Schema. Called only when the page describes its catalogs to the agent. */
  readonly document?: () => Promise<unknown>;
}

export interface ComponentEntry<I = unknown> {
  readonly table: ComponentTable;
  /** Absent in a catalog that only checks. */
  readonly impl?: I;
  /**
   * True for a component that only a page can draw, because it has no view for a server: `createCatalog` says so of a
   * part with `impl` and no `draw`. A server leaves an empty, hidden box in its place. A page that takes the server's
   * drawing over keeps that box until it has, and draws the component then.
   */
  readonly browserOnly?: boolean | undefined;
  /** True for a component whose children stand where HTML takes no block, as in a `button`. */
  readonly phrasing?: boolean | undefined;
  readonly metadata?: Metadata;
}

/** A place in a table of `packages/shared/check.ts`, and which components may be around this one. */
export interface ComponentTable {
  readonly schema: Schema;
  readonly at: number;
  readonly allowedParents?: readonly string[];
  readonly allowedChildren?: readonly string[];
}

/** The place of the whole call, with its `@call`, `catalogId` and `args`. */
export interface FunctionTable {
  readonly schema: Schema;
  readonly at: number;
}

export interface FunctionEntry {
  readonly returnType: FunctionDefinition['returnType'];
  readonly table: FunctionTable;
  /** Absent means `rendererOnly`. */
  readonly allowedCallers?: FunctionDefinition['allowedCallers'];
  readonly requiresUserActivation?: boolean;
  /**
   * Absent in a function this page only knows the shape of. Runs synchronously and returns a value. One that still
   * waits for a file of its own throws `LATE`, and reads something tracked before, so that its caller asks again.
   */
  readonly execute?: (args: Readonly<Record<string, unknown>>, context: FunctionContext) => unknown;
  /**
   * Only on a function whose code is a file of its own, which a page loads when it is first needed. Asks for the file,
   * once in a page, and gives a promise that settles when the file is there or is given up, and never rejects. Gives
   * nothing once that is known. The engine calls it when a message names the function, before anything is drawn.
   */
  readonly load?: () => Promise<unknown> | undefined;
}

/** What a running function may reach. */
export interface FunctionContext extends Environment {
  /** Reads are tracked like any other read of the binding. A write outside an action fails. */
  readonly data: { get(path: string): Json | undefined; set(path: string, value: Json | undefined): void };
  /**
   * The value of a part of a template, or of a list of them: a literal, a `@path` or a `@call`, in this call's scope and
   * catalog. Once a call has taken anything from the data, what fails here or in `data` is reported without its words.
   */
  resolve(part: unknown): unknown;
  /**
   * Takes work from what the whole evaluation may spend. Throws RECURSION_LIMIT_EXCEEDED when that is used up.
   * The texts among the arguments are taken from `input` already. Work that takes longer than reading them once is not.
   */
  spend(what: 'steps' | 'text' | 'output' | 'input', amount: number): void;
  /** What `make` gives, kept with the surface for this function: for something slow to make, such as an Intl formatter. The key says all that went into it. To make one counts as fifty values. */
  once<T>(key: string, make: () => T): T;
}

/**
 * The table of a catalog that was generated apart from this package: `rows` after those of `A2UI_SCHEMA`. `base` names
 * the rows it was generated over. Over any others, every place in `rows` would mean something else.
 */
export function extendSchema(base: string, rows: Schema): Schema {
  if (base !== A2UI_SCHEMA_ID) throw new Error('This catalog was generated for another version of @getforma/a2ui. Generate it again.');
  return A2UI_SCHEMA.concat(rows);
}
