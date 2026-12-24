// The agent UI documents trace each rule to a test. A row that says its test exists must name a real one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const ROOT = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), 'utf8');

/** Citations in the matrix start with "**Exists:**". Rows of SECURITY.md end with the state "exists". */
const citations = {
  'acceptance-matrix.md': text => [...text.matchAll(/\*\*Exists:\*\* (.+?)(?=<br>| \|)/g)].map(match => match[1]),
  'SECURITY.md': text => [...text.matchAll(/^\|.*\| (.+?) \| exists \|$/gm)].map(match => match[1]),
};

/** What a citation gets wrong: a file that is not there, or a quoted name that none of its files holds. */
function problems(citation) {
  const files = [...citation.matchAll(/`([^`]+\.(?:mjs|ts|rs))`/g)].map(match => match[1]);
  const missing = files.filter(path => !existsSync(new URL(path, ROOT)));
  if (files.length === 0 || missing.length > 0) return missing.length > 0 ? missing : [`no file in: ${citation}`];
  // A name written with %s is a template literal in the test, so each part around it is looked for.
  const sources = files.map(read);
  const names = [...citation.matchAll(/"([^"]+)"/g)].map(match => match[1]);
  return names.filter(name => !sources.some(source => name.split('%s').every(part => source.includes(part))));
}

for (const [document, find] of Object.entries(citations)) {
  test(`${document}: a test that is said to exist is in the file it names`, () => {
    const found = find(read(`docs/design/agent-ui/${document}`));
    assert.ok(found.length > 0, 'the document marks at least one test as existing');
    assert.deepEqual(found.flatMap(problems), []);
  });
}

test('red: a file that is not there, and a name its file does not hold', () => {
  assert.deepEqual(problems('`scripts/agent-ui-absent.test.mjs` > "anything"'), ['scripts/agent-ui-absent.test.mjs']);
  const name = ['a name', 'nobody wrote'].join(' ');
  assert.deepEqual(problems(`\`scripts/agent-ui-vendor.test.mjs\` > "${name}"`), [name]);
});
