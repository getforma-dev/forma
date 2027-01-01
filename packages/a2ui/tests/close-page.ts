// A browser that closes a page drops its timers. Node keeps them, and one that goes off after a test file's document is
// gone fails the whole run, on a slow machine only. So what is still waiting after the last test of a file is dropped.
import { afterAll } from 'vitest';

const { setTimeout: start, clearTimeout: stop } = globalThis;
const waiting = new Set<ReturnType<typeof start>>();
globalThis.setTimeout = Object.assign((run: (...given: unknown[]) => void, after?: number, ...given: unknown[]) => {
  const timer = start(() => {
    waiting.delete(timer);
    run(...given);
  }, after);
  waiting.add(timer);
  return timer;
}, start) as typeof start;

afterAll(() => waiting.forEach(timer => stop(timer)));
