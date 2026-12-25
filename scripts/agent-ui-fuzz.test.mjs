// A fuzz target that no workflow names never runs, and a lockfile that was forgotten stops all of them at night.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const all = (text, pattern) => [...text.matchAll(pattern)].map(([, name]) => name).sort();

test('every fuzz target of the agent UI has its seeds, its binary, its night and its row', () => {
  const targets = readdirSync(new URL('../fuzz/agent-ui/fuzz_targets', import.meta.url)).map(file => file.replace(/\.rs$/, '')).sort();
  assert.ok(targets.length > 5);
  const [, matrix] = /\n  agent-ui:[^]*?target: \[([^\]]*)\]/.exec(read('.github/workflows/fmir-fuzz.yml'));
  assert.deepEqual(matrix.split(', ').sort(), targets);
  assert.deepEqual(all(read('fuzz/agent-ui/Cargo.toml'), /\[\[bin\]\]\nname = "(\w+)"/g), targets);
  assert.deepEqual(all(read('fuzz/agent-ui/src/seeds.rs').split('const BASIC')[0], /\("(\w+)", \w+\(\)\)/g), targets);
  assert.deepEqual(all(read('fuzz/agent-ui/README.md').split('## The page')[0], /^\| `(\w+)` \|/gm), targets);
});

test('the lockfile of the fuzz targets knows what the two crates depend on', () => {
  const packages = new Map(read('fuzz/agent-ui/Cargo.lock').split('[[package]]').map(block => [/name = "([^"]+)"/.exec(block)?.[1], block]));
  for (const crate of ['forma-a2ui', 'forma-ag-ui']) {
    const manifest = read(`crates/${crate}/Cargo.toml`);
    const [, dependencies] = /\n\[dependencies\]\n([^]*?)\n\[/.exec(manifest);
    // An optional one is not in the lockfile until a target asks for its feature.
    const names = all(dependencies, /^([\w-]+)[ .](?!.*optional = true)/gm);
    assert.ok(names.includes('serde_json'), crate);
    const block = packages.get(crate);
    assert.match(block, new RegExp(`version = "${/^version = "([^"]+)"/m.exec(manifest)[1]}"`));
    const says = 'run cargo metadata --manifest-path fuzz/agent-ui/Cargo.toml, and commit its lockfile';
    assert.deepEqual(names.filter(name => !block.includes(` "${name}`)), [], says);
  }
});
