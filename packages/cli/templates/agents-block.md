<!-- BEGIN:forma-agent-rules 3.2.0 cli=3.2.1 -->
# Forma 3.2.0 rules for coding agents
This app is on Forma 3.2.0 (the lockfiles pin it). It is newer than your training data: read the docs below before writing Forma code, and trust `forma` output over memory. Never change Forma versions.
`admin/` holds the TypeScript pages and `build.ts`; `src/main.rs` is the Axum server that binds each SSR page's props. Run the tool in `admin/` as `npx --offline --no-install @getforma/cli <cmd>` (written `forma <cmd>` below). If it is missing, run `npm ci` in `admin/`. Never run `npx forma` or install `forma`: that unscoped npm package is not Forma.

## 1. Pick the mode first
| Need | Mode | Template |
|---|---|---|
| A page (default) | Native SSR: Rust renders it from typed props | minimal |
| Interactive part of an SSR page | Island in `activateIslands({ Name })` | any SSR |
| Shared layout, client navigation | Native router (`navigationGroups`) | native-router |
| Browser-only app, npm UI widget | `ssr: false` entry, or a `browserOnly` island | dashboard |
| Markup only, no build step | HTML runtime (`data-*`), docs `html-runtime`; `forma check` does not cover it | none |

## 2. Contracts (the compiler refuses the rest)
1. Signal reads in JSX are functions: `{() => count()}`, never `{count()}`.
2. Lists: `createList(() => props.rows, r => r.id, r => (<li>{r.label}</li>) as HTMLElement)`, never `.map()` in JSX (BUILD-701).
3. Each SSR page file ends with one `mount(() => Page(props), '#app')` and appears in build.ts `entryPoints`, `routes` and `ssrEntryPoints` (router: also `navigationGroups`).
4. Register islands with an object literal, `activateIslands({ Counter })`. Signal defaults are literals or props (BUILD-501).
5. TS page props equal the Rust `#[derive(PageProps)]` struct. Rust fields are camelCase on the wire: TS `doneCount: number` = Rust `done_count: u32` (or keep `done_count` in TS and add `#[props(rename = "done_count")]`). Every TS field must exist in Rust (else BIND-101); `Option<T>` cannot back a required field; integers stay within 2^53-1.
6. No arithmetic, filtering or formatting of server data in JSX: compute it in the Rust handler and pass it as its own prop (BUILD-610).
7. Forma is not React: React or Vue component libraries do not work. Framework-free npm widgets never render on the server (BUILD-401): register `browserOnly(Impl) as (props: Props) => HTMLElement` as an island. Never use `browserOnly` or `ssr: false` just to silence a BUILD code. Pages run under a strict CSP with Trusted Types: no HTML strings, inline scripts or injected `<style>`.
8. Never edit `admin/dist/`, `.ir` files or lockfiles. Scripts: minimal `build` = browser routes, `build:ssr` = SSR; native-router both SSR; dashboard `build` only. Rust embeds `admin/dist/`, so build the frontend before the first `cargo build`.

## 3. Loop
1. `forma info` once: pages, routes, modes, Rust structs, navigation groups.
2. Edit, then `forma check` (seconds; compiler, lint, TypeScript; runs nothing). Fix each finding at its file:line; `forma explain CODE` shows a fail/pass pair; `forma docs <slug>` reads a section. Repeat until clean.
3. Recipes: `forma docs recipes/<name>`: add-page add-island add-prop-field add-layout form-post browser-page testing deploy.

## 4. Done rule
Done only when `npx --offline --no-install @getforma/cli verify full` exits 0 in `admin/`: frontend build, `cargo build --locked`, startup props bind, one GET per route. The first run compiles Rust: allow a 10-minute timeout, or run it in the background and read its result. A clean `forma check`, or MCP `check`, is not done. Tests (`npm test`, `cargo test`), if any, pass too.

## 5. Docs: `forma docs <slug>` (files: node_modules/@getforma/cli/knowledge/3.2.0/docs/)
start: minimal-template rendering-modes
ui: core-api coming-from-react html-runtime
native: islands island-state declared-props server rust-overview ir derive
router: routing router-readme
tooling: build compiler native-subset diagnostics
ops: content-security-policy trusted-types security stability compatibility
internals: fmir-format parity ownership
<!-- END:forma-agent-rules -->
