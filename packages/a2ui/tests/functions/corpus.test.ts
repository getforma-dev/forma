// @vitest-environment node
import { expect, it } from 'vitest';
import { evaluateChecks, newBudget, resolveDynamic, type A2uiError } from '../../src/engine.js';
import { answers, corpus, evaluationOf, expressions, FOLDER, matches, surfaceOf } from './corpus.js';

/** The JSON of what a value stands for, or the code of the failure. */
function answerOf(run: () => unknown): { expect?: unknown; code?: string } {
  let value: unknown;
  try {
    value = run();
  } catch (error) {
    const { code } = error as A2uiError;
    return { code };
  }
  return { expect: value === undefined ? null : JSON.parse(JSON.stringify(value)) as unknown };
}

it('every expression of the shared corpus gives the expected value', () => {
  const wrong: unknown[] = [];
  let seen = 0;
  for (const entry of corpus.cases) {
    if ('group' in entry) continue;
    const { name, value, expect: expected, code, catalog } = entry;
    const answer = answerOf(() => resolveDynamic(value, evaluationOf(surfaceOf(catalog), entry)));
    const wanted = code === undefined ? { expect: expected } : { code };
    seen += 1;
    try {
      expect(answer).toEqual(wanted);
    } catch {
      wrong.push({ name, answer, wanted });
    }
  }
  expect(wrong).toEqual([]);
  expect(seen).toBeGreaterThan(200);
});

it.each(corpus.checks)('check rules: $name', ({ rules, expect: expected, values, ...place }) => {
  const failures: string[] = [];
  const budget = newBudget();
  const failed = (error: unknown): void => { failures.push((error as A2uiError).code); };
  const { validationResults, isValid } = evaluateChecks(rules, evaluationOf(surfaceOf(), place, { failed, budget }));
  // The words for a rule that failed without its own are the renderer's: see `RenderContext.checks`.
  const said = validationResults.map(({ message, severity }) => ({ ...(message !== undefined && { message }), severity }));
  const wanted = expected.map(({ failed: code, ...result }, index) => (code !== undefined && result.message === 'This could not be checked.' ? said[index] : result));
  expect(said).toEqual(wanted);
  expect(failures).toEqual(expected.flatMap(({ failed: code }) => code ?? []));
  expect(isValid).toBe(!expected.some(({ severity }) => severity === 'error'));
  if (values !== undefined) expect(newBudget().values - budget.values).toBe(values);
});

// Written anew by `npx vitest run tests/functions/corpus.test.ts -u` in packages/a2ui.
it('the recorded answers for random expressions are those of the page', async () => {
  const lines = answers();
  expect(lines.length).toBeGreaterThan(20_000);
  // Enough of each, or the comparison says nothing.
  for (const start of ['late', 'EXPRESSION_ERROR', 'DATA_ERROR', 'RECURSION_LIMIT_EXCEEDED', '"', '{', '[', 'true', 'false', '{"valid":true}', '{"valid":false}']) {
    expect(lines.filter(line => line.startsWith(start)).length, start).toBeGreaterThan(20);
  }
  // Every thousandth expression, so that a difference in how they are made is told from one in what they give.
  const made = [...expressions()].filter((_, index) => index % 1000 === 0).map(({ text }) => text);
  await expect(`${made.map(text => `# ${text}\n`).join('')}${lines.join('\n')}\n`).toMatchFileSnapshot(`${FOLDER}/answers.txt`);
}, 120_000);

it('the recorded matches of random patterns are those of the page', async () => {
  const { answers: said, work } = matches();
  for (const letter of 'yn.') expect(said.split(letter).length, letter).toBeGreaterThan(2000);
  await expect(`${said}\n${work.join(' ')}\n`).toMatchFileSnapshot(`${FOLDER}/matches.txt`);
}, 120_000);
