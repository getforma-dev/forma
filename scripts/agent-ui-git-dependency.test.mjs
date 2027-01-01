// Before the first release a git dependency is the way to use the agent UI crates. Cargo then reads every `Cargo.toml`
// in the repository, and prints an error for each that is no manifest, with every command of the application (FORMA-612).
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, run } from './release-set.mjs';

/** What `cargo check` prints in an application that takes one crate from a repository with these files of this one, and `more`. */
function printed(files, more = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'forma-git-dependency-'));
  try {
    const write = (path, text) => { mkdirSync(dirname(join(scratch, path)), { recursive: true }); writeFileSync(join(scratch, path), text); };
    for (const file of files) {
      // The crate that the application takes has no dependency, so that nothing is asked of a registry. Cargo looks for
      // the sources of a package and does not read them.
      if (file.endsWith('.rs')) write(`forma/${file}`, '');
      else { mkdirSync(dirname(join(scratch, 'forma', file)), { recursive: true }); copyFileSync(join(ROOT, file), join(scratch, 'forma', file)); }
    }
    for (const [file, text] of Object.entries(more)) write(`forma/${file}`, text);
    write('forma/taken/Cargo.toml', '[package]\nname = "taken"\nversion = "0.1.0"\nedition = "2021"\n');
    write('forma/taken/src/lib.rs', '');
    const git = (...args) => run('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], join(scratch, 'forma'));
    git('init', '--quiet');
    git('add', '--all', '--force');
    git('commit', '--quiet', '--message', 'as it is');
    write('app/Cargo.toml', `[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n[dependencies]\ntaken = { git = "${pathToFileURL(join(scratch, 'forma'))}" }\n[workspace]\n`);
    write('app/src/main.rs', 'use taken as _;\nfn main() {}\n');
    const env = { ...process.env, CARGO_HOME: join(scratch, 'cargo'), CARGO_TARGET_DIR: join(scratch, 'target'), CARGO_TERM_COLOR: 'never' };
    // The second time nothing is fetched, and Cargo reads the manifests again.
    return [1, 2].map(() => {
      const { status, stderr } = spawnSync('cargo', ['check'], { cwd: join(scratch, 'app'), env, encoding: 'utf8' });
      assert.equal(status, 0, stderr);
      return stderr;
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const tracked = run('git', ['ls-files', '--', '*Cargo.toml', '*.rs']).trim().split('\n').filter(file => /(^|\/)Cargo\.toml$|\.rs$/.test(file));

test('Cargo says nothing of a template to whoever takes a crate from this repository by git', () => {
  assert(tracked.includes('packages/create-app/templates/minimal/Cargo.toml'));
  for (const said of printed(tracked)) {
    assert.match(said, /Finished/);
    assert.doesNotMatch(said, /^(error|warning)|Cargo\.toml/m);
  }
});

test('red: a manifest that names no package is one error with every command', () => {
  const more = { 'templates/some/Cargo.toml': '[package]\nname = "{{PROJECT_NAME}}"\nversion = "0.1.0"\n' };
  for (const said of printed([], more)) assert.match(said, /^error: invalid character `\{` in package name/m);
});
