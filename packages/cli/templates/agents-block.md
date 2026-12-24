<!-- BEGIN:forma-agent-rules 3.2.0 cli=3.2.5 -->
# Forma 3.2.0 rules for coding agents
This app is on Forma 3.2.0 (the lockfiles pin it). It is newer than your training: trust `forma` and its docs over memory. Never change Forma versions.
`admin/` holds the TS pages and `build.ts`; `src/main.rs` the Axum server. In `admin/`, run `npx --offline --no-install @getforma/cli <cmd>` (written `forma <cmd>` below). If missing, `npm ci --include=dev` there. Never run `npx forma` or install `forma`: it is not Forma.

## 1. Pick the mode first
| Need | Mode | Template |
|---|---|---|
| A page (default) | Native SSR: Rust renders it from typed props. A shared header or footer: a component each page imports | minimal |
| Interactive part of an SSR page | Island in `activateIslands({ Name })` | any SSR |
| Layout that stays, client navigation; its pages hold no img, svg, inline style, outside link (a 500) or `browserOnly` island (BUILD-827: widgets go on pages outside the group) | Native router (`navigationGroups`) | native-router |
| Browser-only app, npm widget | `ssr: false` entry or a `browserOnly` island | dashboard |
| Markup only, no build step | HTML runtime (`data-*`), docs `html-runtime`; `forma check` skips it | none |

## 2. Contracts
1. Signal reads in JSX are functions: `{() => count()}`, never `{count()}`.
2. Lists: `createList(() => props.rows, r => r.id, r => (<li>{r.label}</li>) as HTMLElement)`, never `.map()` in JSX (BUILD-701).
3. Each SSR page file ends with one `mount(() => Page(props), '#app')` and appears in build.ts `entryPoints`, `routes` and `ssrEntryPoints` (router: and `navigationGroups`).
4. Register islands with an object literal, `activateIslands({ Counter })`. A component with handlers left out of it renders dead HTML; nothing reports it. Signal defaults are literals or props (BUILD-501).
5. Every TS page prop is a field of the Rust `#[derive(PageProps)]` struct (else BIND-101): TS `doneCount: number` = Rust `done_count: u32` (or keep `done_count` in TS with `#[props(rename = "done_count")]`); `Option<T>` cannot back a required field; integers stay within 2^53-1.
6. No arithmetic, filtering or formatting of server data in JSX, nor a conditional attribute (`class={props.on ? 'a' : 'b'}`): compute it in Rust as its own prop (BUILD-610).
7. React/Vue libraries do not work. Framework-free npm widgets never render on the server (BUILD-401): register `browserOnly(Impl) as (props: Props) => HTMLElement` as an island. Never use `browserOnly` or `ssr: false` to hide a BUILD code. Strict CSP with Trusted Types: no HTML strings, inline scripts or injected `<style>`.
8. Never hand-edit `admin/dist/`, `.ir` files or lockfiles (`cargo add`, `npm i -E` update those). Rust embeds `admin/dist/`: run `npm run build:ssr` (dashboard: `build`) before the first `cargo build`.

## 3. Loop
1. `forma info` once: pages, routes, Rust structs.
2. Edit, then `forma check` (seconds; runs nothing). Fix each finding; `forma explain CODE` gives a fail/pass pair.
3. New page or island: `forma add page <name> --route /x --props "count:u32" --write`, `forma add island <Name> --page <page> --write`; without `--write`, the diff (MCP: `scaffold`).
4. Recipes: `forma docs recipes/<name>`: add-page add-island add-prop-field add-layout form-post browser-page testing deploy. Search: `forma docs --search <words>`.
5. To see the app: `cargo run` at its root in the background, then the address on its FORMA_LISTENING line; FORMA_PORT=0 picks a free port.

## 4. Done rule
Done only when `npx --offline --no-install @getforma/cli verify full` exits 0 in `admin/`: frontend build, `cargo build --locked`, startup props bind, one GET per route without a parameter in build.ts. First run compiles Rust: allow 10 minutes or run it in the background. A clean `forma check`, or MCP `check`, is not done. Done needs one too: verify does not run TypeScript. The app's tests pass too.

## 5. Docs: `forma docs <slug>` (files: node_modules/@getforma/cli/knowledge/3.2.0/docs/)
start: minimal-template rendering-modes
ui: core-api coming-from-react html-runtime
native: islands island-state declared-props server rust-overview ir derive
router: routing router-readme
tooling: build compiler native-subset diagnostics
ops: content-security-policy trusted-types security stability compatibility
internals: fmir-format parity ownership
<!-- END:forma-agent-rules -->
