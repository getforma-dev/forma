// What went wrong, for the application and for the agent: one error, one report, and the one rule for what is sent.
import type { Issue } from '../../../shared/check.js';
import type { ErrorCode, RendererError } from '../generated/types.js';

/** The standard's codes, and its two diagnostics for a fallback that was drawn. */
export type ReportCode = ErrorCode | 'UNKNOWN_COMPONENT_TYPE' | 'CYCLIC_REFERENCE';

export interface A2uiReport {
  code: ReportCode;
  level: 'error' | 'warning';
  /** Who caused it: what the agent sent, what the page's components and functions did, or a callback of the application. */
  origin: 'message' | 'renderer' | 'host';
  /** A fixed sentence with ids and paths in it. Never a value from the data, and never the text of something thrown. */
  message: string;
  /** "" when the report belongs to no surface. */
  surfaceId: string;
  /** Where: a pointer into the body of the message's operation, such as `/components/0/text`, or the data path that failed. */
  path?: string;
  componentId?: string;
  /** Stays on the page: what was thrown, where the message does not say it. */
  detail?: unknown;
  /** Stays on the page: a file of the page's own did not come, and only a new page asks for it again. */
  isFileMissing?: true;
}

/** What is said of an `@index` with no row to number: by the tree that a message leaves, and by a call that runs outside one. The words are upstream's. */
export const NO_ROW = '@index function can only be evaluated inside a collection template iteration scope.';

/** Where an error is. */
export interface Place { readonly path?: string; readonly componentId?: string }

/** `cause` stays on the page, as the `detail` of the report: use it where the original may hold a value from the data. */
export interface A2uiErrorOptions extends Place { readonly cause?: unknown; readonly isFileMissing?: boolean }

/** A failure with a code of the standard. Its message must be fit to send: see `A2uiReport.message`. */
export class A2uiError extends Error {
  readonly code: ReportCode;
  readonly path?: string;
  readonly componentId?: string;
  /** See `A2uiReport.isFileMissing`. */
  readonly isFileMissing?: true;

  constructor(code: ReportCode, message: string, { path, componentId, cause, isFileMissing }: A2uiErrorOptions = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'A2uiError';
    this.code = code;
    if (path !== undefined) this.path = path;
    if (componentId !== undefined) this.componentId = componentId;
    if (isFileMissing) this.isFileMissing = true;
  }
}

/**
 * The report for something thrown while the engine or the renderer worked for `componentId`. An error that names a
 * component keeps its own. Text that is not our own stays in `detail`.
 */
export function reportOf(error: unknown, componentId?: string): Omit<A2uiReport, 'surfaceId'> {
  const known = error instanceof A2uiError;
  const id = (known ? error.componentId : undefined) ?? componentId;
  const component = id !== undefined && { componentId: id };
  if (!known) return { code: 'EXECUTION_ERROR', level: 'error', origin: 'renderer', message: 'A component or a function threw.', ...component, detail: error };
  const { code, message, path, cause, isFileMissing } = error;
  return { code, level: 'error', origin: 'message', message, ...(path !== undefined && { path }), ...component, ...(cause !== undefined && { detail: cause }), ...(isFileMissing && { isFileMissing }) };
}

/** One sentence for what the checker found at `path`. It names the place and never the value there. */
export function describeIssue({ kind, expected }: Issue, path: string): string {
  const place = path.slice(1) || 'The message';
  if (kind === 'missing') return `${place} is required.`;
  if (kind === 'type') return `${place} must be ${[expected].flat().map(type => (/^[aio]/.test(String(type)) ? `an ${type}` : `a ${type}`)).join(' or ')}.`;
  return `${place} is not valid (${kind}).`;
}

/**
 * The body of the `error` message for the agent, or undefined for a report that stays on the page: a warning, and
 * anything a callback of the application did.
 */
export function toWireError({ code, level, origin, message, surfaceId, path }: A2uiReport): RendererError | undefined {
  if (level !== 'error' || origin === 'host') return undefined;
  if (code === 'VALIDATION_FAILED' || code === 'UNALLOWED_PARENT' || code === 'UNALLOWED_CHILD') return { code, message, surfaceId, path: path ?? '' };
  return { code, message, surfaceId, ...(path !== undefined && { path }) };
}
