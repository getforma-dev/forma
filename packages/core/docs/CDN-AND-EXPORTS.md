# CDN builds and subpath exports

Which file to load, and what each entry point contains.

> Every `@getforma/core@2.1.0` below is a retained pin to that historical
> published release. It does not describe the 3.x runtime mount contract.
> Pin a published version in production rather than `@latest`; a CDN URL is a
> dependency, and `@latest` is an unpinned one. The 3.x example below serves
> the installed 3.0.0 artifact locally. Copy `dist/formajs-runtime.global.js`
> from that package into the served `/vendor/` directory.

---

<a id="script-tag--iife-auto-initializes"></a>

## Script tag — IIFE, explicit mount

In 3.x, loading the runtime does not bind the document or observe later
insertions. An application script mounts reviewed markup under an owned root
and retains the lifecycle handle:

```html
<script src="/vendor/formajs-runtime.global.js"></script>
<main id="counter">
  <div data-forma-state='{ "count": 0 }'>
    <p data-text="{count}"></p>
    <button data-on:click="{count++}">+1</button>
  </div>
</main>
<script src="/counter.js"></script>
```

The application's external `counter.js` contains:

```js
const root = document.getElementById('counter');
const counter = FormaRuntime.mountMarkup(root, FormaRuntime.trustedHtml(root.innerHTML), { tier: 'reviewed' });
// Keep counter for counter.update(trustedMarkup) and counter.unmount().
```

This counter needs no fetch, outside-DOM or navigation grants; omitted grants
give none. `trustedHtml()` marks application-reviewed content, not sanitized
content. See [HTML-RUNTIME.md](HTML-RUNTIME.md) for explicit grants and
per-handle configuration.

The earlier 2.1.0 CDN URLs remain available as historical examples:

```html
<!-- jsDelivr (recommended) -->
<script src="https://cdn.jsdelivr.net/npm/@getforma/core@2.1.0/dist/formajs-runtime.global.js"></script>

<!-- unpkg -->
<script src="https://unpkg.com/@getforma/core@2.1.0/dist/formajs-runtime.global.js"></script>
```

Do not use the older release's automatic binding behavior as a 3.x recipe.

## Open an HTML file offline

For a reference page, a field checklist or a demo on a USB drive, keep Forma
beside the page. The classic script exposes the same exports as
`forma.esm.js` on `window.Forma`. Browsers such as Chrome can block imports
of local modules under `file://`. This page uses two ordinary scripts and
needs no server, bundler or network connection.

**Availability.** This build is new on `main`. The published 3.2.0 package
does not include it. To try it from a checkout, run `npm ci --ignore-scripts`
and `npm run build -w packages/core` at the repository root. Copy
`packages/core/dist/forma.global.js` into a `vendor` folder next to
`index.html`. Reserve `window.Forma` for this script. Save the example as
`index.html` and open it directly.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Offline counter</title>
  <main id="app"></main>
  <script src="./vendor/forma.global.js"></script>
  <script>
    const { createSignal, h, mount } = window.Forma;
    mount(() => {
      const [count, setCount] = createSignal(0);
      return h("button", { onClick: () => setCount(n => n + 1) },
        () => `Count: ${count()}`);
    }, "#app");
  </script>
</html>
```

Click twice to see `Count: 2`. The function that reads `count()` keeps the
label up to date. Reloading starts a fresh counter. Keep the relative
`./vendor/` path when moving the folder and load the file as a classic
script. The separate `formajs-runtime.global.js` exposes `FormaRuntime` for
markup directives.

Verified by `e2e/classic-script.spec.ts` > "the offline guide loads the browser ESM API as window.Forma from disk"

## ESM import — modern browsers, no bundler

Use `dist/forma.esm.js`. It is the only ESM artifact a browser can load
directly: it is built as a single file with `alien-signals` inlined, so there
are no bare specifiers and no code-split chunks for the browser to resolve.
(`dist/index.js` is the npm entry — it code-splits and imports
`"alien-signals"`, which a browser cannot resolve.)

The following import retains the historical 2.1.0 pin. For 3.0.0, copy its
`dist/forma.esm.js` to your served `/vendor/` directory and import from
`/vendor/forma.esm.js` instead. Provide an element with `id="app"`.

```html
<div id="app"></div>
<script type="module">
  import { createSignal, h, mount } from "https://cdn.jsdelivr.net/npm/@getforma/core@2.1.0/dist/forma.esm.js";

  const [count, setCount] = createSignal(0);
  mount(() => h("button", { onClick: () => setCount((c) => c + 1) }, () => `${count()}`), "#app");
