import { check } from '../../shared/check.js';
import { ReaderError } from './failure.js';
import { AG_UI_SCHEMA, EVENT, RUN_AGENT_INPUT } from './generated/schema.js';
import type { Event as AgUiEvent, RunAgentInput } from './generated/types.js';
import { LimitError, nestsDeeper } from './limits.js';

/** Something the standard describes is missing or holds a wrong value. Its message names the place, never the value. */
export class MalformedEventError extends ReaderError {
  constructor(message: string) {
    super({ kind: 'malformed', message });
  }
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/'));

/** Removes the value at `path`. A list keeps its other places until the end, so that every path stays true. */
function removeAt(root: unknown, path: string, lists: Set<unknown[]>): void {
  const keys = path.slice(1).split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
  const last = keys.pop() ?? '';
  let holder = root as Record<string, unknown> | undefined;
  for (const key of keys) holder = holder?.[key] as Record<string, unknown> | undefined;
  if (Array.isArray(holder)) {
    lists.add(holder);
    holder[Number(last)] = undefined;
  } else if (holder) delete holder[last];
}

/**
 * Holds `value` to the schema by the standard's rule: what is unknown is removed with a warning, and what is
 * known and malformed is an error. An unknown value in a required place takes the value around it along, and
 * one in a list leaves the list. Gives `undefined` when nothing is left. The caller's value is not changed.
 */
function conform(place: number, name: string, value: unknown, maxDepth: number, warn: (code: string) => void): unknown {
  if (nestsDeeper(value, maxDepth)) throw new LimitError('maxJsonDepth', maxDepth);
  let issues = check(AG_UI_SCHEMA, place, value);
  let kept: unknown;
  const removed = new Set<string>();
  const lists = new Set<unknown[]>();
  while (issues.length > 0) {
    const removals = issues.flatMap(({ path, kind, expected }) => {
      const wasRemoved = removed.has(path);
      if (kind === 'variant' || (kind === 'missing' && wasRemoved)) return [parentOf(path)];
      // One allowed value is a constant of the definition. Several are a closed set, which may grow.
      if (kind === 'unknown' || (kind === 'value' && Array.isArray(expected) && expected.length > 1)) return [path];
      // An emptied place in a list.
      if (wasRemoved) return [];
      throw new MalformedEventError(`${name}${path}: ${kind}${typeof expected === 'string' ? `, expected ${expected}` : ''}`);
    });
    if (removals.length === 0) break;
    kept ??= structuredClone(value);
    for (const path of removals) {
      if (path === '') return undefined;
      if (removed.has(path)) continue;
      removed.add(path);
      removeAt(kept, path, lists);
      warn(`stripped:${name}${path}`);
    }
    issues = check(AG_UI_SCHEMA, place, kept);
  }
  for (const list of lists) {
    let length = 0;
    for (const item of list) if (item !== undefined) list[length++] = item;
    list.length = length;
  }
  return kept ?? value;
}

/** The payload as an event application code may see, or `undefined` for one of an unknown type. */
export function enforce(payload: unknown, maxDepth: number, warn: (code: string) => void): AgUiEvent | undefined {
  const type = (payload as { type?: unknown } | null | undefined)?.type;
  const name = typeof type === 'string' ? type : 'event';
  const event = conform(EVENT, name, payload, maxDepth, warn);
  if (event === undefined) warn(`dropped-event:${name}`);
  return event as AgUiEvent | undefined;
}

/** The request as it may be sent. */
export function enforceInput(input: unknown, maxDepth: number, warn: (code: string) => void): RunAgentInput {
  return conform(RUN_AGENT_INPUT, 'request', input, maxDepth, warn) as RunAgentInput;
}
