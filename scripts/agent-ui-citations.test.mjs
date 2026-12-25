import assert from 'node:assert/strict';
import test from 'node:test';
import { citedFile, moveCitations } from './agent-ui-citations.mjs';

const PATHS = ['spec/vendor/a/upstream/docs/basic/run.mdx', 'spec/vendor/a/upstream/docs/events/run.mdx', 'spec/vendor/b/upstream/v1/docs/protocol.md', 'spec/vendor/b/upstream/README.md', 'spec/vendor/a/upstream/README.md'];
const [BASIC, EVENTS, PROTOCOL] = PATHS;
const move = (text, changed) => moveCitations(text, new Map(Object.entries(changed)), PATHS);

test('a citation follows its line, and one into a file that did not change stays', () => {
  const changed = { [BASIC]: { before: 'a\nb\nc\nd\n', after: 'a\nnew\nnewer\nb\nc\nd\n' }, [PROTOCOL]: { before: 'x\ny\n', after: 'y\n' } };
  assert.deepEqual(move('`basic/run.mdx:1, 2-3, 4`<br>`events/run.mdx:2` and `b/docs/protocol.md:2`; 3 more', changed),
    { text: '`basic/run.mdx:1, 4-5, 6`<br>`events/run.mdx:2` and `b/docs/protocol.md:1`; 3 more', open: [] });
});

test('a citation of a line that changed is left as it is and named', () => {
  const changed = { [EVENTS]: { before: 'a\nb\nc\n', after: 'new\na\nB\nc\n' } };
  const text = '`events/run.mdx:1, 2` `events/run.mdx:3` `other.md:2`';
  assert.deepEqual(move(text, changed), { text: '`events/run.mdx:1, 2` `events/run.mdx:4` `other.md:2`', open: ['events/run.mdx:1, 2: line 2 changed or went'] });
});

test('a name that two files share is not guessed', () => {
  assert.equal(citedFile('basic/run.mdx', PATHS), BASIC);
  assert.equal(citedFile('run.mdx', PATHS), undefined);
  assert.equal(citedFile('none.md', PATHS), undefined);
  assert.deepEqual(move('`README.md:1`', { [PATHS[3]]: { before: 'a', after: 'b\na' } }), { text: '`README.md:1`', open: ['README.md:1: more than one file has this name'] });
});
