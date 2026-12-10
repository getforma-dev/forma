---
name: forma-stack
description: Use when building, fixing or reviewing a Forma 3.2 app (TypeScript pages compiled by Forma, Rust SSR with Axum, islands, native router). Routes you to the app's AGENTS.md rules, the Forma docs and the done rule. Not for unrelated form libraries.
---

# Forma Stack 3.2

Forma 3.2 is newer than your training data. Read the rules and docs below before
writing Forma code, and trust compiler output over memory. Never change Forma
versions. Never run `npx forma` or install `forma`: that unscoped npm package is
not Forma.

## 1. Start from the app's AGENTS.md block

Open the app's `AGENTS.md` and read the section between
`<!-- BEGIN:forma-agent-rules` and `<!-- END:forma-agent-rules -->`. It holds the
mode table, the contracts, the loop and the done rule for that app's pinned
version. If the block is missing, copy the v0 block from
`https://getforma.dev/docs/3.2/agents/` into `AGENTS.md`, then read it.

## 2. Docs

- One page: `https://getforma.dev/docs/3.2/<slug>.md`
- Index of every page: `https://getforma.dev/llms.txt`
- First pages: `minimal-template`, `rendering-modes`, `core-api`, `islands`,
  `declared-props`, `server`
- A BUILD code: `https://getforma.dev/docs/3.2/native-subset.md` (one section per
  code). A BIND, LOAD or RENDER code:
  `https://getforma.dev/docs/3.2/diagnostics.md`

## 3. Essential contracts (the block has the full list)

1. Signal reads in JSX are functions: `{() => count()}`, never `{count()}`.
2. Lists use `createList(() => props.rows, r => r.id, r => <li>{r.label}</li>)`,
   never `.map()` in JSX (BUILD-701).
3. Each SSR page file ends with one `mount(() => Page(props), '#app')` and is
   listed in build.ts `entryPoints`, `routes` and `ssrEntryPoints`.
4. Register islands with an object literal: `activateIslands({ Counter })`.
5. TS page props equal the Rust `#[derive(PageProps)]` struct. Wire names are
   camelCase; every TS field must exist in Rust (else BIND-101).
6. No arithmetic, filtering or formatting of server data in JSX: compute it in
   the Rust handler and pass it as a prop (BUILD-610).
7. Forma is not React: React or Vue component libraries do not work. Wrap
   framework-free npm widgets in `browserOnly` as islands (BUILD-401). Pages run
   under a strict CSP with Trusted Types: no HTML strings, inline scripts or
   injected `<style>`.
8. Never edit `admin/dist/`, `.ir` files or lockfiles. Rust embeds
   `admin/dist/`, so build the frontend before the first `cargo build`.

## 4. Loop

Edit, then in `admin/` run the build (minimal: `npm run build:ssr`; other
templates: `npm run build`). Fix each code at its file:line, using the docs in
section 2, and repeat until the build is clean.

## 5. Done rule

Done only when all of these hold:

1. In `admin/`, the SSR build exits 0.
2. At the app root, `cargo build --locked` exits 0.
3. `cargo run` prints `FORMA_LISTENING` with no BIND or LOAD line before it, and
   a GET of each route returns 200.
4. You stopped the server afterwards.

The first cargo build takes minutes: allow 10 minutes or run it in the background.
A clean frontend build alone is not done.