</script>
```

unpkg equivalent: `https://unpkg.com/@getforma/core@2.1.0/dist/forma.esm.js`

> **Load one copy of core per app.** Choose `forma.global.js`,
> `forma.esm.js` or the npm entry. Each browser bundle carries a private
> copy of the reactive core. Mixing copies splits signals, the owner tree
> and the island registry. Production builds keep no instance registry
> (FORMA-021 C3) and give no warning. The development build (`dist/dev/`,
> the `development` export condition) counts its copies and warns *"Duplicate @getforma/core instance
> detected"*, and `@getforma/build` reports two physical copies of core in one
> build as `BUILD-816`.

## Every CDN artifact

| Build | Filename |
|---|---|
| HTML runtime, standard (recommended) | `formajs-runtime.global.js` |
| HTML runtime, hardened — same runtime, tree-shaken, no code splitting | `formajs-runtime-hardened.global.js` |
| HTML runtime, standard (short alias) | `forma-runtime.js` |
| HTML runtime, hardened (short alias) | `forma-runtime-csp.js` |
| Browser ESM — `h()` / signals / islands, no bundler | `forma.esm.js` |
| [Classic browser core](#open-an-html-file-offline) — `window.Forma` (unreleased) | `forma.global.js` |

Published files are available from `unpkg.com/@getforma/core@VERSION/dist/`
and `cdn.jsdelivr.net/npm/@getforma/core@VERSION/dist/`. Check that the
version you pin includes the file you need. These production builds are
loaded by URL. They have no `exports` subpath or development twin. Use
the npm [development build](#development-build) for development warnings.

One more file sits beside them and is not a CDN script:
`formajs-frame.global.js`, the preview frame's runtime (FORMA-128). A server
writes it inline into the opaque-origin preview document, where it renders
the module its host sends in tier `'unreviewed'`; it never mounts the page on
load. An application's build that copies it as `forma-runtime.js` (FORMA-175)
copies this file, not the normal HTML-runtime CDN alias above that shares
that name. The frame runtime owns the message-port protocol and mounts its
root in the unreviewed tier. See [HTML-RUNTIME.md](HTML-RUNTIME.md#mounting-markup-you-did-not-write-tiers-and-grants).

Verified by `src/__tests__/docs-truth.test.ts` > "the All builds table lists exactly the CDN artifacts the build emits"
Verified by `src/__tests__/build-config.test.ts` > "builds a self-contained browser ESM bundle for the CDN recipe"

---

## Subpath exports

The main entry point (`@getforma/core`) has **zero network code** — no fetch,
no WebSocket, no `process.env`. Network-capable modules are separate imports,
so a bundler never pulls them into an app that does not ask for them.

| Import | Description |
|---|---|
| `@getforma/core` | Signals, `h()`, mount, lists, stores, components, islands, events, DOM utils |
| `@getforma/core/compiled` | Compiler-generated list templates; optional internal entry sharing the main entry's ownership graph |
| `@getforma/core/navigation` | Native owner preparation and activation for the coordinated router; shares the main entry's island registry |
| `@getforma/core/http` | `createFetch`, `fetchJSON`, `createSSE`, `createWebSocket` |
| `@getforma/core/storage` | `createLocalStorage`, `createSessionStorage`, `createIndexedDB` |
| `@getforma/core/runtime` | HTML runtime — `mountMarkup()`, handle `update()`/`unmount()`, `trustedHtml()`, `getDiagnostics()`; explicit tier and grants |
| `@getforma/core/runtime-hardened` | The same runtime, bundled without code splitting (alias: `@getforma/core/runtime-csp`) |
| `@getforma/core/tc39` | TC39-shaped `State` and `Computed` classes |

The compiled entry is for output from a coordinated `@getforma/compiler`
version. Its construction and event rules are described in the compiler's
[client-template contract](../../compiler/README.md#client-jsx-templates).
Applications without compiled rows do not import this helper. Its markup
callback must return `trustedHtml()`; direct authored uses are covered by the
raw-entry lint. It is not a separate self-contained CDN build.

The navigation entry is an internal integration surface for the coordinated
`@getforma/router` package. It exports `prepareNativeOwner`,
`prepareInitialNativeOwners`, `validateNativeOwnerTree`, the admitted server
parser sink `navigationHTML`, and core's shared `isDangerousUrl` predicate.
The router uses that existing URL policy for anchors created in a caller-supplied
document, then applies its separate navigation-eligibility checks. Application
code normally uses the router. The
entry has ESM, CJS, declaration and development artifacts; it has no standalone
CDN artifact. See [ISLANDS.md](ISLANDS.md#native-navigation-owners) for its owner
lifecycle and initial document state contract.

```ts
// Core — zero network code
import { createSignal, h, mount, createStore } from "@getforma/core";

// HTTP — only when needed
import { createFetch, createSSE } from "@getforma/core/http";

// Storage — only when needed
import { createLocalStorage } from "@getforma/core/storage";
```

`@getforma/core/tc39` exports the two classes **directly**. There is no
`Signal` namespace object, so import them by name:

```ts
import { State, Computed } from "@getforma/core/tc39";

const count = new State(0);
const doubled = new Computed(() => count.get() * 2);
count.set(5);
doubled.get(); // 10
```

Verified by `src/__tests__/docs-truth.test.ts` > "the tc39 subpath exports State and Computed, not a Signal namespace"

---

## Development build

Every subpath above has a development twin. Each `import` and `require`
branch reads:

```json
"import": {
  "types": "./dist/index.d.ts",
  "development": "./dist/dev/index.js",
  "default": "./dist/index.js"
}
```

The file under `dist/dev/` is built from the same sources with the same
options as its production twin, except that `__DEV__` is `true`, so it keeps
the warnings a production build drops: props the renderer drops, raw-content
ambiguity and the `FORMA_W_DEPRECATED_` codes
([STABILITY.md](STABILITY.md#development-builds)). The type declarations are
shared, so TypeScript sees one package either way. Strict hydration refusals
and typed raw-sink violations remain enforced and reported in both builds.

Whether a resolver asks for the condition is its own convention, and two ask
by default where you might not expect it: **Vitest** and **Bun's bundler**.

| Resolver | Selects the development build |
|---|---|
| Vite, dev server (`vite`) | Yes, by itself |
| Vite, `vite build` | Only with `NODE_ENV=development`. Vite chooses by `NODE_ENV`, not by mode: `vite build --mode development` selects production |
| Vite, server-side rendering (`ssrLoadModule`; core externalized, the default) | Only with `ssr.resolve.externalConditions: ['development']` **and** Node run with `--conditions=development`. The first covers your code's imports of core, the second an external dependency's; with one alone they load different builds |
| Vitest | **Yes, by itself**, for your tests' imports and for external dependencies. See [Vitest](#vitest) |
| webpack 5 | With `mode: 'development'`; not with `'production'` or `'none'` |
| Rollup (`@rollup/plugin-node-resolve`) | Only with `exportConditions: ['development']` |
| esbuild | Only with `conditions: ['development', 'module']`. Listing any condition drops esbuild's automatic `module`, so list it too |
| Bun's bundler (`bun build`, `Bun.build`) | **Yes, by itself, also when minifying**, unless `bun build --production` or `NODE_ENV=production` (`Bun.build`: `NODE_ENV=production`, or `define: { 'process.env.NODE_ENV': '"production"' }`). Without one of these a production bundle ships `dist/dev/` |
| Bun's runtime (`bun run`) | Only with `--conditions=development` |
| Deno (`deno run`, `deno bundle`) | Only with `--conditions=development` |
| `@getforma/build` | In watch mode |
| Node (scripts, server rendering) | Only with `node --conditions=development` (or the same in `NODE_OPTIONS`) |

Checked with Vite 8.3.4, Vitest 4.1.10 and 5.0.4, webpack 5.111, Rollup 4.64
with node-resolve 16, esbuild 0.28, Bun 1.4.3, Deno 2.9 and Node 22; another
version may choose differently. A resolver that does not ask for the
condition resolves exactly the files it resolved before the development build
existed, and those files are byte for byte what they were.

### Vitest

Vitest asks for `development` unless `NODE_ENV` is `production`, and passes it
to Node for the dependencies it does not bundle. A test suite therefore loads
core's development build, and core's warnings (`[forma] …`) appear in its
output; a suite that fails on console output fails on them. To keep a suite on
the production build, run it with `NODE_ENV=production`, or remove the
condition in its config:

```js
// vitest.config.js: resolve without the `development` condition, for every package
const withoutDevelopmentCondition = {
  name: 'without-development-condition',
  configEnvironment(name, config) {
    if (config.resolve?.conditions) {
      config.resolve.conditions = config.resolve.conditions.filter(
        (c) => c !== 'development|production' && c !== 'development',
      );
    }
  },
};

export default { plugins: [withoutDevelopmentCondition] };
```

Setting `resolve.conditions` or `ssr.resolve.conditions` is not enough: Vitest
appends its own list, which carries the condition, to yours. (Checked with
Vitest 4.1.10 and 5.0.4, in the `node` and `happy-dom` environments.)

**One build per process.** Core keeps its reactive state in module scope, so
two copies in one process are two unrelated states. A resolver applies one set
of conditions to every specifier, and a development file imports only
development files, so one resolver always loads one build. Two resolvers in
one process can disagree, as in Vite's server-side rendering above with only
one of its two settings. Give both the same conditions. That removes mixed
builds, not every second copy: a bundler that inlines core while Node loads it
for an external dependency (Vite's `ssr.noExternal`, Vitest's
`server.deps.inline`) has loaded two copies since before this build existed,
and still does. The development build counts its copies and logs *"Duplicate
@getforma/core instance detected"* for the second; the production build keeps
no registry and says nothing (FORMA-021 C3), so a production copy beside a
development one goes unannounced, and two production copies in one bundle are
`@getforma/build`'s `BUILD-816` diagnostic, found on the bundler's metafile.

The development build is slower where `__DEV__` checks something on every
call, such as `createList`'s duplicate-key check
([PERFORMANCE.md](PERFORMANCE.md)). It adds the JavaScript of every subpath a
second time to the package, without source maps: the files keep their
identifiers and one statement a line, so they read as they are.

Verified by `src/__tests__/development-build.test.ts` > "every subpath resolves to production files without the condition and to their development twins with it"
Verified by `src/__tests__/development-build.test.ts` > "a process resolving with the development condition loads one copy of core, and it is the development build"
Verified by `src/__tests__/development-build.test.ts` > "a process that loads the development build twice is told so by the duplicate-instance warning; the production build keeps no registry"

---

## Which one should I use?

| Situation | Load |
|---|---|
| A local page with `h()` and signals, opened from disk | `forma.global.js` |
| An HTML page with `data-*` directives | `formajs-runtime.global.js` |
| The same, preferring a slightly smaller, tree-shaken bundle | `formajs-runtime-hardened.global.js` |
| A served page with a `<script type="module">` and no bundler | `forma.esm.js` |
| An app with a bundler | `npm install @getforma/core`, import from the package |
| Server-rendered pages hydrating islands | the npm package, plus [ISLANDS.md](ISLANDS.md) |
