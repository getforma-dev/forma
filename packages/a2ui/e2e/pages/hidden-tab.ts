// A page that reads answers of a real server, and says how late it was. `hidden-tab.spec.ts` opens it in a tab that nobody sees.
import { createAgUiClient } from '../../../ag-ui/src/index.js';

/** How long a turn takes that waits for a timer, when a few timers have set each other. */
async function longestTimer(): Promise<number> {
  let longest = 0;
  for (let count = 0; count < 7; count++) {
    const start = performance.now();
    await new Promise(resolve => setTimeout(resolve));
    longest = Math.max(longest, performance.now() - start);
  }
  return longest;
}

/** Keeps the page busy, as drawing does. */
const draw = (ms: number): void => { for (const end = performance.now() + ms; performance.now() < end;); };

interface Read { status: string; events: number; endedLate: number }

/** Reads one answer, with so much work for each event. The server says in each event when it sent it. */
async function read(work: number): Promise<Read> {
  let events = 0;
  let sent = 0;
  // It ends an answer that is read far too late, so that the test can say so.
  const { status } = await createAgUiClient({ url: '/run', families: [], limits: { responseTimeoutMs: 10_000 } }).run({ threadId: 't', runId: 'r', messages: [] }, {
    onEvent(event) {
      if (event.type !== 'RAW') return;
      events += 1;
      sent = event.event as number;
      draw(work);
    },
  });
  return { status, events, endedLate: status === 'finished' ? Date.now() - sent : Number.MAX_SAFE_INTEGER };
}

/** The first that is in time, or the best of those that half a minute has room for: what else runs on the computer can only make it later. */
async function best(work: number): Promise<Read> {
  let best = await read(work);
  for (const end = performance.now() + 30_000; best.endedLate >= 1000 && performance.now() < end;) {
    const next = await read(work);
    if (next.endedLate < best.endedLate) best = next;
  }
  return best;
}

let timer = 0;
for (const end = performance.now() + 20_000; timer < 500 && performance.now() < end;) timer = await longestTimer();
const seen = document.visibilityState;
const light = await best(0);
const heavy = await best(110);
await fetch('/report', { method: 'POST', body: JSON.stringify({ seen, timer, light, heavy }) });
