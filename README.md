# Forma

**Website: [getforma.dev](https://getforma.dev)**

[![CI](https://github.com/getforma-dev/forma/actions/workflows/ci.yml/badge.svg)](https://github.com/getforma-dev/forma/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**Write TSX. Render it from Rust. Run no JavaScript engine on your server.**

Forma compiles a subset of TSX into FMIR, a small binary page format. A Rust
server reads that file, fills in typed request data and writes HTML. In the
browser, only the regions you declare as islands receive JavaScript, and they
adopt the HTML that is already there. Reactivity is fine-grained signals, with
no virtual DOM.

[Documentation](https://getforma.dev/docs/3.2/overview/) ·
[Playground](https://getforma.dev/play/) ·
[Published measurements](https://getforma.dev/benchmarks/) ·
[Release 3.2.0](https://github.com/getforma-dev/forma/releases/tag/v3.2.0)

## What it looks like

A page is a TSX component. This is the counter island from the minimal starter's
`admin/src/home/app.tsx`, shortened; the page component around it,
`Home(props: HomeProps)`, and its `mount` call are left out:

```tsx
import { h, activateIslands, createSignal } from '@getforma/core';

function Counter(props: { count: number }) {
  const [count, setCount] = createSignal(props.count);
  return (
    <section aria-label="Counter">
      <p>Count: <span>{() => count()}</span></p>
      <button onClick={() => setCount(count() + 1)}>Increment</button>
    </section>
  );
}

await activateIslands({ Counter });
```

The component runs once. When `count` changes, the one text node that reads it
updates. Nothing re-renders.

A Rust handler supplies the data. This is condensed from the starter's
`src/main.rs`; the full handler also covers the explicit Browser mode:

```rust
#[derive(PageProps)]
struct HomeProps {
    count: u32,
}

// `home` is a PageHandle<HomeProps>. Its props type was checked against the
// page's declared schema at startup, before the server began listening.
match home.render(&HomeProps { count: 7 }, &ctx) {
    // Complete HTML, with its CSP nonce and security headers.
    Ok(page) => page.into_response(),
    // A coded error. Log it and answer with your own error page.
    Err(error) => { /* ... */ }
}
```

If the Rust type cannot supply what the page declares, the server does not
start. Change the Rust field and its value to a `String`, and `cargo run` exits
before it opens a port, naming both lines:

```text
BIND-102 route / props count: TypeScript declares number, Rust declares string; TypeScript app.tsx:3:20; Rust src/main.rs:21:5
```

The server's response already contains the rendered counter. The comment
markers enclose the text the island will update. This is the starter's full
counter, with line breaks added and four `data-forma-*` attributes left out:

```html
<section aria-label="Counter" data-forma-island="0" data-forma-component="Counter">
  <p class="count">Count: <span><!--f:t0-->7<!--/f:t0--></span></p>
  <p class="actions"><button>Increment</button><button>Reset</button></p>
</section>
```

## Try it

You need Node.js 22+ and Rust 1.85+.

```sh
npx -y @getforma/cli@3.2.8 new my-app --template minimal
cd my-app/admin
npm ci
npm i -D -E @getforma/cli@3.2.8
npx --offline --no-install @getforma/cli verify full
```

`verify full` builds the frontend, compiles the Rust server, starts it and
requests each page. Allow time for the first Rust build. Then run the app
yourself and click the counter:

```sh
cd ..
cargo run --locked
```

Open the address it prints, normally `http://127.0.0.1:3000`. View the source
of `/about` as well: that page has no island, so the response contains no
`<script>` tag.

Other ways in:

- **Without the CLI:** `npx @getforma/create-app@3.2.0 my-app --template minimal`,
  then follow the generated README. Its quick start builds Browser mode; for the
  Rust rendering shown above, run `npm run build:ssr` instead of `npm run build`.
  See [scaffolder usage](packages/create-app/README.md) and
  [rendering modes](packages/create-app/docs/RENDERING-PHASES.md).
- **Browser only, no Rust:** install `@getforma/core@3.2.0` and follow the
  [core quickstart](packages/core/README.md). That path needs neither Rust nor FMIR.
- **In your browser:** the [playground](https://getforma.dev/play/) and the
  [server lab](https://getforma.dev/labs/).

## What the starter produces

These come from one build of the 3.2.0 minimal starter created with CLI 3.2.3.
Each line names where to look, so you can check it on your own machine.

| What | Value | Where |
|---|---|---|
| FMIR module for the home page | 761 bytes | `admin/dist/home.*.ir` |
| FMIR module for the About page | 404 bytes | `admin/dist/about.*.ir` |
| JavaScript sent for `/about` | none | `curl -s 127.0.0.1:3000/about` has no `<script>` |
| JavaScript sent for `/`, one island | 26.6 KB gzip | `admin/dist/home.*.js.gz` |
| Response policy | nonce CSP, Trusted Types, subresource integrity | `curl -si 127.0.0.1:3000/` (CSP in the headers, `integrity` on the tags) |

One observation, not a benchmark: on Linux x86-64 with Rust 1.97.0, the
starter's release build was a 3.5 MB binary whose resident memory peaked at
4.8 MB after 500 sequential requests (single run, 18 December 2026).
Comparative results, with methods and raw data, are on the
[measurements page](https://getforma.dev/benchmarks/).

## What it does not do

- **It is not React.** Forma 3.2 does not run React components, and your React
  component library will not drop in.
- **The server path accepts a subset of TSX.** It is
  [defined here](packages/compiler/docs/subset.md). Components cannot receive
  `children`, they nest at most three deep below the page, and arithmetic or
  filtering over server data belongs in your Rust handler. Render rows from an
  array prop with `createList`, not `.map()`.
- **No silent fallback.** Source the compiler cannot prove fails the build with
  a coded diagnostic. A gap to know about in 3.2: in a page or plain component
  (not an island), only the first `return` is compiled and later ones are ignored
  without a warning, so put conditions inside the returned markup. Browser
  rendering is something you choose explicitly.
- **No streaming** of native pages, no JavaScript SSR and no built-in
  server-component cache.
- **You bring the application.** APIs, authentication and storage are yours.

## How it compares

These are different trades, not a ranking.

| | You write UI in | The server renders with | The interactive part |
|---|---|---|---|
| **Forma** | A TSX subset | Rust, walking a compiled binary. No JavaScript engine. | The same components, activated as islands and checked against the server's HTML |
| Server templates (Askama, Tera, Jinja) with htmx or Alpine | A template language | The server's own language | HTML attributes in the template: htmx fetches HTML from the server, Alpine runs JavaScript expressions |
| Leptos, Dioxus | Rust | Rust | The same Rust components, compiled to WebAssembly |
| Topcoat | Rust, in a `view!` macro | Rust | Rust expressions translated to JavaScript, plus fragments the server re-renders |
| Next.js, Astro | JSX or TSX; in Astro, `.astro` files plus React, Vue or other framework components | A JavaScript runtime | The framework components you mark to run in the browser. React libraries work. |
| RustJX, rari | React TSX | A JavaScript engine embedded in a Rust server | React itself |

Rendering request data into a template on the server is old and it works.
Forma adds one thing to that: the server's HTML and the browser's behavior come
from the same typed component. The compiler is built to refuse source that would
render differently in the two places. If an island still does not match the
server's HTML, it stays inactive and reports a coded error.

Choose Forma when you want to write UI in TypeScript and serve it from a small
Rust binary with no JavaScript runtime to operate. If you need the React
ecosystem, would rather write UI in Rust, or are happy with templates and a
little script, one of the other rows fits better.

## Choose what runs where

| Mode | Build and runtime |
|---|---|
| Browser UI on static hosting | Bundle core with your TSX/JavaScript; serve HTML, CSS and JavaScript. Signals update the browser DOM. |
| Native Rust SSR with islands | Compile the admitted TSX subset to FMIR. Rust supplies declared props and renders a complete HTML response per request; core activates declared interactive regions. |
| Native static route | Render an island-free FMIR page in Rust with no executable JavaScript entry. This is a server-rendered route, distinct from hosting prebuilt static files. |
| Explicit HTML runtime | Mount reviewed markup through a runtime owner with an explicit security tier and capability grants. |

The [architecture guide](docs/ARCHITECTURE-3.0.md) explains the boundaries.
The [routing guide](docs/ROUTING.md) and [router API](packages/router/README.md)
cover browser navigation, persistent layouts and typed native transitions.

## Packages

| Package | Purpose |
|---|---|
| [`@getforma/core`](packages/core) | Signals, DOM components, island adoption and the explicit HTML runtime |
| [`@getforma/compiler`](packages/compiler) | TypeScript/TSX subset, declared schemas and FMIR emission |
| [`@getforma/build`](packages/build) | Bundling, assets, manifests, integrity and deployment retention |
| [`@getforma/router`](packages/router) | Optional browser navigation, persistent layouts and typed native transitions |
| [`@getforma/create-app`](packages/create-app) | Minimal, dashboard and native-router starters |
| [`forma-ir`](crates/forma-ir) | FMIR validation, typed props and native HTML walking |
| [`forma-ir-derive`](crates/forma-ir-derive) | Rust `PageProps` derive |
| [`forma-server`](crates/forma-server) | Typed pages, complete responses, assets and Axum integration |

**Forma 3.2.0** coordinates these eight packages; use matching versions
together. For Rust SSR, [compiler 3.2.1](packages/compiler/README.md#install)
fixes a false `BUILD-611` error after Babel upgrades, and the rest of the 3.2.0
set stays compatible. The full index is in the [documentation](docs/README.md).

If your app uses the router, as one from the `native-router` starter does, a page
can go blank when its reader comes back to the tab: "Recovery stopped. Refresh
this page". [Router 3.2.1](packages/router/README.md#install) repairs it. Run
`npm install --save-exact @getforma/router@3.2.1` in `admin/` and build again.
Apps that CLI 3.2.8 makes have it already.

## Work with a coding agent

[`@getforma/cli` 3.2.8](https://www.npmjs.com/package/@getforma/cli/v/3.2.8)
ships separately. It includes a local Model Context Protocol (MCP) server with
five read-only tools, so an editor or agent can see the project before it
changes anything: which routes exist, which Rust type feeds each page, what a
diagnostic means, and what a new page would change.

To set up Claude Code, run
`npx --offline --no-install @getforma/cli agents --client claude` in
`my-app/admin`, or
[configure another client](packages/cli/README.md#connect-an-editor). Then, in
the same folder, preview a page as one diff across the TSX file, the build
entries and the Rust handler:

```sh
npx --offline --no-install @getforma/cli add page repairs --route /repairs
```

Or ask your agent:

> Use Forma’s `info` tool to check which routes exist. If `/repairs` is free,
> use `scaffold` to preview a page named `repairs` there. Show me where the
> Rust handler supplies the page data. Stop before editing.

Both previews leave the files alone. Repeat the CLI command with `--write` to
apply the page, then run `verify full` again. The MCP server has no tool that
writes files, runs builds or starts the app.

[Add an interactive island and diagnose a stale signal](packages/cli/README.md#preview-the-island),
or follow the [agent walkthrough](https://getforma.dev/docs/3.2/agents/). The
[CLI and MCP guide](packages/cli/README.md) and
[CLI changelog](packages/cli/CHANGELOG.md) have the details.

## How Forma is built and checked

Forma has one maintainer and is written with heavy use of coding agents. The
commit history shows that plainly. What an agent writes has to pass the same
gates as anything else:

- Unit tests across the packages and crates, and browser tests for the DOM
  runtime, run by `npm run check` and in [Actions](.github/workflows).
- A [parity harness](e2e/parity/README.md) that compares what Rust renders with
  what the browser builds, under these [parity rules](docs/parity-rules.md).
- [Fuzzing](fuzz/README.md) of the FMIR reader, run nightly.
- Mutation probes against core, also nightly.
- Release checks that run against the packed artifacts, not the workspace.

If you find something wrong, an issue with a small reproduction is the most
useful thing you can send.

## Work on the framework

Use the Node version in [`.node-version`](.node-version), stable Rust with
`rustfmt` and `clippy`, and Playwright Chromium. Then run:

```sh
git clone https://github.com/getforma-dev/forma.git
cd forma
npm run check
```

This is the integrated build/test command. Additional platform, scaffold,
security and release checks run in [Actions](.github/workflows).
[CONTRIBUTING.md](CONTRIBUTING.md) covers setup and verification;
[SECURITY.md](SECURITY.md) covers reporting and support windows.

Cross-framework performance campaigns, competitor applications and historical
Grand Prix results live in the independent
[Forma Grand Prix laboratory](https://github.com/getforma-dev/forma-grandprix).
Its workflows run there against exact Forma source revisions. Framework unit,
integration and focused regression checks remain in this repository. So does the
[comparison of the experimental A2UI renderer](bench/agent-ui/README.md), because
a decision of its plan depends on it.

`packages/` and `crates/` hold the implementation; `e2e/` holds cross-package
fixtures; `docs/` holds guides, contracts and retained evidence. The former
standalone repositories are maintenance sources for older lines, not the place
to develop 3.x. See [repository and documentation layout](docs/REPOSITORY-LAYOUT.md).

## Questions and feedback

Open an [issue](https://github.com/getforma-dev/forma/issues/new) with the
package versions, rendering mode and the smallest example that shows the
problem. Report security concerns privately, as [SECURITY.md](SECURITY.md)
describes.

## License

MIT
