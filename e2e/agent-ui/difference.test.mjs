// What the differ of forma-a2ui sends, applied by the browser's engine: the page has to end where a fresh paint would.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MessageProcessor } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SEED = '483';
const PAIRS = 6_000;
// The catalog of every pair: `CATALOG` in crates/forma-a2ui/tests/support/pairs.rs.
const catalog = catalogFromDocument(JSON.parse(readFileSync(`${ROOT}spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json`, 'utf8')));

/** A page that took these messages without a word. */
function page(where, ...messages) {
  const processor = new MessageProcessor({ catalogs: [catalog] });
  processor.onReport(report => assert.fail(`${where}: ${report.message}`));
  messages.forEach(message => processor.processMessages(message));
  return processor.surface('screen');
}

/** The components of the new surface, and the data. What the old one had besides is named by nothing any more. */
const shown = (surface, ids) => ({ components: ids.map(id => surface.component(id).definition()), data: surface.dataModel.get('/') });

// The time is for Cargo too, which may have to build the example first.
test(`the engine gets from the old surface to the new one, for ${PAIRS} pairs`, { timeout: 900_000 }, async () => {
  const child = spawn('cargo', ['run', '--locked', '--quiet', '--release', '-p', 'forma-a2ui', '--example', 'differences', '--', SEED, String(PAIRS)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  let [pairs, changed] = [0, 0];
  for await (const line of createInterface({ input: child.stdout })) {
    const { old, changes, new: paint } = JSON.parse(line);
    const where = `pair ${pairs}`;
    pairs += 1;
    const ids = paint.createSurface.components.map(({ id }) => id);
    const fresh = shown(page(where, paint), ids);
    assert.equal(fresh.components.includes(undefined), false, where);
    if (changes === null) continue;
    assert.deepEqual(shown(page(where, old, ...changes), ids), fresh, where);
    if (changes.length > 0) changed += 1;
  }
  assert.deepEqual(await exited, [0, null]);
  assert.equal(pairs, PAIRS);
  assert.ok(changed > PAIRS / 2, `only ${changed} pairs differ`);
});
