// Runs every case that the profile gives the engine, and says which passed.
import vm from 'node:vm';
import { answerFor, type Outcomes } from '../../../../scripts/agent-ui-profile.mjs';
import { DRIVERS, type Driver } from './drivers/index.js';
import { CHECK_RESULTS } from './expectations.js';
import { isFields, type Case, type Suite } from './suites.js';

/** Long for any case that works, and for the timing cases, which try again for 15 seconds: a case that is not built yet may never end. */
const TIME_LIMIT_MS = 30_000;

export interface Run {
  outcomes: Outcomes;
  /** `suite > case` to what went wrong. */
  failures: Map<string, string>;
  /** The passes of cases that check little: see `checksLittle`. */
  thin: string[];
  seconds: number;
}

/**
 * Runs one case and gives what went wrong, or undefined. A case that throws, crashes or takes too long has failed.
 * The timer of a script is the one thing that stops a loop that never yields.
 */
export async function runCase(testCase: Case, driver: Driver | undefined, rules?: Parameters<Driver>[1], limit = TIME_LIMIT_MS): Promise<string | undefined> {
  if (driver === undefined) return `no driver for ${testCase.action}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slot = '__a2uiCase';
  const scope = globalThis as unknown as Record<string, unknown>;
  try {
    scope[slot] = () => driver(testCase, rules);
    const pending = vm.runInThisContext(`globalThis.${slot}()`, { timeout: limit }) as void | Promise<void>;
    if (pending instanceof Promise) {
      await Promise.race([pending, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer after ${limit} ms`)), limit); })]);
    }
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message || error.name : String(error);
  } finally {
    clearTimeout(timer);
    delete scope[slot];
  }
}

/**
 * Whether almost any engine would pass: the case refuses nothing, and all it expects is that what was sent is there.
 * A deletion, a computed value or a refusal is a real check. So is `null`, upstream's word for a key that is gone.
 */
export function checksLittle(testCase: Case): boolean {
  if (testCase.action === 'schema') return testCase.valid === true;
  if (testCase.action !== 'validate' && testCase.action !== 'process_messages') return false;
  const parts = [testCase, ...(Array.isArray(testCase.steps) ? testCase.steps : [])].filter(isFields);
  if (parts.some(part => part.expectError !== undefined)) return false;
  const sent = JSON.stringify(parts.map(({ messages, payload }) => [messages, payload]));
  const isThere = (value: unknown): boolean => value !== null && sent.includes(JSON.stringify(value));
  return parts.every(({ expect }) => expect === undefined || (isFields(expect) && isFields(expect.surfaces) && Object.values(expect.surfaces).every(surface => {
    if (!isFields(surface) || surface.exists === false || CHECK_RESULTS.some(name => name in surface) || 'dataModel' in surface || 'metadata' in surface) return false;
    return Object.values(surface.components ?? {}).every(component => isFields(component) && Object.values(component).every(isThere));
  })));
}

export async function runSuites(suites: readonly Suite[], drivers: Readonly<Record<string, Driver>> = DRIVERS): Promise<Run> {
  const run: Run = { outcomes: {}, failures: new Map(), thin: [], seconds: 0 };
  const start = performance.now();
  const timed: (() => Promise<void>)[] = [];
  for (const { path, cases } of suites) {
    const outcomes: Record<string, 'passed' | 'failed'> = run.outcomes[path] = {};
    for (const testCase of cases) {
      const answer = answerFor('engine', path, testCase.name);
      if (answer.answer !== 'run') continue;
      const one = async (): Promise<void> => {
        const failure = await runCase(testCase, drivers[testCase.action], answer.rules);
        outcomes[testCase.name] = failure === undefined ? 'passed' : 'failed';
        if (failure !== undefined) run.failures.set(`${path} > ${testCase.name}`, failure);
        else if (checksLittle(testCase)) run.thin.push(`${path} > ${testCase.name}`);
      };
      // The timing cases wait until nothing else runs, and then run one at a time.
      if (testCase.action === 'measure_growth') timed.push(one);
      else await one();
    }
  }
  for (const one of timed) await one();
  run.seconds = (performance.now() - start) / 1000;
  return run;
}
