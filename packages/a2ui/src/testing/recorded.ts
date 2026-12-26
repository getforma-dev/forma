// The surfaces in a file that the inspector exported, on the page of a test.
import type { Schema } from '../../../shared/check.js';
import { parseRecording } from '../../../shared/recording.js';
import { PERMISSIVE_VALIDATION } from '../engine/validation.js';
import { drawn, loading, openScreen, type TestScreen, type ScreenOptions } from './screen.js';

/** One change of the page. What it means is in inspector/engine.ts. */
interface Action { readonly message?: unknown; readonly end?: string; readonly surfaceId?: string; readonly refused?: boolean }
interface Step extends Action { readonly at: number; readonly call: number }
interface Recording { readonly startedAt: string; readonly locale?: string; readonly timeZone?: string; readonly before: readonly Action[]; readonly steps: readonly Step[] }

const TABLE: Schema = [
  /* 0 */ { p: { format: 'forma-a2ui-recording', version: 1, startedAt: 2, before: 3, steps: 5, locale: 2, timeZone: 2 }, q: 5 },
  /* 1 */ { v: [1] },
  /* 2 */ { t: 'string' },
  /* 3 */ { t: 'array', i: 4 },
  /* 4 */ { p: { surfaceId: 2, refused: 7, end: 2 }, q: 0 },
  /* 5 */ { t: 'array', i: 6 },
  /* 6 */ { p: { at: 8, call: 8, surfaceId: 2, refused: 7, end: 2 }, q: 2 },
  /* 7 */ { t: 'boolean' },
  /* 8 */ { t: 'number' },
];

/**
 * The page as it was at the end of a recording, with what the person typed. `text` is the file that the inspector
 * exported, and `catalogs` are those that the page was built with. The clock, the language and the time zone are the
 * recording's. What the page reported is in `reports()`. Throws a TypeError for any other file.
 */
export async function drawRecording(text: string, catalogs: Parameters<typeof openScreen>[0], options: Omit<ScreenOptions, 'now' | 'locale' | 'timeZone' | 'validation'> = {}): Promise<TestScreen> {
  const { startedAt, locale, timeZone, before, steps } = parseRecording(text, TABLE) as Recording;
  const start = Date.parse(startedAt) || 0;
  let clock = start;
  const screen = openScreen(catalogs, {
    // What the page refused is marked in the file and left out, so nothing is refused by another rule than the page's.
    onOpenUrl: () => false, ...options, validation: PERMISSIVE_VALIDATION, now: () => new Date(clock), ...(locale !== undefined && { locale }), ...(timeZone !== undefined && { timeZone }),
  });
  const { processor } = screen;
  await loading(processor);
  const act = (actions: readonly Action[]): void => {
    let messages: unknown[] = [];
    // The messages between two ends reached the page at once.
    const send = (): void => {
      processor.processMessages(messages);
      messages = [];
    };
    for (const { message, end, surfaceId, refused = false } of actions) {
      if (end !== undefined) {
        send();
        processor.settle(surfaceId);
      } else if (!refused) messages.push(message);
    }
    send();
  };
  act(before);
  // Call by call, as the page was drawn: what a field says of its value depends on what it held when it was first drawn.
  for (let from = 0, to = 0; from < steps.length; from = to) {
    while (steps[to]?.call === steps[from]?.call) to += 1;
    clock = start + (steps[to - 1]?.at ?? 0);
    act(steps.slice(from, to));
  }
  await drawn();
  return screen;
}
