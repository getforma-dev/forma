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
forma info [--json]     # app root, mode (stack or TypeScript-only), versions, match
forma --version
```

`forma mcp` serves the read-only tools of the command table (today `info`,
`check` and `explain`) to an MCP client over stdio, as the server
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

`forma check` (steps 1.2 and 1.3) is built in `src/commands/check.ts`: a static
check that never runs app code. It reads `admin/build.ts` without running it,
runs each server-rendered entry through the app's own compiler and esbuild
(`write:false`), and prints through the one renderer (`src/core/render.ts`),
which strips and escapes all quoted project text. It joins the command table
in a follow-up change.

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
npm test -- mcp parity mcp-budget      # step 5.1: the MCP door, its parity with the CLI, its budgets
npm run test:slow                      # forma check and forma mcp on scaffolded 3.2.0 templates (needs the registry)
node scripts/check-block.mjs           # the 3.2.1 agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
```

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
