// One wording for an input a command's schema refuses (BB-046, BB-049). The
// schema library's own issue message is never forwarded to a door: for an
// unknown key it carries the caller's text between its own quotes, and its
// phrasing ("Too small: expected number to be >=1") is not the CLI's. The
// reason is built here from the issue's code and the schema's bound, in the
// CLI's words, and a caller's key is quoted through the one renderer.

import type { z } from 'zod';
import { quoteArg } from './render.js';

type Issue = z.core.$ZodIssue;

/** Unknown keys named in one refusal; the rest are counted. */
const KEYS_SHOWN = 5;

/** What the schema calls a type, in the CLI's words. */
const TYPE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  string: 'text',
  number: 'a whole number',
  int: 'a whole number',
  boolean: 'true or false',
});

function valueAt(input: unknown, at: readonly PropertyKey[]): unknown {
  let value = input;
  for (const key of at) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

/** Where an issue is: the input's key (a schema name), or `fallback` for the input as a whole. */
export function issueWhere(issue: Issue, fallback: string): string {
  return issue.path.length > 0 ? quoteArg(issue.path.map(String).join('.')) : fallback;
}

/**
 * Why the schema refuses `input`, as a clause that follows "invalid <where>: ".
 * Bounds and allowed values come from the schema (constants of this CLI);
 * only an unknown key is the caller's text, and it is quoted.
 */
export function issueReason(issue: Issue, input: unknown): string {
  switch (issue.code) {
    case 'unrecognized_keys': {
      const shown = issue.keys.slice(0, KEYS_SHOWN).map((key) => quoteArg(key));
      const more = issue.keys.length - shown.length;
      return `unknown argument${issue.keys.length === 1 ? '' : 's'} ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
    }
    case 'invalid_type': {
      if (issue.path.length > 0 && valueAt(input, issue.path) === undefined) return 'it is required';
      return `it must be ${TYPE_WORDS[issue.expected] ?? 'another kind of value'}`;
    }
    case 'too_small':
      if (issue.origin === 'string') return Number(issue.minimum) <= 1 ? 'it must not be empty' : `it must be at least ${issue.minimum} characters`;
      return `it must be ${issue.minimum} or more`;
    case 'too_big':
      if (issue.origin === 'string') return `it must be at most ${issue.maximum} characters`;
      return `it must be ${issue.maximum} or less`;
    case 'invalid_value':
      return `it must be one of: ${issue.values.map(String).join(', ')}`;
    default:
      return 'it is not a value this input takes';
  }
}
