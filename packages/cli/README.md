# @getforma/cli

The `forma` command for Forma Stack applications and the coding agents that
work in them: it finds the app, checks that its installed Forma packages and
crates match the CLI's own minor, and (in later steps) checks, verifies and
explains Forma code, and writes the managed `AGENTS.md` block.

**Unreleased.** The package is marked `private` until its release wiring lands
(plan step 4.1); nothing here is on npm yet. It stays outside the repository's
npm workspaces until 3.3.0, with its own `npm-shrinkwrap.json` and CI job.

For coding agents today, read the agents page:
<https://getforma.dev/docs/3.2/agents/>.

## What works now

```sh
forma info [--json]     # app root, mode, versions, match; pages, modes, Rust structs, navigation groups
forma --version
```

`forma mcp` serves the read-only tools of the command table (today `info`,
`check`, `explain` and `docs`) to an MCP client over stdio, as the server
`forma-stack`. It serves the app it is installed in and nothing else, so a
client launches it from the app root with
`node admin/node_modules/@getforma/cli/bin/forma.js mcp`; run from anywhere
else (an npx cache, a global install, this checkout) it refuses with `CLI-015`.
It has no `--root` flag (D53): a client that needs an absolute line uses the
absolute path of the app's `admin/node_modules/@getforma/cli/bin/forma.js`,
and that path fixes the root.

| Code | Exit | Meaning | Next |
|---|---|---|---|
| `CLI-015` | 3 | `forma mcp` started outside `<root>/admin/node_modules` | `node admin/node_modules/@getforma/cli/bin/forma.js mcp` |

`forma check [--no-types] [--cursor N]` (steps 1.2-1.5) is built in
`src/commands/check.ts`: a static check that never runs app code. It reads
`admin/build.ts` without running it and reports three layers, in this order:

- `compiler`: each server-rendered entry through the app's own compiler and
  esbuild (`write:false`);
- `lint` (`src/core/lint.ts`): `CHECK-101`, a signal or memo that can change
  read once as a JSX child or non-event attribute (the rule of the 3.3
  compiler's `BUILD-304`, skipped when the installed compiler has it), on every
  entry and the modules it imports; `CHECK-102` (a note), a mounted SSR page
  missing from `ssrEntryPoints`;
- `types` (`src/core/types.ts`): the app's own TypeScript over its
  `tsconfig.json` with `noEmit`, each error as `TS<number>` at file:line:col,
  warm on a second call in the same process; `--no-types` skips it.

Everything prints through the one renderer (`src/core/render.ts`), which strips
and escapes all quoted project text. A layer the app has nothing for (no
compiler, no `build.ts`, no `typescript`) is `n/a`, with one info line; so is
a types layer that fails (a `typescript` without the JS API, an exception
inside TypeScript), and the compiler and lint findings are kept.

`forma check` exits 2 only when an error-severity finding exists (D45). Notes
and warnings (`CHECK-102`, a non-strict compiler note, a TypeScript warning)
are listed, but the check exits 0 with `ok: true` (`done` stays false).

`forma info` lists each page `admin/build.ts` declares: its route, the mode
build.ts declares (`ssr` or `browser`), the mode the last build left in
`admin/dist/manifest.json` (`ssr`, `browser` or `missing`), its entry and the
`#[derive(PageProps)]` struct it binds in `src/main.rs` (a read-only text scan,
`src/core/rust-scan.ts`; never cargo). Navigation groups show their owners and,
from the manifest, their outlets. A page declared `ssr` that the last build left
in browser mode is flagged `CLI-007` with the SSR build as the next line. What
cannot be read is `unknown` or `missing`, never a guess. A navigation layout
owner (the native-router shell at `/_layout`) is never an HTTP route: it carries
`layout_owner: true` and reads `layout (not a route)` even before the first
build, never "route not in main.rs".

A flag never fails `forma info` (decision D45): a `CLI-007` page keeps exit 0
and adds its next line. Only a version mismatch (`CLI-001`) or a refusal
changes the exit status.

The whole answer stays within the renderer's 12,000-character cap, text and
JSON alike, as `forma check` does: at most 200 pages from `--cursor`, at most
32 navigation groups, 64 owners and 64 outlets per group and 64 fields per
struct, then fewer until it fits. Any cut sets `truncated: true` and says what
was left out in an `info` line; `pages_total` counts every page, and when more
pages follow, `cursor` and a `forma info --cursor <n>` next line name the rest.

Exit status: 0 clean, 1 tool failure, 2 error findings or refusal (an unknown
flag included), 3 environment (version mismatch `CLI-001`, no app or no
install `CLI-003`). `forma docs` refuses an unknown slug or anchor with
`CLI-016` (exit 2, next `forma docs`). Every refusal names its code and the
next line to run.

## Development

```sh
npm ci --ignore-scripts
npm run build
npm test                               # builds, then runs every suite
npm test -- project versions           # step 1.1's suites
npm test -- check-fast entries render  # steps 1.2 and 1.3: compiler layer, build.ts reader, renderer
npm test -- lint types                 # steps 1.4 and 1.5: CHECK-101/102, the TypeScript layer
npm test -- info rust-scan             # step 1.7: the app's shape and the Rust scan
npm test -- docs-bundle                # step 3.1: forma docs, the docs bundle, doc pointers
npm test -- recipes skill              # step 3.4: the eight recipes, their validator, the forma-stack skill
npm test -- mcp parity mcp-budget      # step 5.1: the MCP door, its parity with the CLI, its budgets
npm run test:slow                      # forma check and forma mcp on scaffolded 3.2.0 templates (needs the registry), tarball size
node scripts/check-block.mjs           # the 3.2.1 agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
node scripts/check-recipes.mjs         # the recipes: budget, links, commands, target template
node scripts/check-skill.mjs           # the forma-stack skill
```

`knowledge/3.2.0/docs/` holds the bundled docs (`forma docs`). The mono docs
regenerate from tag v3.2.0 with `npm run bundle-knowledge -- --tag v3.2.0`; the
getforma-site guides change only by an explicit re-vendor from a site commit:

```sh
npm run bundle-knowledge -- --tag v3.2.0 --vendor-site <site checkout> --commit <sha>
```

`knowledge/3.2.0/recipes/` holds the eight recipes (`forma docs recipes`,
`forma docs recipes/<name>`), written by hand for apps made by
`create-app@3.2.0`. They are the source: edit a recipe, then rerun
`npm run bundle-knowledge -- --tag v3.2.0`, which carries them, writes
`recipes/index.json` and rehashes the manifest (`--check` fails until you do).
Each recipe stays within 1,200 tokens, estimated as ceil(characters / 4).

`skills/forma-stack/SKILL.md` is the portable skill for 3.2.1: the install
lines, the CLI loop and the done rule.

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
