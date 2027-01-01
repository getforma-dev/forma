// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { answerFor, judgeRun, suitesFor, type Pending } from '../../../../scripts/agent-ui-profile.mjs';
import { runSuites, type Run } from './harness.js';
import { engineSuites } from './suites.js';

const pending = JSON.parse(readFileSync(resolve(__dirname, 'pending.json'), 'utf8')) as Pending;

function summary({ outcomes, thin, seconds }: Run): string {
  const rows = suitesFor('engine').map(({ path, cases }) => {
    const count = { passed: 0, failed: 0, later: 0, declined: 0 };
    for (const name of cases) {
      const { answer } = answerFor('engine', path, name);
      count[answer === 'run' ? outcomes[path]?.[name] === 'passed' ? 'passed' : 'failed' : answer] += 1;
    }
    return { path, ...count };
  });
  const total = (key: 'passed' | 'failed' | 'later' | 'declined'): number => rows.reduce((sum, row) => sum + row[key], 0);
  const waiting = Object.entries(pending).map(([ticket, suites]) => `${Object.values(suites).flat().length} for ${ticket}`);
  return [
    `A2UI engine conformance, in ${seconds.toFixed(1)} s`,
    ...rows.map(({ path, passed, failed, later, declined }) => `  ${path}: ${passed} passed, ${failed} pending, ${later} later, ${declined} declined`),
    `  total: ${total('passed')} passed, ${total('failed')} pending, ${total('later')} later, ${total('declined')} declined`,
    `  ${thin.length} of the passes check little, because all the case expects is that valid input is taken as it was sent:`,
    ...rows.flatMap(({ path }) => { const count = thin.filter(name => name.startsWith(`${path} > `)).length; return count > 0 ? [`    ${path}: ${count}`] : []; }),
    `  pending: ${waiting.join(', ') || 'none'}`,
  ].join('\n');
}

it('passes every upstream case of the engine that is not pending, and lists as pending only what fails', async () => {
  const run = await runSuites(engineSuites());
  console.log(summary(run));
  // A2UI_CONFORMANCE_DETAILS=1 also prints why each pending case fails, and which passes check little.
  if (process.env.A2UI_CONFORMANCE_DETAILS) console.log([...[...run.failures].map(([name, failure]) => `${name}\n    ${failure.split('\n')[0]}`), ...run.thin.map(name => `${name}\n    checks little`)].join('\n'));
  expect(judgeRun('engine', run.outcomes, pending).map(problem => {
    const failure = run.failures.get(problem.slice(0, problem.lastIndexOf(': ')));
    return failure === undefined ? problem : `${problem}\n    ${failure}`;
  })).toEqual([]);
}, 120_000);
