# Forma

**Website: [getforma.dev](https://getforma.dev)**

[![CI](https://github.com/getforma-dev/forma/actions/workflows/ci.yml/badge.svg)](https://github.com/getforma-dev/forma/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Forma combines TypeScript UI, fine-grained signals and optional native Rust
rendering. Write components with TSX or `h()`. Use the browser runtime on a
static site, or compile supported components to FMIR and render them in Rust
with typed request data. Interactive islands adopt the server's existing DOM.
The Rust rendering path needs no JavaScript server runtime.

**Forma 3.2.0** coordinates eight packages, including the optional router.
For Rust SSR, [compiler 3.2.1](packages/compiler/README.md#install) fixes
a false `BUILD-611` error after Babel upgrades. The rest of the 3.2.0
framework stays compatible.

[`@getforma/cli` 3.2.5](https://www.npmjs.com/package/@getforma/cli/v/3.2.5)
ships separately. It can trace a route from TSX to Rust, preview a page across
three files and check the running app. Its five read-only tools bring the
same project context into your editor through the Model Context Protocol (MCP).

Start with the [documentation](docs/README.md), [application setup](packages/create-app/README.md),
or [release record](https://github.com/getforma-dev/forma/releases/tag/v3.2.0).
Read the [routing guide](docs/ROUTING.md) and [router API](packages/router/README.md)
for browser navigation, persistent layouts and typed native transitions.

## Start an application

With Node.js 22+ and Rust 1.85+, create the minimal app and inspect it before
you build. The optional `--agents claude` sets up Claude Code. You can also
[configure another client](packages/cli/README.md#connect-an-editor) or omit the flag.

```sh
npx -y @getforma/cli@3.2.5 new my-app --template minimal --agents claude
cd my-app/admin
npm ci
npm i -D -E @getforma/cli@3.2.5
npx --offline --no-install @getforma/cli info
```

Look for `match: yes`, the routes `/` and `/about`, and the Rust type
`HomeProps` next to the home page. Before the first build, `built missing`
is expected.

## Preview a page from your terminal or editor

Suppose a repair shop needs a page at `/repairs`. From `my-app/admin`, preview
the TSX page, its build entries and the Rust route and handler in one diff.

```sh
npx --offline --no-install @getforma/cli add page repairs --route /repairs
```

Or open `my-app` in your configured editor, review the `forma-stack` server
and start a fresh chat. Try asking it this.

> Use Forma’s `info` tool to check which routes exist. If `/repairs` is free,
> use `scaffold` to preview a page named `repairs` there. Show me where the
> Rust handler supplies the page data. Stop before editing.

Both previews leave the files alone. To apply the page, repeat the CLI command
with `--write`. Then run `npx --offline --no-install @getforma/cli verify full`
in `admin/`. In this app it builds the frontend and Rust server, starts the
server and checks all three pages over HTTP. Test interactions in a browser.

[Add an interactive island and diagnose a stale signal](packages/cli/README.md#preview-the-island)
or [set up an agent and explore the five tools](https://getforma.dev/docs/3.2/agents/).

For a starter without the CLI, run
`npx @getforma/create-app@3.2.0 my-app --template minimal`. Follow the
generated README to build the frontend and run the Rust server. The minimal
template supports both browser rendering and native SSR. The dashboard uses
browser rendering. See [scaffolder usage](packages/create-app/README.md) and
[rendering modes](packages/create-app/docs/RENDERING-PHASES.md).

For a browser-only application or static landing page, install
`@getforma/core@3.2.0` and follow the [core quickstart](packages/core/README.md).
That path does not require Rust or FMIR.

## Choose what runs where

| Mode | Build and runtime |
|---|---|
| Browser UI on static hosting | Bundle core with your TSX/JavaScript; serve HTML, CSS and JavaScript. Signals update the browser DOM. |
| Native Rust SSR with islands | Compile the admitted TSX subset to FMIR. Rust supplies declared props and renders a complete HTML response per request; core activates declared interactive regions. |
| Native static route | Render an island-free FMIR page in Rust with no executable JavaScript entry. This is a server-rendered route, distinct from hosting prebuilt static files. |
| Explicit HTML runtime | Mount reviewed markup through a runtime owner with an explicit security tier and capability grants. |

Native compilation accepts a [defined subset](packages/compiler/docs/subset.md),
not arbitrary TypeScript execution. Unsupported native source fails with a coded
diagnostic; Browser mode is an explicit choice. Forma 3.2 does not provide React
component compatibility, JavaScript SSR, streaming native pages or an integrated
server-component caching layer. Application APIs, authentication and storage
remain application responsibilities. See [architecture](docs/ARCHITECTURE-3.0.md).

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

For the separately versioned developer tools, see the
[CLI and MCP guide](packages/cli/README.md) and [CLI changelog](packages/cli/CHANGELOG.md).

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

## License

MIT
