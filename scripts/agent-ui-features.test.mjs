// Every other check builds the two crates with all their features, so one that needs another by mistake is seen by nobody
// here, and by the first application that takes it alone (FORMA-628).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ROOT, run } from './release-set.mjs';

const { packages } = JSON.parse(run('cargo', ['metadata', '--locked', '--no-deps', '--format-version', '1'], ROOT));

for (const name of ['forma-ag-ui', 'forma-a2ui']) {
  const { features: named, targets } = packages.find(found => found.name === name);
  const features = Object.keys(named).filter(feature => feature !== 'default');
  // The tests and the examples of a feature are those that ask for it and for nothing else. What asks for nothing is
  // built once, with no feature, and what asks for several with all of them, by the tests of the crates.
  const asking = feature => targets.filter(target => target['required-features']?.join() === feature).flatMap(({ kind, name }) => [`--${kind[0]}`, name]);
  const sets = [
    ['no feature', [], ['--all-targets']],
    ...features.map(feature => [feature, ['--features', feature], asking(feature)]),
    ['every feature', ['--all-features'], []],
  ];
  test(`${name} builds with each of its features alone, with none and with all`, async t => {
    assert(sets.length > 3 && sets.some(([title, , more]) => title !== 'no feature' && more.length > 0), JSON.stringify(sets));
    for (const [title, set, more] of sets) {
      await t.test(title, () => {
        // The library by itself first: what the tests depend on turns features of other crates on, and hides what is missing.
        for (const built of [['--lib'], more].filter(({ length }) => length > 0)) {
          const args = ['check', '--locked', '-p', name, '--no-default-features', ...set, ...built];
          const { status, stderr } = spawnSync('cargo', args, { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CARGO_TERM_COLOR: 'never' } });
          assert.equal(status, 0, `cargo ${args.join(' ')}\n${stderr}`);
          assert(!stderr.includes(`warning: \`${name}\` (`), `cargo ${args.join(' ')}\n${stderr}`);
        }
      });
    }
  });
}
