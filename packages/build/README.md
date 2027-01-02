# @getforma/build

[![npm](https://img.shields.io/npm/v/@getforma/build)](https://www.npmjs.com/package/@getforma/build)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Production build pipeline for [FormaJS](https://github.com/getforma-dev/forma) applications. Handles esbuild bundling, CSS generation, content hashing, Brotli/gzip compression, asset manifest generation, SSR IR emission — all from a single config.

**This replaces writing your own build script.** It provides content hashing and optional native Rust SSR from one config.

## Install

Install the Forma 3.2 build package in your frontend directory.

```bash
npm install -D @getforma/build@3.2.0
```

This installs `esbuild` automatically. For SSR, add the
[3.2.1 compiler patch](../compiler/README.md#install). It fixes
false `BUILD-611` errors after Babel updates and works with build 3.2.0.

```bash
npm install -D @getforma/compiler@3.2.1
```

## Quick Start

```ts
// build.ts
import { build } from "@getforma/build";

await build({
  app: "my-app",
  entryPoints: [
    { entry: "src/app.tsx", outfile: "app.js" },
  ],
  routes: {
    "/": { js: ["app"], css: [] },
  },
  outputDir: "dist",
});
```

```bash
npx tsx build.ts
```

This bundles your app with esbuild, content-hashes all assets, generates Brotli + gzip compressed versions, and writes an asset manifest.

With `clientTemplates: true`, the pipeline also lowers
eligible JSX subtrees in direct `createList` render callbacks to reusable HTML
templates in browser and island bundles. This is off by default: use it for
frequently created client-side lists after measuring the complete route.
This applies to split, non-split and watch builds. Use a coordinated compiler/core
set providing `@getforma/core/compiled`; the generated helper shares the route's
existing reactive graph. Opting in without a supporting compiler fails with
`BUILD-809`; default builds retain ordinary JSX lowering.
See the compiler's [client-template contract](../compiler/README.md#client-jsx-templates)
for eligibility, delegated clicks and adoption behavior. Full route sizes include
the helper and the fallback description; all size gates remain in force. Adopted
lists use the original JSX description even for rows added after adoption, so
this option currently accelerates client-created lists, not server-adopted lists.

### Optional native navigation groups

`navigationGroups` coordinates separately rendered native owners with the optional
`@getforma/router` package. Each owner names an existing native entry outfile base;
its route mapping remains the source of its typed Rust `PageHandle` and FMIR module.

```ts
await build({
  app: "my-app",
  ssr: true,
  entryPoints: [
    { entry: "src/shell.tsx", outfile: "shell.js" },
    { entry: "src/catalog.tsx", outfile: "catalog.js" },
    { entry: "src/detail.tsx", outfile: "detail.js" },
  ],
  routes: {
    "/_owners/shell": { js: ["shell"], css: [] },
    "/catalog": { js: ["catalog"], css: [] },
    "/catalog/:id": { js: ["detail"], css: [] },
  },
  navigationGroups: [{
    id: "shop", owners: ["shell", "catalog", "detail"], client: "src/navigation.ts",
  }],
  outputDir: "dist",
});
```

The client module default-exports a callback receiving `NavigationBootstrap`:
immutable `registrations`, `app`, `build`, `group`, and `owners`. It configures the
public router and native adapter; see the [router contract](../router/README.md).
The build rewrites each owner's literal `activateIslands` declaration into a
checked registry, removing compile-time mounts and automatic activation. Static
owners need no empty activation call. Entry modules accept declarations and
standalone mount/activation calls; initialization belongs in the callback.

An owner with children declares one empty `<div data-forma-outlet="child" />`.
The outlet name is a literal ASCII identifier, 1–128 characters, beginning with a
letter. Duplicate, nested, nonempty, dynamic, and island-owned outlets fail the
build. Leaf owners omit the outlet. All owners remain independently compiled
native modules; the server composes their typed render products and the router
retains only owners whose server-issued identity and contracts still match.

Each group emits one hashed script containing all registration code and executable
dependencies. Literal `import()` dependencies are included in it; variable imports,
external imports, browser-only islands, and conflicting registration names fail.
The same original island declaration and matching contract may appear in multiple
owners. Each group's routes must share CSS/font sets and request no extra scripts.
Manifest route metadata records `navigation: { group, owner, outlet }`; script SRI,
deployment identity, atomic output replacement, retention and existing size gates
apply normally. Router bytes count as Forma code. Authenticated groups use the fixed FORMA-301 group class described below; ordinary routes retain their existing N2 ceiling. Every owner and the initialization module affect build identity.

Groups currently require production SSR (`watch` and `codeSplitting` are refused).
Navigation is explicit: an ungrouped static route still emits no JavaScript, and
ordinary watch/split configurations retain their existing behavior. A grouped
static owner intentionally receives the group bootstrap. No response can introduce
an additional script into that group.

### Optional shared ESM graph

Set `codeSplitting: true` to share one runtime across entries and preserve native
`import()` boundaries. Split JavaScript keeps esbuild's linked graph filenames
(`page.ABC12345.js`, `chunk.DEF67890.js`); do not rename those files afterward.
`manifest.assets` includes entries and chunks, while each route's `modulepreload`
contains only transitive static imports. Servers can preload those files without
fetching lazy tools. `total_size_br` includes static dependencies but not deferred
imports. Manifest 2 records `immutable: true` for production graph assets,
including uppercase esbuild hashes; forma-server reads that metadata rather than
guessing from filenames. Development files have `immutable: false`. `serverInlined` copies retain valid relative imports but are not
standalone scripts, so split ESM should normally be served as external modules.

With `ssr: true`, an entry can set `ssr: false` to keep only that route browser-only.
Watch builds keep stable entry URLs, regenerate chunk mappings, and remove old
successful-graph chunks after rebuilding instead of accumulating them on disk.

### Keep one entry out of the shared graph

In a split build every entry is in one graph, so a new page can move code out of
the files that other, unedited pages load and into chunks they must now fetch.
Mark the new entry `isolated: true` to keep it out:

```ts
await build({
  app: "my-app",
  codeSplitting: true,
  entryPoints: [
    { entry: "src/home.ts", outfile: "home.js" },
    { entry: "src/board.ts", outfile: "board.js" },
    { entry: "src/assistant.ts", outfile: "assistant.js", isolated: true },
  ],
  routes: {
    "/": { js: ["home"], css: [] },
    "/board": { js: ["board"], css: [] },
    "/assistant": { js: ["assistant"], css: [] },
  },
  outputDir: "dist",
});
```

| | An isolated entry |
|---|---|
| Other routes | Load the same scripts, byte for byte, as without it. Only the build's identity and the file names that hash it change, as they do after any edit, and the worker's table lists the new files |
| Its own scripts | Hold a copy of everything it uses, `@getforma/core` included. Its `import()` calls stay separate chunks, named `assistant-chunk.<hash>.js`. No other route loads them |
| Cost | The copy: a visitor of `/` and `/assistant` downloads the shared code twice |
| Everything else | As any split entry: manifest, preloads, worker, identity, size gates, server rendering, licence comments, watch mode |
| Without `codeSplitting` | No effect: every entry is already its own bundle |

A module that both sides import runs once in each, so a page that lists an
isolated entry beside another entry has two copies of core and of any shared
state. Give an isolated entry its own route.

**The limit.** Isolation works between navigation groups, not inside one. All the
routes of a group are bundled into one script, so an isolated owner is refused
with `BUILD-827`. Put the page outside the group to keep its code apart. A build
with navigation groups cannot use `codeSplitting`, so a page outside a group is
already its own bundle and needs no `isolated`.

### Verified on-demand asset caching

Production builds default to `serviceWorker: 'on-demand'`. Installation downloads
nothing. The worker's exact URL table comes from the finalized manifest's full
SHA-384 digests and immutable metadata, including dynamic JS/CSS/WASM chunks and the
pictures and fonts that style sheets name.
It never uses hash-like filename spelling as evidence of immutability.

Both cache hits and network replacements must have eligible immutable response
metadata and bytes matching that digest. A bad cache entry is evicted best effort
and refetched with the HTTP cache bypassed; it is never served, even if deletion
fails. Bad network bytes, unreadable responses or unavailable Web Crypto fail the
protected fetch. Storage/quota failure still permits a verified network response,
and a valid cached asset remains available offline. The digest covers decoded,
uncompressed bytes, including assets delivered with gzip or Brotli.

Navigation, APIs, writes, query URLs (other than `?v=4.7.0` and the like behind a file
that a style sheet names, which is kept once), explicit cache-bypass requests, unlisted or
mutable files, HTML, the fonts of `fontDir`, the worker and the manifest are not cached by this
worker. Responses with private/no-store headers, redirects or unsuitable MIME
are refused for protected assets. The server still opts into registration; merely
generating a worker does not enable it. `precache` is removed and is a configuration
error before output changes. Development remains network-only.

### Per-application workers (`app`)

Every manifest names its application. Set `app` explicitly, or omit it only when
the nearest `Cargo.toml` has a package name already matching
`[a-z0-9][a-z0-9-]{0,62}`. Invalid or missing names fail before output writes
(`BUILD-815`). The build never normalizes an inferred Cargo name. The scaffolder
uses a separate deterministic application name for otherwise valid project names
containing underscores or more than 63 characters.

```ts
await build({ ...config, app: 'ledger', serviceWorker: 'on-demand' });
```

An enabled server worker must be configured against the validated manifest before
binding the listener:

```rust
let manifest = forma_server::assets::try_load_manifest::<Assets>()?;
forma_server::sw::configure_for_manifest(
    forma_server::sw::ServiceWorker::for_app("ledger")?.enabled(),
    &manifest,
)?;
```

A different manifest `app` is refused, naming both values. `sw::configure` remains
the off-worker convenience; it refuses an enabled worker without a manifest.
Reading the manifest does not seal the default worker setting. This startup call
is a source migration for applications enabling a worker.

The existing production cache name is `forma:<app>:<build>`, using the first 12
hex digits of the current build identifier. Activation removes its own older
caches and legacy Forma caches, never another named application's caches. It does
not skip waiting or claim open pages. Development workers stay network-only.
The final deployment identity and retained-build protocol remain FORMA-186.

Verified by: `packages/build/tests/compatibility.test.ts`,
`packages/create-app/tests/scaffold.test.ts`, and
`crates/forma-server/tests/manifest_compatibility.rs`.

### Compatibility before output writes

The compiler peers on core and the build optionally peers on the compiler at
`^3.y.0`. Coordinated prereleases add only their exact version. An incompatible
required compiler/core peer fails installation. npm may warn or accept an
optional build/compiler conflict, including a silent recorded-lock `npm ci`;
`build()` therefore checks an installed compiler itself and refuses skew before
writing output. Browser builds without a compiler remain supported; SSR requires
one (`BUILD-801`).

The build parses the nearest `Cargo.lock` from its working directory. The resolved
server must share the writer's major and have at least its minor, for both the
manifest writer and any SSR compiler. Patch numbers do not narrow the window.
Missing lockfiles warn; malformed, unreadable or ambiguous locks fail. A lock
without forma-server fails SSR and warns for a standalone browser build. Upgrade
the renderer first. Watch mode rechecks lock changes and preserves the last valid
bundle when they fail. See [the compatibility contract](../../docs/compatibility.md).

Every production build also reports multiple physical copies of core (`BUILD-816`),
even when their versions match and `previewFrame` is off. One package reached by
symlinks is one copy. This uses retained bundler inputs and real package roots;
it cannot identify core hidden inside an arbitrary prebundled third-party file.

Verified by: `packages/build/tests/manifest-compatibility.test.ts` and
`scripts/compatibility-package.test.mjs` (actual packed code and installs).

### The preview frame's runtime (`previewFrame`)

forma-server's preview frame (`PageResponse::frame`, FORMA-125) renders content
nobody reviewed in an opaque-origin document whose one script is core's frame
runtime, written inline and allowed by its SHA-256 hash. It finds that runtime
the way it finds every asset: `PreviewFrame::load` reads the manifest's
`aliases["forma-runtime.js"]` from the embedded output at start, and refuses to
start the frame without it (FRAME-101). An application that serves the frame
turns the setting on:

```ts
await build({ ...config, previewFrame: true });
```

The build then writes `dist/formajs-frame.global.js` from the
`@getforma/core` the bundles import (core 2.1.0 and later), minified, as
`forma-runtime.<hash>.js`, and names it in the manifest:

```json
"aliases": { "app.js": "app.1797a84b.js", "forma-runtime.js": "forma-runtime.e7a8cc12.js" }
```

- **The core the bundles import, so the preview renders a module with the
  core the page mounts it with.** Before anything is written, each entry is
  bundled in memory with the bundles' own esbuild options, and every file it
  loads is mapped to its package (a directory whose package.json is named
  `@getforma/core`). The core is therefore the one the bundles reach,
  however they reach it: `formaAlias`, whose target esbuild resolves from the
  working directory (so a build run from a monorepo's root takes the root's
  core, as its bundles do); tsconfig `paths` to a vendored copy; a linked or
  pnpm-installed core, by its real path. When the bundles import cores whose
  frame runtimes differ (entries from two packages, each with its own core,
  or a library bundling its own), the build refuses rather than pick one
  (`BUILD-807`). Equal frame bytes may be copied once, but independent
  physical core copies still produce `BUILD-816`. When the bundles
  import no core, it copies the one installed where the build runs (the
  working directory, as Node finds a package). The entries must bundle at
  start, in watch mode too.
- **Never core's `dist/forma-runtime.js`.** That file shares the target's
  name, but it is the CDN alias of the auto-mounting runtime, which would bind
  the whole frame document instead of rendering the host's module in tier (c).
- **Minified in the output, as published in core** (FORMA-190, from the A2
  audit's F1). forma-server writes this runtime into every preview document
  under `no-store`, so each load pays its bytes: core's file is 164 KB
  readable. Core's published file stays readable (anything published to npm
  does); a production build writes an esbuild transform of it (whitespace and
  names, ES2022, deterministic) into `dist`, before the hashing pass, so the
  file's name, its SRI in the manifest and the SHA-256 forma-server computes
  for the frame's policy are those of the bytes served, and the script the
  browser runs is the one hashed. The size report's frame row reports those
  served bytes beside core's file. No source map is written: the script is
  inlined in an opaque-origin frame with `connect-src 'none'`, so a map could
  not be fetched, and its comment would be part of the hashed bytes. Watch mode
  copies core's bytes unchanged (a development build, readable in the browser's
  tools): that is the copy to debug. It is inlined, never
  fetched: no route loads it, it gets no `.br` or `.gz` copy, and the worker's
  lists leave it out.
- **It refuses what forma-server would refuse** (FRAME-103), before anything is
  written, so the previous output stays as it was: `BUILD-805` when the core
  the bundles import has no frame runtime (older than 2.1.0) or no core is
  found, `BUILD-806` when the runtime is empty, not UTF-8, or contains
  `</script` or `<!--` (in any case), a carriage return or a NUL, and
  `BUILD-807` as above, and `BUILD-823` when esbuild cannot minify it. The
  `BUILD-806` check runs on core's file and again on the minified bytes. Each
  fails the build with or without strict mode (`docs/DIAGNOSTICS.md`).
- **Watch mode** writes it unhashed as `forma-runtime.js`, and the dev manifest
  names it as itself, as it does every watched asset.
- **Off** (the default, or `false`), nothing is read and the output is
  byte-identical to a build without the setting. While it is on, no entry may
  take the name `forma-runtime.js` in any case (`Forma-Runtime.js` is the same
  file on macOS and Windows); any value but `true` or `false` is a config
  error.

### The size report: route classes and ceilings

A production build classifies every route and holds it to its class's
ceilings (N2; DR-35 and the 3.1 performance decision). Sizes are gzip at level 9, a KB
being 1,000 bytes and a KiB 1,024; Brotli is reported beside them. A route over
an effective error threshold fails with `BUILD-819`, naming the route, class and
bytes, before publishing assets. Without configuration the error thresholds
remain the class ceilings below.

| Class | Which routes | Forma's code | All of the route's JavaScript |
|---|---|---|---|
| `no-interactive-region` | A server-rendered page with no island and no script of its own, or a route that lists no script | none | none (a service worker counted) |
| `islands` | A server-rendered page with islands | 28,420 B | 75 KiB (76,800 B), 365 KiB for a canvas |
| `page-script` | A server-rendered page with no island, whose route names [scripts of its own](#the-script-of-a-page-without-an-island) | 28,420 B | as `islands` |
| `navigation-group` | A compiler-checked native owner in an explicitly built closed group | 40,708 B (ordinary core ceiling + prospective 12 KiB increment) | 64 KiB (65,536 B), including the worker; canvas does not raise it |
| `whole-page-mount` | An entry declared `ssr: false`, or any route of an application built without `ssr` | 28,420 B | as `islands` |

A route that bundles `@getforma/ag-ui` or `@getforma/a2ui` has one more figure. Their
code is Forma's too, but it is held to its own 68,500 B, reported as `agentUi`. Such a
route has 31,000 B for core and the router, or its class's allowance where that is more:
an island and the renderer of the agent's surfaces each use parts of core that the other
does not. Its ceiling for all JavaScript is higher by the agent UI bytes it measures, up
to 68,500 B: an `islands` route with 20,000 B of agent UI code is held to 96,800 B. The
application's own code gains no room. A route that bundles neither is measured and reported as if the
allowance did not exist. `@getforma/a2ui/inspector` is a panel for development: watch
mode has it, and in a production build it does nothing and the build says so. The build
also says so when a page has `@getforma/a2ui/testing` or `@getforma/ag-ui/testing` in it.

The [3.1 performance decision](../../docs/release/3.1-PERFORMANCE-TRADEOFFS.md)
raises the Forma-code ceiling by 320 bytes from 28,100 B to 28,420 B for the
selected effect implementation. The indexed route measures 28,304 B; all total
JavaScript limits stay unchanged. Fresh packed startup qualification remains
required under the separately versioned acceptance policy. Source constants
alone do not establish release qualification.

The [FORMA-301 size contract](../../docs/proposals/FORMA-301-SIZE.md) adds the explicit group class under the reviewed N3/N4 design. Its aggregate build gate does not prove the separate 12 KiB incremental consumer target; that requires a paired measurement including new shared-core code. Ordinary class ceilings and the standalone core cap remain unchanged.

Forma's code is `@getforma/core`, `@getforma/router` and `alien-signals` as bundled, attributed
from the bundler's metafile, plus the identity banner Forma's build writes at
the top of every JavaScript file (about 30 B gzip for each file the route
loads cold); the application's own code is outside that ceiling. A route's JavaScript is the files the manifest lists for it and the
generated `sw.js` when the route lists any script (forma-server registers the
worker only on such pages).

**`canvas`.** A page that hosts many modules and is JavaScript-heavy by design
declares it on its route:

```ts
routes: {
  "/studio": { js: ["studio"], css: ["studio"], canvas: true },
},
```

A canvas may ship 365 KiB of JavaScript instead of 75 KiB; Forma's code stays
under 28,420 B either way, and the declaration gives nothing to a route
without JavaScript. Only `true` or `false` is accepted (anything else is a
config error, reported before anything is written). It is provisional public
configuration: declare it for a page that really is a canvas. Other heavy pages
can use a measured application budget without claiming to be canvases.

The report is printed after the bundle summary, returned as
`BuildResult.sizeReport` (`BuildResult.sizes` is its routes) and written,
without the build's times, as `size-report.json` beside `manifest.json`: for the
same sources the same bytes, since the application embeds the directory, and
forma-server refuses to serve it. The times by phase (`bundle`, `hash`,
`compress`, `manifest`) are printed and in `BuildResult.sizeReport.times`. With
`previewFrame`, a frame-document row reports the runtime forma-server inlines
into every preview document. Watch mode reports nothing: its bytes are not what
a route ships.

### Application size policy (FORMA-232)

`sizeBudgets` changes application build policy, not framework qualification,
correctness or browser responsiveness. Its version is explicit:

```ts
sizeBudgets: {
  version: 1,
  defaults: { javascript: { warning: 69_120, error: 76_800 } },
  routes: {
    "/reports": { javascript: { warning: 90_000, error: 100_000 } },
  },
},
// Optional external report path; default: `${outputDir}.size-report.json`.
sizeReportJson: "evidence/size-report.json",
```

The metrics are `forma` (estimated bundled Forma gzip contribution) and
`javascript` (all cold-route JavaScript gzip bytes, including the registered
worker). A route that bundles an agent UI package also has `agentUi` (the estimated
gzip contribution of the two packages); on any other route that metric has no effect.
Thresholds are nonnegative safe integer bytes, gzip level 9. A value
**equal** to a threshold is permitted; strictly greater warns or fails. An
explicit `{ warning: 80_000, error: null }` is warning-only and builds successfully.
At least one threshold is required per configured metric. Omitted `error` uses
the route's default ceiling; omitted `warning` is 90% of the effective error, and
97% for `agentUi`, rounded down. Warning-only requires an explicit warning. Warning cannot exceed
error. Unknown fields, versions, exact route keys, nonfinite/fractional numbers,
and inverted thresholds are errors (`BUILD-826`), including in watch mode.

Precedence is route metric, application default metric, class default. A route
metric replaces that entire metric's application rule; its omitted fields use
class defaults as above. There are no wildcard routes. Class defaults retain
28,420 B ordinary Forma, 75 KiB page and 365 KiB canvas error limits; the verified
navigation group retains its separate 40,708 B / 64 KiB defaults. A route that
bundles an agent UI package has 31,000 B for Forma, 68,500 B for that code, and the bytes
measured of it are added to its JavaScript limit; a threshold for `javascript` alone is checked against the
lower limit first, so state its `error` when `warning` is above it. No-JavaScript
routes always enforce zero, whatever the configuration.

The default early warning is 90% of the class error ceiling. This is a headroom
signal, not an experimentally derived responsiveness threshold: the retained
composition spike at 27,674 B already used 97.4% of today's 28,420 B allowance,
and would warn before the failure boundary. It does not change existing build
failures or promise a particular runtime performance. Forma's code on a route with an
agent UI package has no early warning: its 31,000 B are what an island and the renderer
need together, so every such route is near them from the start. The warning for the agent
UI code itself begins at 99.5% of its limit, 68,157 of 68,500 B, because a page that
holds a conversation is above 90% by itself, and above 98% with a question, a table and a
tool of the page.

`FORMA_SIZE_POLICY=framework` explicitly selects unchanged framework ceilings
regardless of application overrides. The integrated check, CI, engine and packed
release qualification select it. A configured override remains visible in the
report but is not applied. Neither this setting nor an application override
changes unsupported-source refusal, static no-JavaScript rules, integrity,
CSP/Trusted Types, adoption, identity or runtime bounds.

The report remains schema 1, with an additive `routes[].budget` policy object
(version 1). Existing `ceilings`, `exceeded` and `over` still mean **default**
conformance, even if an application allows an excess. The policy object records
actual/default/effective values, estimate labels, configuration source, severity
and excess bytes. Use `budget.severity` for the effective build verdict. Console,
API and JSON carry the same policy. Warnings also appear in `BuildResult.warnings`.
On a size failure, the thrown error has `code: "BUILD-819"`, `sizeReport` and
`reportPath` (the exported `SizeBudgetError` type describes it).

Every measured production build atomically writes the external JSON report,
including a refused build, while preserving previous assets. A successful build
also writes the existing report inside `outputDir`. External reports must be
outside `outputDir`; protect or archive these build records as appropriate.
Watch mode validates the configuration but does not measure or enforce shipping
budgets on its unminified code and writes no new size report. A prior production
report is not a watch measurement.

`budgetThreshold` remains the legacy **Brotli all-assets** warning in the
manifest: JavaScript, CSS and fonts, excluding the service worker. It neither
sets nor overrides the gzip metrics above and does not fail builds. Use
`sizeBudgets` for cold JavaScript policy; do not compare their different units
and asset sets as if they were the same measurement.

Before increasing a budget, inspect the actual import/chunk graph and the
failed metric. Try a bounded safe improvement (unused or duplicate imports,
optional work, appropriate SSR) without deleting safety/accessibility or hiding
immediately needed code in deferred chunks. Record the route, old/new policy,
reason, alternatives, bytes and browser behavior in review. A permitted build
alone does not certify performance. Removing the override restores the default
policy; do not keep raising it until a build passes.

## What It Does

| Step | What happens |
|------|-------------|
| **Validate** | Rejects an unknown `serviceWorker` value, an `app` name forma-server cannot take, a `previewFrame` that is not a boolean, two entries sharing an `outfile`, an `outfile` that is a path (or `forma-runtime.js`, in any case, with `previewFrame`), a route naming an asset no entry produces, a route missing its `js` or `css` list, an `isolated` that is not a boolean, a `cssEntries` outfile that is the name of a page's own sheet (`<entry>.page.css`), `tailwind: true` with more than one input, or an `outputDir` that is itself a symbolic link or junction (`BUILD-824`, below), before touching `outputDir`; with `previewFrame`, finds the core the bundles import and reads and checks its frame runtime (`BUILD-805` to `BUILD-807`, and `BUILD-823` when it cannot be minified) |
| **Frame runtime** | (Optional, `previewFrame: true`) Writes the `dist/formajs-frame.global.js` of the `@getforma/core` the bundles import, minified (core's file stays readable; watch mode copies it unchanged), as `forma-runtime.js`, hashed with the other assets and left uncompressed |
| **Bundle** | esbuild bundles each entry point with JSX transform (`jsxFactory: "h"`) |
| **CSS** | For `cssEntries`: runs the Tailwind CLI on the one input, or joins the input files in their order. For a sheet that a page imports: bundles what each entry reaches into `<entry>.page.css` and links it to the entry's routes, before the sheets of `cssEntries` ([below](#the-style-sheet-a-page-imports)). Writes the pictures and fonts that these sheets name by a relative address ([below](#the-files-that-a-style-sheet-names)) |
| **Hash** | SHA-256 content hash appended to filenames (`app.a1b2c3d4.js`) |
| **Compress** | Brotli (level 11) + gzip (level 9) for `.js` and `.css`, and for the `.svg`, `.ttf` and `.otf` that a sheet names |
| **Manifest** | Writes schema 2: writer/app/build, aliases, route modes and filename-keyed immutable/SHA-384 metadata |
| **SSR** | (Optional) Emits one `<page>.ir` FMIR binary per entry for Rust server-side rendering |
| **Budget** | Warns if route brotli size exceeds threshold (default 200KB). Not in watch mode, whose output is not minified |
| **Size report** | Per route: its class (no interactive region, islands, page script, whole-page mount, authenticated navigation group), what it loads cold in raw, gzip -9 and Brotli bytes, Forma's code (`@getforma/core`, `@getforma/router` and `alien-signals` as bundled, attributed from the bundler's metafile, plus the identity banner Forma's build writes at the top of every JavaScript file) beside the application's, and the generated `sw.js` a route with JavaScript registers; with `previewFrame`, a frame-document row; the build's times by phase. Printed, returned as `BuildResult.sizeReport` (`BuildResult.sizes` is its routes), and written without the times as `size-report.json` beside the manifest (forma-server never serves it). **The gate:** a route over its class's ceiling fails the build with `BUILD-819` before assets are published, retaining its external report and naming the route, its class and bytes (DR-35 and the 3.1 performance decision; application policy is configurable as above, framework qualification stays fixed): Forma's code at most 28,420 B gzip -9; all of a route's JavaScript at most 75 KiB, or 365 KiB if the route is declared `canvas: true`; none at all on a route with no interactive region. Verified navigation groups have the separate fixed 40,708 B Forma / 64 KiB total class above. A route that bundles `@getforma/ag-ui` or `@getforma/a2ui` has another 68,500 B for that code, and the bytes measured of it, up to that figure, added to its JavaScript limit |
| **Swap in** | A production build writes all of the above into a staging directory beside `outputDir` (`.<name>.forma-staging-…`) and swaps it in only when every step has succeeded: a build that fails part way leaves `outputDir` exactly as the last good build left it, so the application never embeds half a build. Watch mode publishes browser outputs only after a successful build and replaces files by rename; failed compatibility checks preserve the previous outputs |

**A symlinked `outputDir` is refused (`BUILD-824`).** The swap renames a real directory over `outputDir`, which over a link would replace the link and leave the previous build in its target, where whatever serves the link keeps reading it (watch mode removes the link when it empties `outputDir`). Neither mode follows the link: the build fails first, before staging, deleting or writing anything, naming the link and the directory it points at, and the link and its target are left as they were. Set `outputDir` to the target, or build into a real directory and copy it where the link points. A link that points at nothing is refused too. Only `outputDir` itself is checked: a symlinked directory above it (`/var` on macOS, `link/dist` with `link` a symlink) is followed, and the output is swapped in beside `outputDir` inside the directory the link names. A mount point (a container volume) is not a link and still has its contents replaced in place.

## Configuration

```ts
import { build, type BuildConfig } from "@getforma/build";

const config: BuildConfig = {
  // Required (app may instead come from a valid nearest Cargo package name)
  app: "my-app",
  entryPoints: [
    { entry: "src/home/app.tsx", outfile: "home.js" },
    { entry: "src/dashboard/app.tsx", outfile: "dashboard.js" },
  ],
  routes: {                          // each route needs both js and css; [] for none
    "/": { js: ["home"], css: ["home"] },
    // canvas: true declares a page that hosts many modules: its JavaScript may
    // be 365 KiB gzip -9 instead of 75 KiB (the size report's ceilings)
    "/dashboard": { js: ["dashboard"], css: ["dashboard"], canvas: true },
  },
  outputDir: "dist",

  // Optional
  cssEntries: [
    // Tailwind: runs @tailwindcss/cli on the input, which is one file that @imports the others
    { input: "src/app.css", outfile: "app.css", tailwind: true },
    // Otherwise: concatenates the inputs in order. A relative url() in any of them brings its file
    { input: ["src/reset.css", "src/theme.css"], outfile: "dashboard.css" },
  ],
  fontDir: "src/fonts",              // Copy .woff2 files to dist
  ssr: true,                          // Enable FMIR emission
  ssrEntryPoints: {                   // page name (outfile minus .js) -> entry
    home: "src/home/app.tsx",         // the file with mount()/activateIslands()
    dashboard: "src/dashboard/app.tsx",
  },
  // strict: true,                   // Legacy no-op: 3.0 always refuses unsupported SSR
  // diagnosticsJson: "ssr-diagnostics.json", // Also write them as JSON, outside outputDir (or FORMA_DIAGNOSTICS_JSON=<path>)
  // previousDist: "../previous-release/dist", // Keep the live release's assets for open tabs; see "Retention"
  // security: true,                  // This release fixes a vulnerability: retain nothing (or FORMA_SECURITY_RELEASE=1)
  previewFrame: false,                // true: write core's frame runtime, minified, as forma-runtime.js (forma-server's PageResponse::frame)
  clientTemplates: false,             // opt in for frequently created lists; requires compiler/core support, keeps all route size budgets
  // catalogs: ["src/catalogs/reports/catalog.ts"], // A2UI catalogs to write and serve (experimental); see "A2UI catalogs"
  watch: false,                       // Rebuild on change; writes a dev manifest and, with ssr, each page's .ir
  budgetThreshold: 200_000,           // Warn at 200KB brotli per route
  formaAlias: "@getforma/core",       // What bare 'formajs' imports resolve to
  serverInlined: ["app.js"],          // Also keep the unhashed name on disk
};

await build(config);
```

`formaAlias` remains a migration bridge throughout 3.x. If the build's source
graph imports `formajs` or one of its subpaths, one warning lists the importing
files and the `@getforma/core` replacement. The same warning appears in
`BuildResult.warnings`; duplicate imports and the two production identity passes
do not repeat it. Erased TypeScript imports and re-exports are included. A
`build()` call with no legacy imports is quiet, including its initial watch
build. The alias still resolves as configured; omitting it does not make the
unavailable bare package resolve.

### The style sheet a page imports

`import './widget.css'` in a page, or in anything that the page imports, styles the page. Nothing is written in
`build.ts` for it: no list and no name.

```ts
// src/app.tsx
import '@getforma/a2ui/basic.css';   // a library's sheet
import './widget.css';               // your own, beside the component that it styles
```

The build gathers what an entry reaches into one sheet, writes it as `<entry>.page.<hash>.css`, and links it to each
route of that entry. `aliases` of the manifest has it as `<entry>.page.css`. `cssEntries` stays the way for an
application that wants one file, and so one request, for all of its sheets.

| | |
|---|---|
| What belongs to an entry | What it imports, what that imports, shared chunks, and what comes later through `import()`. The last is linked from the start too, because a browser loads no sheet when a chunk arrives. The route's `total_size_br` counts it, and the warning of `budgetThreshold` with it |
| The order in a route's `css` | First the sheets of its entries, in the order of `js`, then those that `routes[route].css` names. So where two rules weigh the same, the application's own sheet has the last word over a library's |
| Cascade layers in these sheets | The browser compares layers before it compares the order of sheets. So a rule of the application's sheet that is in a layer, as all of Tailwind's utilities are, loses to a library's rule that is in none. Between layers, the one that is named first loses to the later ones, and the sheets that a page imports are linked first. So the reset in Tailwind's layer `base` wins over a library whose rules are in a layer, such as `@getforma/a2ui/basic.css`. The build warns of that (`BUILD-828`): [a library's layer](#a-librarys-layer-that-loses) |
| A page without a browser script | Has its sheet too: a server-rendered page without an island sends no script and is styled. So is a component that only the server draws |
| Two routes, two pages | Two routes of one entry have one sheet. Two entries that import the same sheet each have it in their own: nothing is shared between them |
| Like any other sheet | Hashed, compressed, with its digest in the manifest and in the worker's list, retained for open tabs, and part of the deployment identity. In watch mode a change of it is a new file, which the manifest then names |
| `sideEffects` of a library | Does not take the import away, also where it is `false` |
| Without such an import | Every byte of every output is what it was |

What is refused, and what does not work:

| | |
|---|---|
| A `cssEntries` outfile named `<entry>.page.css`, also as `./<entry>.page.css` | Refused before anything is written, with the two names. The page's sheet would take its place |
| `tailwind: true` with more than one input | Refused before anything is written. Tailwind reads one file: `@import` the others in it |
| Tailwind's own words in an imported sheet, `@apply` and the like | Reach the browser as they are written, and do nothing there. Tailwind reads the one input of its `cssEntries` and no other sheet. Write plain CSS in a sheet that a page imports, or `@import` the sheet in Tailwind's input |
| A sheet that only a separate `ssrEntryPoints` file imports | Refused before anything is written, with the two files. A page's sheet is what its `entryPoints` entry reaches, so import the sheet there too |
| A picture or a font that is not there | Refused before anything is written, where a page imports the sheet: [the files that a sheet names](#the-files-that-a-style-sheet-names) |
| CSS modules (`*.module.css`) | Work in a page that the browser draws: the class names in the script and in the sheet are the same. What the server draws cannot use them: the compiler cannot read `styles.title`, and the build fails with `BUILD-207` in a page and `BUILD-610` in an island. In a production build the names are one or two letters, such as `.o`, and the build does not compare them with the other sheets of the page: no class in those should be that short |
| CSS modules in two entries of one route | Refused when the two are bundled apart, because two of their classes can get the same short name. Set `codeSplitting: true` and leave both in the shared graph. Watch mode warns |
| The entry of an owner of a navigation group | Cannot import a sheet itself: the compiler reads such an entry only for what it registers (`BUILD-611`). Import it in a component. The group has one sheet for all of its routes, `forma-navigation-<id>.page.<hash>.css` |

The sheet has a name of its own because the bundler names it after the entry, `dashboard.css`, which is also what an
application calls its own sheet in `cssEntries`. Under that name it replaced the application's sheet without a word
where the two met, and was linked by no route elsewhere (FORMA-650).

Verified by: `packages/build/tests/page-css.test.ts`, and in a browser by
`packages/build/browser-tests/page-css.spec.ts`.

### The files that a style sheet names

`url(./images/layers.png)` in a sheet is the file beside that sheet. The build writes it to the output with the hash of
its content in its name, in small letters, and the sheet names it there: `/_assets/layers.1a2b3c4d.png`. So the sheet of a map, an editor
or an icon font brings its pictures and its fonts, and nothing has to be copied or rewritten:

```ts
import 'leaflet/dist/leaflet.css';   // in a page, or the path of the file in cssEntries
```

It holds for a sheet that a page imports, and for `cssEntries` with one input, with several, and with `tailwind: true`.

| | |
|---|---|
| Which addresses | Each relative one, also without a dot (`images/x.png`), in `url()` and in `image-set()`. It counts from the sheet that says it, also where that sheet came by `@import`. An address that a class of Tailwind has, as in `bg-[url(./x.png)]`, counts from the input. Tailwind takes such a class from any file that it reads, a README too |
| Which stay word for word | `data:`, `https:`, `//host`, `/static/pin.png`, `#name` and `?x`. Nothing is fetched. An address that your server answers itself begins with a slash |
| `?v=4.7.0`, `#iefix` and `?#iefix&v=4.7.0` | Are no part of the file's name, and stay behind the new one |
| An address without a file, in a sheet that a page imports | The build stops before anything is written. One message has them all, each with its sheet, its line and the path that was looked at |
| The same in `cssEntries`, and an `@import` there without a file | Stays as it is written, and the build goes on: your server may answer it. One warning has them all, also with what a browser will ask for. `url(../images/pin.png)` is `/images/pin.png` there. Written so, with the slash, the build says nothing of it |
| What a sheet can bring | Pictures and fonts: `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`, `apng`, `svg`, `ico`, `cur`, `bmp`, `woff2`, `woff`, `ttf`, `otf`, `eot`. Any other file is none, as if it were not there, because what a sheet names is public. The sheet of an installed package can name files of packages that you have in your `node_modules`, installed or linked from your workspace, and the same holds for the sheets that it imports and for `composes`. So a theme can import the tokens of your workspace, `@import "@acme/tokens/tokens.css"`. A folder that is linked there is a package if it has a `package.json`. The sheet has to say the name of the package: an alias for it, from the `imports` or `browser` field of the theme, can stop the build. It cannot name a file by a path that leads out of packages, nor by a link inside of a package that leads out of it, nor a file of the application that is built or of a folder above it, also where `node_modules` links that. Your own sheets can name a file anywhere, and so can those of a package that you link from your own folders |
| The sheet of an installed package that names another file | The build stops, or warns for `cssEntries`. There are two ways. Take the address out of that sheet with a patch of the package (`pnpm patch`, `yarn patch`, `patch-package`), and name the file in a sheet of your own. Or keep the package in a folder of your own that `node_modules` links to, as a workspace does: then its sheets can name any file of yours |
| Two sheets, one file | One output. So have two paths to one file, and two files of one name and content |
| In the manifest | Each is in `assets` with its digest, `immutable`. So it has the long cache, the service worker keeps it once the page has asked for it and checks it with its digest, and [retention](#retention-a-tab-opened-before-a-deploy) keeps it for open tabs. It is part of the deployment identity |
| Size | The files are in no figure of a route, because a browser loads only what the page shows, and no page preloads them. The report has one line with their number and bytes. What the service worker keeps of them costs every page with a script: a row in `sw.js`, about 60 B gzip for each file. So it keeps at most 64 of an application, the fonts first and then the pictures in the order in which the sheets name them. That is about 4,000 B at the most, and a sheet with 500 flags costs no more. What is over comes from the network and the browser's own cache, which keeps it as long |
| Compressed copies | `svg`, `ttf` and `otf` have them. The others are compressed already |
| Watch mode | A change of such a file is a new file and a new sheet, which the manifest then names. An address that leads nowhere, in a sheet that a page imports, is an error at its place, and the last good sheet stays. Watch mode makes the sheets of `cssEntries` once, at its start, and so their files too |
| `fontDir` | A font that it copies is not written twice: the sheet names the copy, which the pages preload. So `url(./inter.woff2)` and `url(/_assets/inter.woff2)` work as before |
| `cssEntries` whose sheets name no file | Joined as they are, every byte as before, also where they have addresses without a file. Where a file answers an address or an `@import` in one of them, the inputs are bundled as a page's sheet is, in their order and whatever their endings are. An `@import` of another host is then at the top, where a browser follows it |
| `@import` in `cssEntries` | Brings a sheet beside the one that says it, or of a package in `node_modules`: a `.css` file, or one with the ending of an input. In the sheet of an installed package it brings sheets of packages alone, as above |
| `@import` with `tailwind: true` | Tailwind's own tool follows it, by its own rules. A sheet that it reads can also load a script (`@plugin`), so import a package's sheet there only if you would run that package's script |
| `tailwind: true` | Tailwind leaves a relative address as the sheet says it and does not say whose it was. So where there is one, the build runs it again with `--map`, and once more to minify. A Tailwind that has no `--map` leaves such addresses as they are, with a warning |
| `@import url(./x.css)` with `tailwind: true` | Brings nothing: write `@import "./x.css"`. Before `@import "tailwindcss"`, Tailwind leaves it in the sheet, a browser asks for `/_assets/x.css`, and the build warns. Behind it, Tailwind drops it with a warning of its own |
| A picture in a script, `import logo from './logo.png'` | Is another thing, and fails as it did: `No loader is configured` |

Verified by: `packages/build/tests/sheet-files.test.ts`, and in a browser by
`packages/build/browser-tests/sheet-files.spec.ts`.

### A library's layer that loses

Two layers of one page: the one that is named first loses, whatever its rules are. The sheets that a page imports are
linked first, so the layer of a library is named before the application's, and then the application's reset wins over
all of the library. The build warns with `BUILD-828` and goes on. There is one warning for each sheet,
with all of its layers that lose and the routes where they do, as in `on /r0, /r1 and 11 more`. It names the layers that
win over them, and gives the lines to write:

| What imports the library | What the warning says to write |
|---|---|
| A script, of yours or of a package | The order in a `layers.css` of its own, or as the first line of the one that is there, and `import './layers.css';` before the import of the library. With Tailwind it is `@layer properties, theme, base, a2ui, components, utilities;` |
| A sheet of yours | The order as the first line of that sheet |

| The layers | Their order in that line |
|---|---|
| A layer of the application has the name of a reset: `reset`, `base`, `normalize` or `preflight`, also as in `my-reset` | The library behind it, and before the others. Its own layers stay in the order that it states |
| None has | As it is. Write the library's layer behind one that it should win over |
| The library's layer has no name | It can stand in no order, and the warning has no line. Import its sheet in one of your own, into a layer with a name: `@import "library.css" layer(library);` |

A layer that is meant to lose to all the others is named first in that line, and the build is silent. The warning has
that line too, with the library's other layers in the order that it states. It is silent
too where no layer of the application comes after the library's, and where a sheet of the route states an order with
the two and the browser follows it. An order that comes after the library's sheet is too late: the warning stays.

Verified by: `packages/build/tests/layer-order.test.ts`, and in a browser by
`packages/build/browser-tests/followed-advice.spec.ts`.

### A2UI catalogs (`catalogs`, experimental)

A catalog lists the components an agent may draw with. An application declares
one in a `catalog.ts` with `@getforma/a2ui/define`, and names the file here:

```ts
await build({
  // ...
  catalogs: ["src/catalogs/reports/catalog.ts"],
});
```

| When | What happens |
|---|---|
| Before anything is bundled | The catalog's `generated/` folder is written beside the file: its document, types, page, server notes and text for a model. A file that is right is left alone |
| In the output | The document is at the path its id names. `https://example.com/catalogs/reports/v1/catalog.json` is `dist/catalogs/reports/v1/catalog.json`, and is in the manifest's `assets` with its digest. So is each released document kept in `published/` beside the file |
| In the output, with `ssr: true` | Each view is compiled to a module of its own, `SummaryTable.aa0aef99.ir`, for a server that draws surfaces. The manifest names it under the catalog's id |
| On a save, in watch mode | The same again. The files in the catalog's folder are watched, so a view that takes markup from a file elsewhere is compiled again on the next save in the folder. A save that is refused is printed, and the files written last stay in use. A view that a server cannot draw holds back the modules of its own catalog and no other |
| When a catalog is refused | The build fails with `file:line:column  what is wrong`, and the previous output stays |

The files are written by the application's own `@getforma/a2ui`, which this
package does not depend on. Without one the build stops with `BUILD-809`.
`@getforma/a2ui` is not on npm yet: its
[README](https://github.com/getforma-dev/forma/tree/main/packages/a2ui#readme)
says where it stands.
A build without `catalogs` writes what it always did.

With `ssr: true`, the manifest has a member `catalogs`:

```json
"catalogs": {
  "https://example.com/catalogs/reports/v1/catalog.json": {
    "views": { "SummaryTable": "SummaryTable.aa0aef99.ir" },
    "server": { "SummaryTable": { "keys": { "rows": "id" } }, "Trend": { "browserOnly": true } }
  }
}
```

`views` has a file of `assets` for each component, and `server` is the catalog's
`generated/server.json`. The 18 views of the Basic Catalog stand there too, under its
own id: `@getforma/a2ui` brings them compiled. A view that a server cannot draw fails
the build with the compiler's diagnostic. Change the view, or mark its component
`browserOnly` in `catalog.ts`: its file then exports a component that draws itself, and
the server leaves its place to the page. A `forma-server` that does not know the member
ignores it.

**An application with no catalog of its own** draws with the Basic Catalog alone: its
page imports `@getforma/a2ui/basic`. It names the same in place of a file, and with
`ssr: true` its manifest lists the views of the Basic Catalog for its server:

```ts
await build({
  // ...
  ssr: true,
  catalogs: ["@getforma/a2ui/basic"],
});
```

| | With `'@getforma/a2ui/basic'` in `catalogs` |
|---|---|
| With `ssr: true` | `catalogs` in the manifest has the Basic Catalog: its 18 views, each a file of `assets`, and its notes. They are the ones the `@getforma/a2ui` brings that is installed where the build runs |
| Written | No `generated/` folder, and no document in the output: the page has the catalog in its script |
| Beside a `catalog.ts` | Nothing changes. An application with a catalog has the Basic Catalog already |
| Without `ssr` | Nothing, and the build says so. An empty `catalogs` stays what it was |
| Without `@getforma/a2ui` | `BUILD-809`, as for a `catalog.ts` |

**A catalog that a package brings** is named by the package, with its scope:

```ts
await build({
  // ...
  ssr: true,
  catalogs: ["src/catalogs/reports/catalog.ts", "@getforma/a2ui-data"],
});
```

| | With the name of a package in `catalogs` |
|---|---|
| The package | Has `./views.json` among its exports: `{ "id", "server", "views", "document" }`, with the catalog's id, its `server.json`, a file for each compiled view and the file of its document. Each is in the folder of `views.json` or below it, with links followed. A view has the name of its component, such as `Table`, and is a compiled module. The document is JSON whose `catalogId` is the `id` |
| In the output | The document, at the path its id names: `a2ui/catalogs/data/v1/catalog.json` for `https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`. A server reads it there, as it reads your own |
| With `ssr: true` | `catalogs` in the manifest has the package's catalog after your own and before the Basic Catalog. Its views are copied as they were released, each a file of `assets` |
| Written | Nothing in the package, and no `generated/` folder |
| A catalog of your own with the same id | Goes before the package's, in the manifest and in the output |
| A catalog of another id with the same path, yours or another package's | Fails the build: both documents would be one file. The path of an id leaves out its host |
| Without the package, or without `./views.json` in it | `BUILD-809`, before anything is written |
| An entry of `views.json` that is not as above | `BUILD-809`, before anything is written: the message has the package, the entry and the reason |
| What you trust with it | Its compiled views are the markup that your server writes, so they are trusted as a script of the package is |

A name is a package when it is no file and reads `@scope/name`. Any other name that is no file is refused as before.

`forma catalog build` writes the same files without a build, and `forma catalog check`
finds what is out of date or changed after its release. Both call
`runCatalogs(files, { check })` of `@getforma/build/catalogs`, which passes over
`'@getforma/a2ui/basic'` (`BASIC_CATALOG`): it has no files.

With forma-server, one route serves the documents:

```rust
async fn catalog(uri: Uri, headers: HeaderMap) -> Response {
    serve_asset::<Assets>(Path(uri.path().trim_start_matches('/').to_owned()), headers).await
}
let app = app.route("/catalogs/{*path}", get(catalog));
```

### Retention: a tab opened before a deploy

While a deploy rolls out, and for as long as a tab stays open, a page of the
previous release asks for hashed files (a lazily imported chunk) that the new
binary does not embed. Your pipeline keeps the previous release's `dist/` as a
release artifact (the one that is live) and passes its path as `previousDist`.
The build copies that release's own hashed assets into the new `dist/`, listed in
`manifest.json` as `{ "immutable": true, "retained": true, "integrity": ... }`, and
forma-server serves them as it serves any immutable asset, so you embed one
`dist/` and a one-deploy-old tab still loads its chunks.

- **One generation.** What the previous release itself retained is not copied
  again, so the assets at most double and a tab two deploys old gets a 404 for a
  chunk it asks for, which your code handles as it handles any failed `import()`.
- **Never copied:** `manifest.json`, `sw.js`, the `.ir` modules, and files that
  are not immutable (unhashed fonts). A file the new build also emitted under the
  same name is its own and is not flagged.
- **Checked.** Each copied file's bytes must match the SHA-384 the previous
  manifest recorded; a missing, linked or altered file fails the build with
  `BUILD-821`. A path that is not a usable previous release fails it with
  `BUILD-820`: it must be another directory than `outputDir` (which the build
  replaces whole), of the same `app`, not a watch build. A previous dist whose
  manifest is not schema 2 (your first 3.0.0 deploy over a 2.x release) retains
  nothing, and the build says so.
- **First deploy:** leave `previousDist` out; nothing is copied.
- **Security releases (L-16, SR45):** mark every release that fixes a
  vulnerability, a Forma security upgrade included, with `security: true` or
  `FORMA_SECURITY_RELEASE=1` (a `false` in the config does not unmark it). The
  build then retains nothing and the revoked build's files are not served; a
  revoked build's open tabs meet 404s for their lazy chunks.
- **Trust.** The SHA-384 check catches a damaged or altered file, not someone who can
  also rewrite the previous `manifest.json`: the previous `dist/` is trusted like your
  source. Keep it as a protected release artifact.
- `FORMA_SECURITY_RELEASE` is read like `FORMA_STRICT`: `1` or `true` (any case,
  trimmed) marks; unset, empty, `0` or `false` does not; anything else fails the build
  (`BUILD-822`).
- Watch mode ignores both options.

The identity does not depend on the retained set: the same inputs give the same
`build`, the same non-retained entries and, with the same previous release, a
byte-identical `dist/`.

## Output Structure

```
dist/
├── home.a1b2c3d4.js         # Content-hashed bundle
├── home.a1b2c3d4.js.br      # Brotli compressed
├── home.a1b2c3d4.js.gz      # Gzip compressed
├── home.e5f6g7h8.css         # A sheet of cssEntries
├── home.e5f6g7h8.css.br
├── home.page.q7r8s9t0.css    # What the entry home.js imports (if it imports a sheet)
├── dashboard.i9j0k1l2.js
├── home.m3n4o5p6.ir          # FMIR binary (if ssr: true)
├── forma-runtime.y5z6a7b8.js # Core's preview-frame runtime, minified and uncompressed (if previewFrame: true)
├── layers.u1v2w3x4.png       # A picture or a font that a style sheet names
├── inter.woff2                # Copied fonts (never hashed)
├── SummaryTable.aa0aef99.ir  # A view of an A2UI catalog, for the server (if catalogs is set and ssr: true)
├── catalogs/reports/v1/catalog.json # An A2UI catalog, at the path of its id (if catalogs is set)
├── sw.js                      # Service worker (generated last, never hashed)
└── manifest.json              # Asset manifest (generated last, never compressed)
```

Nothing else is written. In particular an SSR build emits **only** `<page>.ir`
per entry, and one `.ir` for each view of a catalog: no island registry, no island metadata sidecar. (Through 0.1.9 it
also wrote `<page>.islands.js` and `<page>.islands.json`, which every consumer
had to delete by hand — see the CHANGELOG.)

The compiler's successful entry product determines whether an SSR page needs
browser code. A page with no reachable island definitions keeps its native IR,
CSS and fonts, but its manifest has `mode: "ssr"`, `js: []` and no module
preloads, unless its route names scripts of its own. Conditional islands still require JavaScript even when one request
renders no island. Explicit `ssr: false` entries retain normal browser output.

The first configured route entry remains its native owner before filtering.
Keep that name in `routes[route].js`; do not replace the configuration with the
filtered manifest array. Additional route entries must declare `ssr: false`: a
second server-rendered entry fails with `BUILD-611`. So does the entry of a page
without an island in `serverInlined`, because it has no browser output. Other
explicitly inlined resources remain available to their configured consumers.

#### The script of a page without an island

A page may need a script and no island: a plain form that a script listens to, or
the surface of an agent. Give the script an entry of its own, and name it after the
page's entry:

```ts
entryPoints: [
  { entry: "src/orders.tsx", outfile: "orders.js" },                   // the page, drawn by the server
  { entry: "src/orders-form.ts", outfile: "orders-form.js", ssr: false }, // its script
],
routes: { "/orders": { js: ["orders", "orders-form"], css: ["app"] } },
```

The manifest then has `js: ["orders-form.<hash>.js"]`. Nothing of `orders.tsx` is
sent, also not what it imports, so a script that only the page's entry imports does
not run. The script gets what any script of a page gets: the nonce, its digest, the
preloads and the service worker. The route's class is `page-script`, and all of its
bytes count. Several scripts are allowed. Without `codeSplitting` each has its own
copy of what it uses. A page with an island can name scripts in the same way. Its own
entry is then sent too, so set `codeSplitting: true`, or the route holds
`@getforma/core` twice, which can take it over its limit.

With `catalogs`, the build warns when a page has a place for a surface
(`data-forma-place`) and no script: a surface there would be shown and never become
live. Watch mode looks when it starts.

Split output keeps every static and dynamic JavaScript dependency of active
entries, plus CSS/font resources; chunks used only by a removed static entry
are omitted. So is the sheet that the bundler writes beside a chunk that
`import()` loads: the sheet of each entry that reaches the chunk holds its rules. Watch retains old generation files for existing documents. A
candidate classification becomes accepted only when its complete graph, IR and
manifest publication succeeds; a failed rebuild keeps the prior route policy.

## Asset Manifest

Manifest 2 separates logical aliases from metadata keyed by emitted filename.
Every route declares `ssr` or `browser`; an SSR route without a module fails the
build (`BUILD-817`). This abbreviated example omits measured digests and sizes:

```json
{
  "version": 2,
  "writer": "3.2.0",
  "app": "ledger",
  "build": "5f0c9a1e7d2b4c86",
  "aliases": {"home.js": "home.a1b2c3d4.js", "home.ir": "home.a1b2c3d4.ir"},
  "assets": {
    "home.a1b2c3d4.js": {"immutable": true},
    "home.a1b2c3d4.ir": {"immutable": true}
  },
  "routes": {
    "/": {"mode": "ssr", "js": ["home.a1b2c3d4.js"], "css": [],
      "fonts": [], "ir": "home.a1b2c3d4.ir", "total_size_br": 0,
      "budget_warn_threshold": 200000}
  }
}
```

The actual build includes `integrity: "sha384-<base64>"` for each asset, computed
from its final uncompressed bytes. Compression sidecars, the manifest and the
worker are excluded. Integrity enforcement is FORMA-111; emission alone does not
provide that enforcement.

### The deployment identity (`build`)

`build` is the build's deployment identity: 16 lowercase hexadecimal characters
(`dev` in watch mode). A production build computes it first, from every output of
a first bundling pass (the JavaScript and CSS bundles, the other emitted files and
the `.ir` modules, plus the css entries and fonts) and the writers' versions, and
only then compiles it in:

- as the constant `__FORMA_BUILD__` (esbuild `define`), which `@getforma/core`
  compares with the `data-forma-build` attribute forma-server writes on the page's
  root before it activates anything;
- as a `/*forma-build:<id>*/` banner in every JavaScript output, so the names,
  which hash content, change with the identity: every deploy renames every bundle.

The same inputs give the same identity wherever they are built from (esbuild
hashes paths relative to the working directory, so build from the project root).
An edit that changes no output byte, a comment, changes nothing and disturbs no
open tab. The identity does not depend on a previous `dist/`. The first pass
costs one more bundling run; the compiler's lines for it are not printed twice.

forma-server validates the schema, writer window, app, references and route modes
before loading modules. It resolves logical names through `aliases` and reads
cache immutability from metadata, including retained entries. Schema 1 and missing
`app` are refused. Rebuild assets with the aligned 3.x package set.

Verified by: `packages/build/tests/manifest-compatibility.test.ts`,
`crates/forma-server/tests/manifest_compatibility.rs`, and
`crates/forma-server/tests/manifest_cache.rs`.

### Watch mode is a development build

Watch mode resolves each package's `development` export condition, as Vite's
dev server does: it passes esbuild `conditions: ['development', 'module']`
(`module` because listing any condition drops esbuild's automatic one) and
defines `process.env.NODE_ENV` as `"development"`. `@getforma/core` points the
condition at a build that keeps its development warnings (hydration
mismatches, dropped props, the `FORMA_W_DEPRECATED_` codes), so they reach
the browser console while you develop. A production build passes neither: it
resolves the files it always did and logs none of them.

### Watch mode and server-rendered pages

Watched JS/chunks use esbuild's linked generation filenames, and IR filenames
include their SHA-256. New bytes are staged before an atomic manifest rename
selects the complete generation. Earlier files stay available for readers holding
an earlier manifest or HTML response, until a fresh production build replaces the
output directory. Failed compilation, validation or final publication keeps the
accepted manifest and its referenced bytes. Always resolve output through manifest
aliases; watched entry and IR filenames are no longer stable logical names.

With `ssr: true`, each browser context also watches the source and type inputs
of its SSR entry (`ssrEntryPoints`, else its browser entry). A successful cycle
returns JS and IR together; an SSR-only edit triggers the same paired cycle.
Compiler and publication errors keep the last accepted generation. Each native
rewrite logs its logical name and time, for example
`IR rewritten: home.ir in 36 ms`; the manifest holds its actual hashed filename.

In debug builds, `forma-server` validates the new manifest and module together.
A refused update retains the previous module and asset snapshot. Route names
and modes are frozen after startup finalization; those changes need a restart.

### Removed server functions

A `"use server"` directive at module or function scope, including in an imported
module, fails every build with `BUILD-808`, regardless of `strict`. Move server
work into an authenticated Rust route and call it with `fetch`. The initial
source check runs before output is replaced; watch rebuilds run the same guard.
The `wasm` configuration key and walker packaging step were removed in 3.0.0.
Islands re-render with core's `h()`; server rendering uses the native Rust walker.

Verified by `tests/server-functions-removed.test.ts` (directive and near-miss fixtures).

### SSR diagnostics and the server-renderable subset

SSR builds always enforce the [published subset](../compiler/docs/subset.md).
Every unsupported construct is reported with its stable code, original source
file, line, column, reason and fix. `build()` collects every page's diagnostics
before refusing publication; a failure leaves the previous output unchanged.
The direct compiler plugin applies the same gate.

`strict: true`, `strict: false` and the legacy `FORMA_STRICT` values `1`, `true`,
`0`, `false` or empty are compatibility inputs. They all select the same strict
behavior. The build reads no command-line flags. A watch rebuild that fails keeps
the page's last good product, then publishes normally after the source is fixed.

A refusal's message ends with two links: the catalogue on GitHub
(`packages/compiler/docs/subset.md`) and the diagnostics page for this release,
`https://getforma.dev/docs/<major.minor>/diagnostics/`. Both stay until the
GitHub link is dropped.

`diagnosticsJson: "<path>"` writes `{ version, strict: true, diagnostics }`, including
on failure. Each diagnostic carries `code`, `severity`, `page`, `file`, `line`,
`column`, `message`, `why`, `fix` and `docs`, the code's page,
`https://getforma.dev/docs/<major.minor>/diagnostics/#<code lowercased>`; so does each
diagnostic in `result.diagnostics` and a refusal's `error.diagnostics`. The report's path must be outside `outputDir`, including
through symlinks, hard links to files in `outputDir` included: the report is written to a
new file beside the path and renamed over it, so an existing file (a hard-linked one too)
is replaced and never written through (a report path that is a symbolic link to a file keeps the link and replaces its target; one that is a symbolic link to nothing is replaced by the report; a FIFO or device such as `/dev/null` is written in place; a report in a directory the build cannot write to fails with `EACCES`). An NFC and an NFD spelling of the same name
(macOS) count as the same directory when checking that, and a report directory that is a
symbolic link to nothing is refused up front, naming the link and its missing target.
Additive report fields do not change the schema version;
renaming, removing or changing a field's meaning does.

Without editing the build script, set `FORMA_DIAGNOSTICS_JSON=<path>` in the
environment of the process that calls `build()`: when the config leaves
`diagnosticsJson` unset, the build writes the same report to that path, resolved
against the working directory and checked like `diagnosticsJson` (a refusal names
the variable). An empty value counts as unset, and a `diagnosticsJson` in the
config, `""` included, wins over the variable.

```sh
FORMA_DIAGNOSTICS_JSON=ssr-diagnostics.json npx tsx build.ts
```

In watch mode the report is first written once every page has compiled, also when a
page fails and holds back the dev manifest, and then rewritten after every rebuild,
successful or failed, so it describes the sources as they are now. Each rewrite
renames a complete file over the report, so a reader never sees a partial one; a
rewrite that fails is printed and the next rebuild tries again.

Use a registered `browserOnly()` component for an explicitly browser-rendered
subtree, or `ssr: false` on an entry for a whole browser-only route. An unsupported
SSR expression cannot opt out of the gate merely by setting `strict: false`.

### The codes that a build stops or warns with

Every code that the sources of this package name, and no other. Each leads to the one place where it is explained, with
what to do. The codes below `BUILD-800` are the compiler's: the build reports them where it finds the same fault
itself, or says what the author of a catalog's view can do about one.
The [catalogue](../compiler/docs/subset.md#diagnostic-catalogue) has the compiler's other codes, which a build prints too.

| Code | What it is |
|---|---|
| [`BUILD-304`](../compiler/docs/subset.md#build-304--signal-read-once-in-a-reactive-position) | Signal read once in a reactive position |
| [`BUILD-602`](../compiler/docs/subset.md#build-602--page-component-the-compiler-cannot-resolve) | Page component the compiler cannot resolve |
| [`BUILD-606`](../compiler/docs/subset.md#build-606--module-emission-failed) | Module emission failed |
| [`BUILD-610`](../compiler/docs/subset.md#build-610--invalid-declared-page-props) | Invalid declared page props |
| [`BUILD-611`](../compiler/docs/subset.md#build-611--unsupported-islands-only-entry-or-static-route) | Unsupported islands-only entry or static route |
| [`BUILD-612`](../compiler/docs/subset.md#build-612--list-key-that-is-not-a-property-path-of-its-row) | List key that is not a property path of its row |
| [`BUILD-615`](../compiler/docs/subset.md#build-615--condition-that-is-not-boolean-typed) | Condition that is not boolean-typed |
| [`BUILD-616`](../compiler/docs/subset.md#build-616--list-source-that-is-not-a-function) | List source that is not a function |
| [`BUILD-801`](../compiler/docs/subset.md#build-801--ssr-build-without-getformacompiler) | SSR build without @getforma/compiler |
| [`BUILD-805`](../compiler/docs/subset.md#build-805--preview-frame-runtime-missing-from-getformacore) | Preview frame runtime missing from @getforma/core |
| [`BUILD-806`](../compiler/docs/subset.md#build-806--preview-frame-runtime-that-cannot-be-inlined) | Preview frame runtime that cannot be inlined |
| [`BUILD-807`](../compiler/docs/subset.md#build-807--bundles-that-import-more-than-one-getformacore) | Bundles that import more than one @getforma/core |
| [`BUILD-808`](../compiler/docs/subset.md#build-808--server-functions-were-removed) | Server functions were removed |
| [`BUILD-809`](../compiler/docs/subset.md#build-809--package-or-renderer-compatibility-cannot-be-satisfied) | Package or renderer compatibility cannot be satisfied |
| [`BUILD-810`](../compiler/docs/subset.md#build-810--raw-entry-not-on-the-allowlist-forma-raw-lint) | Raw entry not on the allowlist (forma-raw-lint) |
| [`BUILD-811`](../compiler/docs/subset.md#build-811--allowlist-entry-past-its-end-date-forma-raw-lint) | Allowlist entry past its end date (forma-raw-lint) |
| [`BUILD-812`](../compiler/docs/subset.md#build-812--allowlist-file-the-lint-cannot-use-forma-raw-lint) | Allowlist file the lint cannot use (forma-raw-lint) |
| [`BUILD-813`](../compiler/docs/subset.md#build-813--allowlist-entry-that-lists-fewer-uses-than-it-says-forma-raw-lint-note) | Allowlist entry that lists fewer uses than it says (forma-raw-lint; note) |
| [`BUILD-814`](../compiler/docs/subset.md#build-814--source-file-the-lint-cannot-read-forma-raw-lint) | Source file the lint cannot read (forma-raw-lint) |
| [`BUILD-815`](../compiler/docs/subset.md#build-815--application-identity-is-missing-or-invalid) | Application identity is missing or invalid |
| [`BUILD-816`](../compiler/docs/subset.md#build-816--the-build-contains-multiple-physical-copies-of-core) | The build contains multiple physical copies of core |
| [`BUILD-817`](../compiler/docs/subset.md#build-817--manifest-references-an-asset-the-build-did-not-emit) | Manifest references an asset the build did not emit |
| [`BUILD-818`](../compiler/docs/subset.md#build-818--worker-metadata-cannot-authenticate-an-asset) | Worker metadata cannot authenticate an asset |
| [`BUILD-819`](../compiler/docs/subset.md#build-819--a-route-is-over-its-size-policy) | A route is over its size policy |
| [`BUILD-820`](../compiler/docs/subset.md#build-820--the-previous-release-for-retention-is-not-usable) | The previous release for retention is not usable |
| [`BUILD-821`](../compiler/docs/subset.md#build-821--a-retained-asset-cannot-be-vouched-for) | A retained asset cannot be vouched for |
| [`BUILD-822`](../compiler/docs/subset.md#build-822--forma_security_release-is-not-a-value-the-build-understands) | FORMA_SECURITY_RELEASE is not a value the build understands |
| [`BUILD-823`](../compiler/docs/subset.md#build-823--preview-frame-runtime-that-cannot-be-minified) | Preview frame runtime that cannot be minified |
| [`BUILD-824`](../compiler/docs/subset.md#build-824--outputdir-is-a-symbolic-link) | outputDir is a symbolic link |
| [`BUILD-826`](../compiler/docs/subset.md#build-826--invalid-application-size-budget) | Invalid application size budget |
| [`BUILD-827`](../compiler/docs/subset.md#build-827--navigation-group-is-not-a-closed-native-product) | Navigation group is not a closed native product |
| [`BUILD-828`](../compiler/docs/subset.md#build-828--cascade-layer-of-an-imported-sheet-that-loses-to-the-applications-warning) | Cascade layer of an imported sheet that loses to the application's (warning) |

### Development service worker

Watch builds emit a network-only worker for stable `/_assets/` URLs. It bypasses
both CacheStorage and the browser's HTTP cache, immediately activates, and
deletes every cache named `forma-*`; caches named otherwise are left alone.
Production builds keep content-hashed assets cache-first in the worker's own
cache. If CacheStorage fails they answer from the network, and a failed cache
write (a quota error, say) never fails the response.

Without `app`, every worker mode deletes all `forma-*` caches except its own,
so Forma applications that share an origin delete each other's caches. With
`app`, the production worker's caches are named per application and build
(`forma:<app>:<build>`) and it deletes only its own application's (see
"Per-application workers" above).

When upgrading a running development app from the old cache-first worker,
rebuild the frontend, restart any server that embeds build output, then reload
so `/sw.js` updates. Reload once more after the new worker takes control if the
first navigation started under the old controller. No cache-clearing workaround
is needed for subsequent rebuilds. A server must actually serve the new asset
bytes; this worker change does not restart Rust or watch CSS on its behalf.

Run the controlled-page regressions with `npm run test:browser -w packages/build`
from the workspace root: the development worker's takeover, and a
per-application worker through upgrade, rollback and upgrade with two tabs open. It uses installed Chrome when bundled Chromium is
unavailable, or the explicit `FORMA_BROWSER_CHANNEL` override.

## Raw-entry lint (`forma-raw-lint`)

Raw HTML and the other ways out of escaping and Forma's policy are named, so
review and CI can find every one (DR-19, L-37). `forma-raw-lint` is the check
an application runs in CI (SR8): it fails on any use of those exits that its
allowlist does not list with an owner and an end date, and on any listed entry
past its end date. The allowlist becomes the inventory of the application's
raw entries.

```bash
npx forma-raw-lint src crates
```

```yaml
# .github/workflows/ci.yml
- run: npx forma-raw-lint --report raw-entries.json src crates
```

It reads TypeScript, JavaScript (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`,
`.mjs`, `.cjs`; not `.d.ts`), Rust (`.rs`) and HTML (`.html`, `.htm`) under
the files and directories it is given, skipping `node_modules`, `target` and
any file or directory whose name starts with `.`. Skips and `--exclude` are
applied before anything is read. A symbolic link is followed; one that leads
nowhere or loops is a `BUILD-814` (exclude it if it is not source), and a
file reached by two paths is read once. It needs nothing beyond this package:
an application that does not build with `@getforma/build` (a Rust-only one,
or one that uses `@getforma/core` alone) runs it with
`npx -p @getforma/build@3.2.0 forma-raw-lint …` after final publication.

**Point it at source, not build output.** A bundle that includes core carries
core's own raw entries: the registry key survives minification, and a
development build carries `data-bind:srcdoc` in a warning. Name the source
directories, or leave committed bundles out with `--exclude` (for example
`--exclude 'crates/*/assets/**' --exclude 'dist/**'`).

```
--allowlist <file>  The allowlist (default: ./forma-raw-allowlist.json, if it exists)
--root <dir>        What paths are relative to (default: the allowlist's directory, else .)
--exclude <glob>    Do not scan matching files or directories (**, *, ?); repeatable
--today <date>      Check end dates against this day, YYYY-MM-DD (default: today, UTC)
--json              Print the report as JSON instead of text
--report <file>     Also write the JSON report to this file
--exits             List the exits an entry's "exit" can name
```

**Exit codes.** 0, it passes; 1, a raw entry not on the allowlist
(`BUILD-810`), an entry past its end date (`BUILD-811`) or a source file it
cannot parse (`BUILD-814`); 2, a usage error or an allowlist it cannot use
(`BUILD-812`). An entry that lists fewer uses than its count, or none
(`BUILD-813`), is a note. [The codes](#the-codes-that-a-build-stops-or-warns-with)
have their explanations.

```text
BUILD-810 error body_prefix in src/server/mod.rs:772:9 (in index_handler): body_prefix: body_prefix set to a value not traced to RawHtml::trusted (a string still works in 0.2.x); not on the allowlist
forma-raw-lint: 6 raw entries in 123 files: 5 listed, 1 not on the allowlist; 0 allowlist entries past the end date; 0 allowlist entries listing fewer uses than they say. Fail.
```

### The allowlist

`forma-raw-allowlist.json`, version 1:

```json
{
  "version": 1,
  "entries": [
    {
      "path": "src/server/mod.rs",
      "symbol": "index_handler",
      "exit": "body_prefix",
      "owner": "studio",
      "until": "2027-01-31",
      "reason": "the hand-written app shell; moves to RawHtml::trusted (appendix E)"
    },
    {
      "path": "client/pages/DocsPage.ts",
      "line": 751,
      "exit": "dangerouslySetInnerHTML",
      "owner": "docs",
      "until": "2027-01-31",
      "reason": "sanitised search snippets; wrap in trustedHtml under kmd's policy"
    }
  ]
}
```

Each entry has:

- `path`: the file, relative to the allowlist's directory, with `/`.
- `line` or `symbol`, exactly one: the line, or the innermost named function,
  method, class, `impl` or module, as the lint prints it after `in`
  (`FormaStage.update`, `RawHtml::from_static`). A symbol survives edits
  around it; a line pins one use.
- `exit`: one of the names below.
- `owner`: who answers for it.
- `until`: `YYYY-MM-DD`, the last day the entry is valid, in UTC (the run's
  date is UTC's, as on a CI runner, so west of UTC an entry ends some hours
  before the local day does). The day after, the run fails until the owner
  removes the raw entry or renews the date. It may be at most a year after
  the run's date (an entry further out is refused, `BUILD-812`), so every
  entry is revisited at least yearly.
- `reason`: why it is raw, and where it is going.
- `count` (optional, default 1): how many uses of that exit the entry lists.
  A second use in the same function is not on the allowlist until the count
  says so, and an entry that lists fewer uses than its count is a `BUILD-813`
  note, so a count never leaves room for an unreviewed use.

An unknown field, a missing one, an exit the lint does not know or a date
that is not a real day stops the run with `BUILD-812`, naming the entry and
the field. The `--json` report's `rawEntries` lists every raw entry found,
listed or not, with its file, line, column, symbol and exit: the list an
allowlist starts from.

### The exits

TypeScript and JavaScript, inline scripts in HTML included:

| Exit | What the lint finds |
|---|---|
| `trustedHtml` | Each call of `trustedHtml()`, under any name it is imported or destructured as (`@getforma/core`, `./runtime`, the CDN's `FormaRuntime`), and each reference to it that is not a call, or that exports it under another name. |
| `dangerouslySetInnerHTML` | Any `__html` key, wherever it is written, whose value is not a `trustedHtml(…)` call or a `const` in scope bound to one (3.0 refuses a plain string at this sink); and the prop itself set to a value the lint cannot read as `{ __html: … }`: by JSX, `h()`, a quoted or computed key (a `const` holding the name included), shorthand, `obj.prop =`, `obj['prop'] =` or `Reflect.set(obj, 'prop', …)`. |
| `setHTMLUnsafe` | Core's `setHTMLUnsafe(el, markup)` given markup not traced to `trustedHtml()`. |
| `template` | Core's `template(markup)`, likewise. |
| `templateMany` | Core's `templateMany(markup)`, likewise. |
| `__createCompiledTemplate` | Authored use or re-export of the compiler-only template sink. Its lazy markup callback always needs review; generated compiler output is emitted after the application-source lint. |
| `reconcile` | A legacy runtime `reconcile(el, markup)` call, likewise. The lint recognizes this removed API for migration audits; use a `mountMarkup` handle's `update` in 3.0. |
| `mountMarkup` | The runtime's `mountMarkup(root, markup, options)` with an explicit tier, likewise: 3.0 requires trusted markup. |
| `MountHandle.update` | `update(markup)` on the handle `mountMarkup()` returns, given markup not traced to `trustedHtml()`: on a variable, field or property assigned the handle (`=`, `??=`, `\|\|=`, `&&=`, or an arm of a ternary), by dot or by bracket (`w.update(…)`, `w['update'](…)`), chained on the call (`mountMarkup(…).update(…)`), or destructured from it (`const { update } = mountMarkup(…)`, `{ update: up }`). The follow is by name, file-wide: a second object held under a handle's name, or another `update` destructured in the same file, is reported too, and an entry on the list says so. |
| `srcdoc` | A `srcdoc` prop, attribute or property (any case) set to a value not traced to `trustedHtml()`: JSX, `h()`, a quoted or computed key, `setAttr`/`setAttribute(…, 'srcdoc', …)` (a template literal or a `const` holding the name included), `.srcdoc =`, `['srcdoc'] =`, `Reflect.set` and `Object.defineProperty`. |
| `core-reexport` | `export * from '@getforma/core'` (or a subpath, or `export * as x from …`): every raw sink of core's behind the application's own module, where the lint does not follow its importers. A named re-export of a sink (`export { mountMarkup } from '@getforma/core/runtime'`, or a sink imported from core and exported) is reported under the sink's own exit. |
| `h('script')` | A `script` element built by core's `h()`: `h('script', …)` (any case), under a name `h` is imported as, on core's namespace, or JSX `<script>`. Its `src` runs under `'strict-dynamic'`; 3.0 refuses it in development and production (FORMA-109). |

Markup, in HTML files and in string literals in either language:

| Exit | What the lint finds |
|---|---|
| `data-bind:srcdoc` | The HTML runtime's `data-bind:srcdoc` binding, which no `trustedHtml()` can reach. |
| `list-row-srcdoc` | A `srcdoc` attribute whose value carries `{item`, a list row's binding, after character references (`&#123;`, `&lbrace;`) and string escapes (`\u{7b}`, `\x7b`) are decoded, as the runtime reads it. |
| `trusted-types-registry` | The string `@getforma/core#trusted-types`, the key of core's registry, through which the `forma` policy can mint without `trustedHtml()`. |

Rust:

| Exit | What the lint finds |
|---|---|
| `RawHtml::trusted` | Each `RawHtml::trusted`, path-qualified, as `<RawHtml>::trusted`, as `Self::trusted` in an `impl` for it, or through an alias of it from any file. |
| `RawHtml-alias` | `RawHtml` under another name: `use … RawHtml as X`, `type X = …RawHtml`, any `= RawHtml` (an associated type, a generic default). |
| `r#html` | The raw identifier `r#html`, the name of `RawHtml`'s private field. |
| `body_prefix` | A `body_prefix` other than `None` that is not `Some(&x)` (or `x.as_str()`, `&*x`) where `x`'s last binding in scope is `RawHtml::trusted(..)` as its whole value or is declared `RawHtml`, or `self.x` declared `RawHtml` by the `impl`'s own struct: a string still works in 0.2.x. |
| `config_json` | `config_json` set to anything but `None`: data's typed home. |
| `config_script` | `config_script` other than `None`: deprecated, handler text in a nonced script, removed in 3.0.0. |
| `into_parts_unchecked` | `PageResponse::into_parts_unchecked`. |
| `with_module_preloads` | `RenderCtx::with_module_preloads`, the typed home for `modulepreload` links. |
| `with_head_link` | `RenderCtx::with_head_link`, the typed home for head links. |
| `relax_trusted_types` | `PolicyExtensions::relax_trusted_types`, a route's Trusted Types relaxation. |

The three fields are found where a struct literal or an assignment sets
them (`field: v`, `x.field = v`), through an `Option` method that writes them
(`.replace`, `.insert`, `.get_or_insert`, `.get_or_insert_with`, `.as_mut`,
`.as_deref_mut`), and through a mutable borrow (`&mut c.body_prefix`, as
`mem::replace` takes).

A typed use is one raw entry, its constructor: `{ __html: trustedHtml(md) }`
lists `trustedHtml`, and `let shell = RawHtml::trusted(..)` with
`body_prefix: Some(&shell)` lists `RawHtml::trusted`.

### How it reads, and what it misses

TypeScript and JavaScript are parsed by esbuild, as the build parses them: a
file that does not parse fails the run (`BUILD-814`) rather than pass unseen
(a `.js` file is also tried as JSX and as TypeScript). The lint reads
esbuild's output, where types are gone, JSX is `h()` calls and comments are
dropped, so a name in a comment, a type, JSX text or a string is never read
as a use; positions are mapped back through esbuild's source map. Rust is a
token scan, not a parse: it knows Rust's lexical grammar (nested comments, raw
strings, byte and C strings, char literals against lifetimes, raw
identifiers) and pairs brackets, so a struct literal's fields, a struct's
declared fields, a `use` tree and a pattern are told apart. HTML is read in
one pass, tag by tag: a comment starts only in text, never inside a quoted
value; an inline script is parsed as JavaScript (one that does not parse is a
`BUILD-814`, and the rest of the file is still read); a script of another
type (`text/x-template`, `application/json`) is read as markup, as a string
literal is. A string literal's escapes are decoded before its markup is
read.

What it cannot see, and review must:

- A sink reached through core's module inside a callback
  (`import('@getforma/core').then((m) => m.template(s))`, or
  `.then(({ template }) => …)`). `template`, `templateMany`, `reconcile`,
  `mountMarkup` and `setHTMLUnsafe` are followed from core's own module names
  and `FormaRuntime`:
  through named, namespace and default imports, `require` and `await import`,
  destructuring and aliases of the namespace (`const { template } = F`,
  `const G = F`), and bracket access (`F['template']`). `trustedHtml` is
  matched by name wherever it comes from.
- Provenance across files or through a function: a sink passes only when its
  argument is a `trustedHtml(…)` call or a `const` bound to one in scope (a
  parameter, `let`, `var` or any nearer binding of the same name shadows it,
  and only a `const` is trusted), and `body_prefix` only when the last binding
  of its name in scope makes or declares a `RawHtml` (a shadowing `let`, a
  parameter or a closure or pattern binding in between undoes it), or for
  `self.x` that the `impl`'s own struct declares `RawHtml`. Everything else is
  reported, so the lint errs toward an entry on the list.
- A name built at run time: the registry key from variables
  (`` `${pkg}#trusted-types` ``) or found with `Object.getOwnPropertySymbols`,
  and an attribute name such as `` `data-bind:${attr}` ``. A key or name
  written whole, or as a sum of literals esbuild folds
  (`'@getforma/core' + '#trusted-types'`), is found.
- A Rust name assembled by a macro (`paste!`), and `body_prefix` carried in by
  struct update (`PageConfig { ..base }`).
- Props built from data at run time (`JSON.parse('{"dangerouslySetInnerHTML": …}')`,
  a key assembled from variables): the lint reads the names written in the
  source.
- `h()` given a tag only known at run time (`h(tag, …)`).
- `update()` on a mount handle the file does not see made or does not hold
  under a plain name: one passed in as a parameter or reached in a callback
  (`Promise.resolve(mountMarkup(…)).then((h) => h.update(s))`); one kept in a
  collection or a property (`[mountMarkup(…)][0].update(s)`,
  `map.get('w').update(s)`, `{ w: mountMarkup(…) }.w.update(s)`,
  `const [w] = [mountMarkup(…)]`); one returned by a wrapper in the same file
  (`function mount(r, s) { return mountMarkup(r, trustedHtml(s), …) }`, then
  `const w = mount(r, s); w.update(s)` or `mount(r, s).update(s)`: the wrapper's
  own call is listed once, and every `update` after it is unseen); and
  `Reflect.get(w, 'update')(s)` or a key held in a variable (`w[k](s)`).
- The browser's own sinks (`innerHTML`, `insertAdjacentHTML`, `document.write`,
  `Element.setHTMLUnsafe`, `document.createElement('script')`): not Forma's
  exits, and what Trusted Types refuses in the browser (DR-20).

## When Do You Need This?

| Scenario | Need @getforma/build? |
|----------|----------------------|
| Learning / prototyping | No — use Vite |
| Production with Vite only | No — Vite handles it |
| Production with content hashing + compression | Yes |
| Rust SSR with `forma-server` | Yes — emits FMIR + manifest |
| Multiple route entry points | Yes — handles multi-page builds |

## Compiler vs Build

| | `@getforma/compiler` | `@getforma/build` |
|---|---|---|
| What it is | Vite/esbuild plugins | Full build pipeline |
| Use case | Add to existing Vite config | Replace your build script |
| Eligible JSX list templates | Explicit `formaClientPlugin()` or string transform | Opt-in `clientTemplates: true` |
| Content hashing | No | Yes |
| Compression | No | Yes (Brotli + gzip) |
| Manifest | No | Yes |
| SSR IR emission | Plugin only | Integrated (loads the compiler when `ssr: true`) |
| Install | On its own | Alongside the compiler if you need SSR (optional peer dependency) |

## Part of the Forma Stack

### Frontend (TypeScript)

| Package | Description |
|---|---|
| [@getforma/core](https://www.npmjs.com/package/@getforma/core) | Reactive DOM library — signals, h(), islands, SSR hydration |
| [@getforma/compiler](https://www.npmjs.com/package/@getforma/compiler) | FMIR compiler and esbuild SSR plugin |
| [@getforma/build](https://www.npmjs.com/package/@getforma/build) | **This package** — bundling, hashing, compression, manifest |

### Backend (Rust)

| Package | Description |
|---|---|
| [forma-ir](https://crates.io/crates/forma-ir) | FMIR binary format — parser and native HTML walker |
| [forma-server](https://crates.io/crates/forma-server) | Axum middleware — SSR page rendering, asset serving, CSP headers |

### Full Framework

| Package | Description |
|---|---|
| [@getforma/create-app](https://github.com/getforma-dev/forma/tree/main/packages/create-app) | `npx @getforma/create-app` — scaffolds a Rust server + TypeScript frontend project |

## License

MIT

The recurring Chromium worker checks run the real `build()` output, including a
lazy module without a script tag. They verify cache replacement, network refusal,
offline reads and gzip/brotli decoding, then exercise two tabs through alternating
deployments, upgrade, rollback and retirement using `forma-server`'s actual
off-worker response. The release rehearsal injects its unpacked build package into
the same harness and requires every named observation. Its HTTP-cache clearing is
limited to the fresh browser context so HTTP caching cannot mask CacheStorage.

When `codeSplitting` is enabled, one physical entry may be configured both as an
SSR entry and with `ssr: false`. The Browser root keeps its whole-page mount;
the SSR root keeps only its activation policy. Both use the same captured
compiler sources and share ordinary dependencies, including core, in one graph.
Each logical Browser root executes its own entry body. Ordinary imports of that
physical entry retain its SSR identity; a re-exporting facade does not opt into
a second whole-page mount. Keep reusable components and module singletons in
ordinary shared modules and declare the mount source itself as the Browser
entry.

### JSX SVG namespaces

With the default `h` JSX factory imported from `@getforma/core` (or the legacy
`formajs` alias), lexical SVG children such as `<svg><a><title>Icon</title></a></svg>`
are created in the SVG namespace. HTML inside `foreignObject`, `desc` and `title`
and the existing MathML integration points keep their original namespace.
The build emits a private per-file factory; it adds no code to core. Props,
spreads and children evaluate once in their original order, before element
creation. The compiler composes these edits with adoption hooks on the same
captured source for SSR and Browser entries, leaving native IR unchanged.

Inline function children and control-flow callbacks within the JSX subtree inherit
that lexical namespace; JSX in an attribute expression does not.
This applies to lexical JSX. A separately declared component returning `<a>`
has no known lexical SVG parent; use the existing `svg()` scope or a known-parent
reactive child for that case. Handwritten `h` calls are unchanged. An authored
custom JSX factory, automatic JSX runtime, or a file with an inner custom `h`
binding retains its own factory behavior. The existing script construction
refusal and the deferred dynamic SVG title adoption limitation still apply.

The actual native/CSR/adoption namespace vectors are exercised by
`e2e/ssr/namespaces.spec.ts`; unit controls cover evaluation order, source drift,
SSR/Browser ownership, custom factories and generated-name collisions.
