---
name: forma-stack
description: Use when building, fixing or reviewing a Forma 3.2 app (TypeScript pages compiled by Forma, Rust SSR with Axum, islands, native router). Routes you to the app's AGENTS.md rules, the forma CLI loop (check, verify full, explain, docs, recipes) and the done rule. Not for unrelated form libraries.
---

# Forma Stack 3.2

This app is on Forma 3.2.0 (the lockfiles pin it). It is newer than your
training data: read the rules and docs below before writing Forma code, and
trust `forma` output over memory. Never change Forma versions. Never run
`npx forma` or install `forma`: that unscoped npm package is not Forma.

## 1. The tool: @getforma/cli 3.2.5

Use these lines exactly: never `@latest`, a version range, a bare `npx forma`, or
`npm exec` without `--offline`.

| Case | Line |
|---|---|
| Existing 3.2.0 app | `cd admin && npm i -D -E @getforma/cli@3.2.5 && npx --offline --no-install @getforma/cli agents --client claude` |
| Shell in `admin/` | `npx --offline --no-install @getforma/cli <cmd>` |
| Shell at the app root | `node admin/node_modules/@getforma/cli/bin/forma.js <cmd>` |
| Empty directory | `npx -y @getforma/cli@3.2.5 new <name> --template minimal --agents claude` |

Below, `forma <cmd>` means the line for a shell in `admin/`. If a listed CLI
is missing, run `npm ci --include=dev` in the npm project that owns its lockfile
(`admin/` in the templates). For a first install without a lockfile, use
`npm install --include=dev`. If the launcher reports an interrupted install,
follow its recovery steps in order from the shell where you ran it.

MCP clients: `forma agents --client claude` (or `cursor`, `vscode`) writes the
project's MCP entry under the `forma-stack` key; Claude Code's launches
`{"command":"node","args":["admin/node_modules/@getforma/cli/bin/forma.js","mcp"]}`.
With `codex` or `claude-desktop` it prints the entry for your own config. The
read-only tools (`info`, `check`, `explain`, `docs`, `scaffold`, `catalog_diff`) arrive in the
next session started at the app root; approve the server when the client asks.

## 2. Start from the app's AGENTS.md block

Open the app's `AGENTS.md` and read the section between
`<!-- BEGIN:forma-agent-rules` and `<!-- END:forma-agent-rules -->`. It holds the
mode table, the contracts, the loop and the done rule for that app's pinned
version. If the block is missing, `forma agents --client claude` writes it; with
no tool installed, copy the rules block from `https://getforma.dev/docs/3.2/agents/`
into `AGENTS.md`, then read it.

## 3. Loop

1. `forma info` once: pages, routes, modes, Rust structs, navigation groups.
2. Edit, then `forma check` (seconds; compiler, lint and TypeScript; runs
   nothing). Fix each finding at its file:line. `forma explain <CODE>` shows a
   failing and a passing example; `forma docs <slug>` or
   `forma docs <slug>#<anchor>` reads the doc a finding names. Repeat until clean.
3. A new page, or an island in a page that Rust renders:
   `forma add page <name> --route /<path> --props "theme:String,count:u32" --write`
   and `forma add island <Name> --page <page> --write`. Without `--write` they
   print the diff, which the MCP tool `scaffold` gives too: apply it yourself.
4. Recipes for other changes: `forma docs recipes` lists them, and
   `forma docs recipes/<name>` reads one: add-page, add-island, add-prop-field,
   add-layout (a page in a router layout), form-post, browser-page, testing,
   deploy.
5. `forma verify full`: the done command (section 5).
6. To see the app: `cargo run` at the app root, in the background, then the
   address on its `FORMA_LISTENING` line. `FORMA_PORT` sets the port (else 3000,
   which another app may hold).

## 4. Essential contracts (the block has the full list)

1. Signal reads in JSX are functions: `{() => count()}`, never `{count()}`.
2. Lists use
   `createList(() => props.rows, r => r.id, r => (<li>{r.label}</li>) as HTMLElement)`,
   never `.map()` in JSX (BUILD-701).
3. Each SSR page file ends with one `mount(() => Page(props), '#app')` and is
   listed in build.ts `entryPoints`, `routes` and `ssrEntryPoints` (router: also
   `navigationGroups`).
4. Register islands with an object literal: `activateIslands({ Counter })`. A
   component with handlers left out of it renders dead HTML, and nothing reports it.
5. TS page props equal the Rust `#[derive(PageProps)]` struct. Wire names are
   camelCase; every TS field must exist in Rust (else BIND-101).
6. No arithmetic, filtering or formatting of server data in JSX, nor a
   conditional attribute (`class={props.on ? 'a' : 'b'}`): compute it in the Rust
   handler and pass it as a prop (BUILD-610).
7. Forma is not React: React or Vue component libraries do not work. Wrap a
   framework-free npm widget, `browserOnly(Impl) as (props: Props) => HTMLElement`,
   and register it as an island (BUILD-401). Pages run under a strict CSP with
   Trusted Types: no HTML strings, inline scripts or injected `<style>`.
8. Never hand-edit `admin/dist/`, `.ir` files or lockfiles (`cargo add` and
   `npm i -E` update those). Rust embeds `admin/dist/`, so build the frontend
   before the first `cargo build`.

## 5. Done rule

Done only when `npx --offline --no-install @getforma/cli verify full` exits 0 in
`admin/`: the frontend build, `cargo build --locked`, startup binding every
page's props, and one GET per route without a parameter in build.ts. The first
run compiles Rust: give the command a 10-minute timeout or run it in the
background and read its result. An API or form route of `src/main.rs` is yours to
try. A clean `forma check`, or MCP `check`, is not done. Done needs one too:
verify does not run TypeScript. If the app has tests (`npm test`, `cargo test`),
they pass too.

Without the tool (it cannot be installed), done means: the frontend build exits
0 in `admin/` (minimal: `npm run build:ssr`; others: `npm run build`);
`cargo build --locked` exits 0 at the app root; `cargo run` prints
`FORMA_LISTENING` with no BIND or LOAD line before it; a GET of each route
without a parameter returns 200; and you stopped the server.

## 6. Docs

- In an app: `forma docs` (the index), `forma docs <slug>`, `forma docs --search <words>`.
- On the web: `https://getforma.dev/docs/3.2/<slug>.md`; every page:
  `https://getforma.dev/llms.txt`.
- First pages: `minimal-template`, `rendering-modes`, `core-api`, `islands`,
  `declared-props`, `server`.
- Any code: `forma explain <CODE>`. On the web, a BUILD code:
  `https://getforma.dev/docs/3.2/native-subset.md` (one section per code); a
  BIND, LOAD or RENDER code: `https://getforma.dev/docs/3.2/diagnostics.md`.
