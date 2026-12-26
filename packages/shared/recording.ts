/**
 * Reads the file that the inspector of `@getforma/a2ui` exports, for the testing entries of both packages. Each checks
 * the part it needs. The format is in packages/a2ui/src/inspector/recording.ts.
 */
import { check, type Schema } from './check.js';

/** The recording in the text of a file. Throws a TypeError that says what is wrong with any other text. */
export function parseRecording(text: string, table: Schema): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new TypeError('This is no recording: it is not JSON.');
  }
  const [issue] = check(table, 0, value, 1);
  if (issue) throw new TypeError(`This is no recording that can be read: ${issue.path || 'the whole of it'} is ${issue.kind === 'missing' ? 'missing' : 'not right'}.`);
  return value;
}
