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

`forma check` (steps 1.2 and 1.3) is built in `src/commands/check.ts`: a static
check that never runs app code. It reads `admin/build.ts` without running it,
runs each server-rendered entry through the app's own compiler and esbuild
(`write:false`), and prints through the one renderer (`src/core/render.ts`),
which strips and escapes all quoted project text. It joins the command table
in a follow-up change.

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

Exit status: 0 clean, 1 tool failure, 2 diagnostics or refusal (an unknown
flag included), 3 environment (version mismatch `CLI-001`, no app or no
install `CLI-003`). Every refusal names its code and the next line to run.

## Development

```sh
npm ci --ignore-scripts
npm run build
npm test                               # builds, then runs every suite
npm test -- project versions           # step 1.1's suites
npm test -- check-fast entries render  # steps 1.2 and 1.3: compiler layer, build.ts reader, renderer
npm test -- info rust-scan             # step 1.7: the app's shape and the Rust scan
npm run test:slow                      # forma check on scaffolded 3.2.0 templates (needs the registry)
node scripts/check-block.mjs           # the 3.2.1 agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
```

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
