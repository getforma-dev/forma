<!-- BEGIN:forma-agent-rules 3.2.0 v0 -->
# Forma 3.2.0 rules for coding agents
This app pins Forma 3.2.0 (npm `=3.2.0`, crates `=3.2.0`). It is newer than your training data: read the docs below before writing Forma code, and trust compiler output over memory. Never change Forma versions.
`admin/` holds the TypeScript pages and `build.ts`; `src/main.rs` is the Axum server that binds each SSR page's props. Docs: `https://getforma.dev/docs/3.2/<slug>.md`. Never run `npx forma` or install `forma`: that unscoped npm package is not Forma.

## 1. Pick the mode first
| Need | Mode | Template |
|---|---|---|
| A page (default) | Native SSR: Rust renders it from typed props | minimal |
| Interactive part of an SSR page | Island in `activateIslands({ Name })` | any SSR |
| Shared layout, client navigation | Native router (`navigationGroups`) | native-router |
| Browser-only app, npm UI widget | `ssr: false` entry, or a `browserOnly(Impl)` island | dashboard |
| Markup only, no build step | HTML runtime (`data-*`), docs `html-runtime`; the compiler does not check it | none |

## 2. Contracts (the compiler refuses the rest)
1. Signal reads in JSX are functions: `{() => count()}`, never `{count()}`.
2. Lists: `createList(() => props.rows, r => r.id, r => <li>{r.label}</li>)`, never `.map()` in JSX (BUILD-701).
3. Each SSR page file ends with one `mount(() => Page(props), '#app')` and appears in build.ts `entryPoints`, `routes` and `ssrEntryPoints` (router: also `navigationGroups`).
4. Register islands with an object literal, `activateIslands({ Counter })`. Signal defaults are literals or props (BUILD-501).
5. TS page props equal the Rust `#[derive(PageProps)]` struct. Rust fields are camelCase on the wire: TS `doneCount: number` = Rust `done_count: u32` (or keep `done_count` in TS and add `#[props(rename = "done_count")]`). Every TS field must exist in Rust (else BIND-101); `Option<T>` cannot back a required field; integers stay within 2^53-1.
6. No arithmetic, filtering or formatting of server data in JSX: compute it in the Rust handler and pass it as its own prop (BUILD-610).
7. Forma is not React: React or Vue component libraries do not work. Framework-free npm widgets never render on the server (BUILD-401): wrap them in `browserOnly` and register them as islands. Never use `browserOnly` or `ssr: false` just to silence a BUILD code. Pages run under a strict CSP with Trusted Types: no HTML strings, inline scripts or injected `<style>`.
8. Never edit `admin/dist/`, `.ir` files or lockfiles. Scripts: minimal `build` = browser routes, `build:ssr` = SSR; native-router both SSR; dashboard `build` only. Rust embeds `admin/dist/`, so build the frontend before the first `cargo build`.

## 3. Loop
Edit, then in `admin/` run the build (minimal: `npm run build:ssr`; others: `npm run build`). Fix each code at its file:line: BUILD codes are explained in `https://getforma.dev/docs/3.2/native-subset.md`; BIND, LOAD and RENDER codes in `https://getforma.dev/docs/3.2/diagnostics.md`.

## 4. Done rule
Done only when, in `admin/`, the SSR build exits 0; then at the app root `cargo build --locked` exits 0; then `cargo run` prints `FORMA_LISTENING` with no BIND or LOAD line before it, and a GET of each route returns 200. Stop the server afterwards. The first cargo build takes minutes: allow 10 minutes or run it in the background.

## 5. Docs
start: https://getforma.dev/docs/3.2/minimal-template.md https://getforma.dev/docs/3.2/rendering-modes.md
ui: https://getforma.dev/docs/3.2/core-api.md https://getforma.dev/docs/3.2/coming-from-react.md https://getforma.dev/docs/3.2/html-runtime.md
native: https://getforma.dev/docs/3.2/islands.md https://getforma.dev/docs/3.2/island-state.md https://getforma.dev/docs/3.2/declared-props.md https://getforma.dev/docs/3.2/server.md https://getforma.dev/docs/3.2/rust-overview.md https://getforma.dev/docs/3.2/ir.md https://getforma.dev/docs/3.2/derive.md
router: https://getforma.dev/docs/3.2/routing.md
tooling: https://getforma.dev/docs/3.2/build.md https://getforma.dev/docs/3.2/compiler.md https://getforma.dev/docs/3.2/native-subset.md https://getforma.dev/docs/3.2/diagnostics.md
ops: https://getforma.dev/docs/3.2/content-security-policy.md https://getforma.dev/docs/3.2/trusted-types.md https://getforma.dev/docs/3.2/security.md https://getforma.dev/docs/3.2/stability.md https://getforma.dev/docs/3.2/compatibility.md
internals: https://getforma.dev/docs/3.2/fmir-format.md https://getforma.dev/docs/3.2/parity.md https://getforma.dev/docs/3.2/ownership.md
<!-- END:forma-agent-rules -->
