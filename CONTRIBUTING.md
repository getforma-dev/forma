# Contributing to Forma

One repository, two workspaces: the crates (`crates/`, Cargo) and the npm
packages (`packages/`). Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
before your first PR; it explains what each package does, what crosses each
boundary between them and why. If your change touches the emitted bytes, read
[`docs/FMIR-FORMAT.md`](docs/FMIR-FORMAT.md) too: the FMIR layout and the
hydration wire contract are shared byte-for-byte between the compiler, the
walker and the client runtime, and since the merge a change to them is one
pull request here, with its corpus.

## Setup and the gate

```bash
git clone https://github.com/getforma-dev/forma.git
cd forma
npx playwright install chromium   # once
npm run check
```

`npm run check` ([`scripts/check.sh`](scripts/check.sh)) is the gate CI runs
for the coordinated framework packages. The [CLI](packages/cli/README.md#development)
has its own install and test commands. The framework check uses Node 24.22.0 (the pinned build toolchain in `.node-version`) and a stable
Rust toolchain with `rustfmt` and `clippy`. CI runs it in four jobs side by side: `npm run check -- framework`,
`npm run check -- agent-ui`, `npm run check -- agent-ui-pages` and `npm run check -- agent-ui-apps` run one part each, here too. Its steps, for when you want one of them alone:

| Step | Command |
|---|---|
| Install the npm workspace exactly as the lockfile records it | `npm ci --ignore-scripts` |
| The crates: format, lint, tests, docs | `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `cargo test --workspace`, `cargo test -p forma-server --all-features`, `cargo test -p forma-ag-ui -p forma-a2ui --all-features`, `cargo doc --workspace --no-deps` |
| The npm packages: builds and unit suites | `npm run build`, `npm test --workspaces` (or `-w packages/<name>`) |
| Core's gates: types, size, packaging, probe anchors | `npm run typecheck -w packages/core`, `npm run check:size -w packages/core`, `npm run check:pack -w packages/core`, `cd packages/core && node scripts/run-probes.mjs --check` |
| Router types and package exports | `npm run typecheck -w packages/router`, `npm run check:pack -w packages/router` |
| Agent UI packages (experimental): types, exports, sizes, source rules, vendored specs, the renderer in Chromium | `npm run typecheck -w packages/ag-ui -w packages/a2ui -w packages/a2ui-data`, `npm run check:pack -w packages/ag-ui -w packages/a2ui -w packages/a2ui-data`, `node scripts/agent-ui-size.mjs`, `node --test scripts/agent-ui-*.test.mjs`, `npm run test:browser -w packages/a2ui -w packages/a2ui-data` |
| Agent UI against the official AG-UI schema and client (see [`e2e/agent-ui/README.md`](e2e/agent-ui/README.md)) | `npm run build`, `(cd e2e/agent-ui && npm ci --ignore-scripts)`, `node --test e2e/agent-ui/*.test.mjs` |
| The packed `forma-raw-lint` bin, as an application installs it | `node packages/build/scripts/test-raw-lint-bin.mjs` |
| The FMIR contract: this compiler emits the corpus forma-ir has committed, and forma-ir reads it | `npm run emit:corpus -- "$PWD/crates/forma-ir/tests/fixtures/js-emitter"`, then `cargo test -p forma-ir --lib js_emitter_contract`; the fixtures must be unchanged |
| The browser lanes (Chromium): the build package's worker upgrade, the full-stack, SSR and preview-frame lanes, core's own suite | `npm run test:browser -w packages/build`, `npm run test:e2e` (see [`e2e/README.md`](e2e/README.md)), `npm run test:e2e -w packages/core` |
| The parity harness's own tests (FORMA-183): state generator, comparison, serializer, server half, `renderBoth` and the suite (Node 24's type stripping); the corpus run itself is CI's non-blocking `parity` job | `npx tsc --noEmit -p e2e/parity`, `node --test "e2e/parity/tests/*.test.mts"`; the corpus: `node e2e/parity/src/run.mts` (see [`e2e/parity/README.md`](e2e/parity/README.md)) |

CI adds, beside that command, what needs another toolchain, target or
operating system: the crates where `usize` is 32 bits, forma-server with the
release profile, each crate at exactly its declared `rust-version` with the
committed lock (`cargo +1.71 check -p forma-ir --all-targets --locked`,
`cargo +1.85 check -p forma-server --all-targets --locked`), cargo-deny, the
compiler and build package and the crates on Windows, the release workflow's
SR43 lint, and create-app's scaffold gate against the published packages. That
gate also holds N8, the framework's footprint: on Linux, after each template's
`cargo build --release`, it compares the binary and its start with a minimal Axum
binary built from the same lock, reports both differences in the job summary and
the scaffold report, and fails when Forma adds more than 3 MB (3,000,000 bytes) or
100 ms (the median of 15 timed starts, process spawn to the printed
`FORMA_LISTENING` line, against the baseline's median).
[`scripts/n8-size-start.mjs`](scripts/n8-size-start.mjs) holds the method and
[`scripts/n8-size-start.test.mjs`](scripts/n8-size-start.test.mjs) its thresholds,
which need no Rust (`node --test scripts/n8-size-start.test.mjs`); to look at it
locally, set `FORMA_N8=1` with `FORMA_SCAFFOLD_E2E=1`. Every scaffold run
also prints one line of timings (each scaffold CLI call, each owned server's
start, each browser engine) and keeps the rows in the scaffold report; a timeout
in those steps reports how long it ran, how far the scaffold got, whether the
server still answered and the page's own timeline (FORMA-252,
[`scripts/scaffold-diagnostics.mjs`](scripts/scaffold-diagnostics.mjs)). Two
workflows run on their own schedule: core's suite in all three engines
(`e2e-engines.yml`, before a release) and the nightly mutation probes
(`nightly-probes.yml`).

**Skipped checks that are by design.** On a pull request or a push, a CI job
shows "skipped" only when a job it needs has failed, or when `scaffold`'s
`preflight` finds a template pin not yet on npm (a release in progress). A job
skipped for any other reason is a defect in the workflow (FORMA-179).

## Each package's own guide

The gates above are the whole repository's. Each package keeps the guide for
its own code: what to read first, how its tests are shaped, what must not
change. Read the one for the package you touch.

| Package | Guide |
|---|---|
| The crates | [`crates/CONTRIBUTING.md`](crates/CONTRIBUTING.md) |
| `@getforma/core` | [`packages/core/CONTRIBUTING.md`](packages/core/CONTRIBUTING.md) |
| `@getforma/compiler`, `@getforma/build` | Their READMEs; forma-tools' guide is archived at [`docs/archive/`](docs/archive/README.md) |
| `@getforma/router` | [`packages/router/README.md`](packages/router/README.md) |
| `@getforma/cli` | [CLI and MCP development](packages/cli/README.md#development) |
| `@getforma/create-app` | [`packages/create-app/CONTRIBUTING.md`](packages/create-app/CONTRIBUTING.md) |

## Tests

The testing standard is [`docs/TESTING.md`](docs/TESTING.md): eight rules, a
reviewer's checklist, and the citation contract. The two that get PRs sent
back most often:

- **A test must be able to fail.** Break the thing your test covers and watch
  it go red before you open the PR. Say which edit you made in the PR
  description.
- **A `// Verified by:` comment is a claim, not a decoration.** It cites a test
  *name*, and it is honest only if that specific test fails when the property
  breaks.

## Documentation

Docs describe implemented behavior and cite the owning code/tests. Keep the
[documentation index](docs/README.md) current. New measurements name their source
and environment; when summarizing an existing release, cite its actual retained
producer and scope rather than presenting it as a fresh run.

Preserve historical contracts, source snapshots and verification evidence in the
indexed archives; some are executable test inputs. Internal work boards, quota
notes and agent handoffs belong outside the source checkout. User-facing agent
files are product files and may live in the repository: the agents block template
and knowledge bundle in `packages/cli`, and the `AGENTS.md`, `CLAUDE.md` and client
MCP configs that create-app templates or `@getforma/cli` write into apps.
Maintainer material (handoffs, boards, quota notes, personal skills) still stays
outside. Preserve existing records before relocating them and update active links without rewriting old
release manifests or Git history. See [documentation placement](docs/REPOSITORY-LAYOUT.md).

## Workspaces and lockfiles

- `Cargo.lock` is committed, for the root workspace, for the e2e lanes'
  (`e2e/Cargo.lock`) and for the agent UI examples' (`examples/agent-ui/Cargo.lock`). The root lock is made with Cargo's MSRV-aware resolver
  (`CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback cargo generate-lockfile`),
  which honours the lowest `rust-version` among the members (forma-ir's 1.71)
  for the whole graph, so each crate builds its declared Rust with `--locked`
  and the lock the release packs is the one CI tests.
- The npm workspace uses the root `package-lock.json`. The CLI is outside
  the workspace and uses `packages/cli/npm-shrinkwrap.json`. Run
  `npm ci --ignore-scripts` in the corresponding directory. Use `npm install`
  only for intentional dependency changes and explain them in the PR.
- Package names and versions are each package's own; do not bump a version in
  a PR. Add CHANGELOG lines under the package's `## [Unreleased]` heading.

## Releasing

The coordinated packages use one version and one `v*` tag. Versions 3.0 and
3.1 included seven packages. Forma 3.2.0 includes eight with the optional
router. CLI 3.2.x releases use separate `cli-v*` tags.
See [the release runbook](docs/RELEASING.md) for version
preparation, packed verification, the two publishing environments and partial
release recovery. Dry-run rehearsals cannot publish a live milestone.

## Pull requests

1. Branch from `main`.
2. Add tests that would fail without your change.
3. `npm run check` clean, or the steps of it your change can affect, named in
   the PR.
4. Update the affected package's CHANGELOG under `[Unreleased]`, and any
   document whose claims your change makes untrue.
5. Describe the mutation probe you ran against your new tests.

## Dependency policy (FORMA-117)

Run `bash scripts/install-deps.sh` to install the committed npm graph without lifecycle scripts.
The repository's `.npmrc` keeps ordinary installs scripts-off too. `allowScripts` records the
reviewed esbuild versions; current builds use its locked optional platform binaries without
running any install hook. A new native dependency must prove it builds under this policy.
The templates ship `_npmrc` (npm excludes `.npmrc` from tarballs); scaffolding restores its name.

`bash scripts/check-advisories.sh` audits production npm dependencies for the workspace and both
templates, then the locked Rust graph. It explicitly fetches the advisory DB, so an unavailable
source fails instead of accepting stale data. The CI deny job also checks the e2e graph and all
Cargo license/source rules. `advisories.yml` repeats the check weekly; Dependabot maintains the
GitHub Action SHA pins. Each pin ends with a three-part `# vX.Y.Z` comment meant to name the
release that SHA is. `scripts/check-supply-chain.rb` checks the comment's shape, not that it
names that SHA's release: a `# vX` or `# vX.Y` comment fails because it names a major or minor
line. Dependabot keeps a comment matched only while it already matches: a bump rewrites a
comment that ends with a version tagged at the old SHA to the new SHA's most specific tag, and
leaves any other comment unchanged. That tag is three-part for every pinned action but one,
`dtolnay/rust-toolchain`, which publishes its toolchains as force-pushed branches and whose one
tag and release, `v1`, moves with its master tip; it is pinned to a commit in its master
history as `# master` with an explicit `toolchain:` input. cargo-deny 0.20.2 is installed with
its published lockfile.

Dependency security updates for active npm projects remain enabled. The root
Vite override selects the patched 7.x line; upgrading to Vite 8/Vitest 5 is a
separate compatibility change, including the benchmark API and matching coverage
provider. Update Vitest and `@vitest/coverage-v8` together when their peer contract
requires it; do not bypass npm's peer resolution.

`docs/archive/**` contains historical dependency snapshots, including files bound
to recorded evidence. The Dependabot configuration explicitly lists their npm
manifest directories and ignores update PRs there; security alerts remain visible.
Those files are not current installations. Retain their bytes and update the
active dependency graph instead. Keep the archive directory list current when
adding a snapshot. CI checks its coverage and rejects wildcard ignores covering
active packages/templates. The hosted updater once omitted the configured ignore
conditions immediately after a policy change; if another archive-only PR appears,
inspect its updater job before closing it without merging. Local policy checks
cannot guarantee the hosted service applies the configuration.

Routine minor/patch updates to GitHub-owned Actions are grouped to avoid redundant
CI campaigns. Major changes still need compatibility review. Keep all uses pinned
to full commit SHAs, including less frequently exercised jobs.

For a red dependency PR, inspect the failed step before treating it as an upgrade
regression. An npm 503/timeout is an unavailable dependency service; a vulnerability,
peer conflict or failed test is a different failure. Retain original logs, verify
registry recovery and rerun only failed jobs on an unchanged reviewed head.
Do not retry a repeated browser failure without investigation, suppress audits,
accept stale advisory data or waive downstream checks that were skipped. The
published-version metadata preflight retries transient failures within a shared
budget; persistent registry failures remain errors. Audits remain fail-closed.

A CSS build requires a local `@tailwindcss/cli`; builds never fetch it with `npx`. `alien-signals`
is pinned exactly to 3.1.2. The private workspace uses the pinned Node build toolchain while
Node 22/24 compatibility jobs exercise the published packages' Node 22 floor. The dated
policy adds Node 26 on 2026-10-28; maintenance gates continue using `.node-version`.


## Application size policy

Framework qualification sets `FORMA_SIZE_POLICY=framework`; application
`sizeBudgets` overrides cannot relax its shipped regression ceilings. Tests of
application policy explicitly select `application` within isolated test scopes.
For consumer work, inspect the import graph and try a bounded safe optimization
before proposing a route override. Record bytes, behavior, alternatives and
tradeoffs; never raise budgets automatically after a failure. See
[application budgets](packages/build/README.md#application-size-policy-forma-232).
