/**
 * @getforma/build — Type definitions
 *
 * Configuration and result types for the Forma build pipeline.
 */

import type { RouteSize, SizeReport } from './route-size.js';
import type { SizeBudgets } from './size-budgets.js';

// ---------------------------------------------------------------------------
// Configuration Types
// ---------------------------------------------------------------------------

export interface BuildEntry {
  /** Entry point file path */
  entry: string;
  /** Output file path (relative to outputDir) */
  outfile: string;
  /** Disable SSR for this entry in an otherwise SSR-enabled application. */
  ssr?: boolean;
  /**
   * With `codeSplitting`, keep this entry out of the graph the others share:
   * it is bundled on its own, with its own copy of everything it uses, so
   * adding it changes no file another route loads. Its own `import()` calls
   * stay separate chunks. Without `codeSplitting` every entry is already
   * bundled so. An owner of a navigation group cannot be isolated
   * (`BUILD-827`): a group is one script.
   */
  isolated?: boolean;
}

export interface CssEntry {
  /** A CSS file, or several to join in their order. With `tailwind`, one file. A relative `url()` in them brings its picture or font. */
  input: string | string[];
  /**
   * Output file path (relative to outputDir). Not `<entry>.page.css`, which is the name of the sheet that an entry
   * brings with what it imports: the build refuses that before it writes anything.
   */
  outfile: string;
  /**
   * If true, run @tailwindcss/cli on the input. Tailwind reads one file, so more than one input is refused before
   * anything is written: name one, and `@import` the others in it.
   */
  tailwind?: boolean;
}

export interface RouteMapping {
  /** Configured entry base names. The first selects the native owner before
   * static SSR removes its browser output; additional entries must be Browser
   * (`ssr: false`). They are the scripts of the page, with or without an island. */
  js: string[];
  /**
   * Base names (without extension) of the `cssEntries` files for this route. A sheet that one of the route's entries
   * imports (`import './widget.css'`, in the page or in anything it imports) needs no name here: the manifest links
   * it first, in the order of `js`, and these after it.
   */
  css: string[];
  /** Font file names for this route (optional, defaults to those that `fontDir` copies) */
  fonts?: string[];
  /**
   * Declare the route a canvas (N2, FORMA-190): a page that hosts many modules
   * and is JavaScript-heavy by design. The size report holds all of its
   * JavaScript to 365 KiB gzip -9 instead of the 75 KiB of other pages; Forma's
   * own code stays under N2's 28,420 B either way (31,000 B beside an agent UI
   * package, which has its own 68,500 B, canvas or not). It raises nothing for a
   * route without JavaScript. A heavy page that is not a canvas can use an
   * explicit measured sizeBudgets policy after bounded optimization.
   */
  canvas?: boolean;
}

/** Generated immutable initialization input; import createRouter/createNativeAdapter
 * in the group's default-exported client callback. */
export interface NavigationBootstrap {
  readonly registrations: Readonly<Record<string, (element: HTMLElement, props: Record<string, unknown> | null) => unknown>>;
  readonly app: string;
  readonly build: string;
  readonly group: string;
  readonly owners: readonly string[];
}
export interface NavigationGroup {
  readonly id: string;
  /** Native entry outfile bases, each independently bound as a PageHandle. */
  readonly owners: readonly string[];
  /** Module default-exporting a callback accepting NavigationBootstrap. */
  readonly client: string;
}

export interface BuildConfig {
  /** Opt in to one closed executable bundle per native navigation group.
   * Production SSR only; ordinary routes retain their existing no-JS behavior. */
  navigationGroups?: readonly NavigationGroup[];
  /** JavaScript entry points to build */
  entryPoints: BuildEntry[];
  /** Route-to-asset mapping for manifest generation */
  routes: Record<string, RouteMapping>;
  /** CSS entries to generate (tailwind and/or concatenation): the application's own sheets, which routes name in `css`. */
  cssEntries?: CssEntry[];
  /**
   * Output directory for all built assets. The build replaces it whole, so it
   * must not itself be a symbolic link or junction (`BUILD-824`: the build
   * fails before writing anything, naming the link and its target); a
   * symlinked directory above it is followed.
   */
  outputDir: string;
  /** 3.x migration bridge for 'formajs'; warns once per build() with importing files. Prefer '@getforma/core'. */
  formaAlias?: string;
  /** Bundle one shared ESM graph, preserving import() as separately loaded chunks.
   * An entry marked `isolated` stays out of it. */
  codeSplitting?: boolean;
  /** Opt in to compiler-owned templates for eligible inline createList rows.
   * Intended for frequently created lists: adds a helper and changes compiled
   * click/construction semantics. Off by default; all route budgets still apply.
   * Requires a coordinated @getforma/compiler and @getforma/core release set. */
  clientTemplates?: boolean;
  /** Production worker policy; defaults to on-demand. Only requested, manifest-listed
   * immutable code/style/WASM assets with verified bytes enter its cache. */
  serviceWorker?: 'on-demand';
  /** Application/worker ID: 1–63 lowercase letters, digits or hyphens, starting
   * with a letter or digit. If omitted, a valid nearest Cargo package name is
   * used. Otherwise supply it explicitly; it is always written to manifest2. */
  app?: string;
  /**
   * Copy `@getforma/core`'s preview-frame runtime into the output, for
   * forma-server's preview frame (`PageResponse::frame`, FORMA-125; FORMA-175).
   * Off by default, where the output is what it was.
   *
   * On, the build copies `dist/formajs-frame.global.js` (core 2.1.0 and later;
   * never core's `dist/forma-runtime.js`, the CDN alias of the auto-mounting
   * runtime) from the core the bundles import, byte for byte, as
   * `forma-runtime.<hash>.js`, and names it in the manifest under
   * `aliases["forma-runtime.js"]`, where `PreviewFrame::load` reads it at start
   * and allows it by its SHA-256 hash. Which core: before anything is
   * written, each entry is bundled in memory with the bundles' own esbuild
   * options (so `formaAlias`, resolved from the working directory, and
   * tsconfig `paths` lead where they lead the bundles), and every file it
   * loads is mapped to its package; when the bundles import none, the core
   * installed where the build runs. Watch mode writes it unhashed as
   * `forma-runtime.js`, named the same way in the dev manifest. It is
   * inlined, never fetched: no compressed copies, and no place in the
   * worker's lists. A core without it fails the build with BUILD-805, a
   * runtime forma-server would refuse to inline (empty, not UTF-8,
   * `</script`, `<!--`, a carriage return or a NUL) with BUILD-806, and
   * bundles that import cores whose runtimes differ with BUILD-807, before
   * anything is written.
   */
  previewFrame?: boolean;
  /**
   * The application's A2UI catalogs: the path of each `catalog.ts`, whose default
   * export is a `defineCatalog(...)` or `fromDocument(...)` of `@getforma/a2ui/define`.
   * Before it bundles, and again on each save in watch mode, the build writes the
   * catalog's `generated/` folder beside the file, with the application's own
   * `@getforma/a2ui` (experimental, and not on npm yet; `BUILD-809` when none is
   * installed). The page it writes cannot be bundled until that package has
   * `createCatalog`. Each
   * document goes into the output at the path of its id:
   * `https://example.com/catalogs/reports/v1/catalog.json` is
   * `catalogs/reports/v1/catalog.json`, listed in the manifest's `assets`. So does
   * each released document kept in `published/`. A catalog that is refused fails a
   * production build before anything is bundled, and is printed in watch mode.
   *
   * With `ssr`, each view is compiled to a module of its own too, listed in the
   * manifest's `catalogs` with those of the Basic Catalog, which `@getforma/a2ui`
   * brings compiled. A view that cannot be drawn on a server fails the build with
   * the compiler's diagnostic, unless its component is marked `browserOnly`.
   *
   * An application with no catalog of its own, whose page draws with
   * `@getforma/a2ui/basic`, names that here in place of a file:
   * `catalogs: ['@getforma/a2ui/basic']`. With `ssr` the manifest then lists the
   * Basic Catalog's views for its server. No file is written and no document is
   * served. Beside a `catalog.ts` the name changes nothing, and without `ssr` it
   * does nothing, which the build says.
   *
   * A catalog that another package brings is named in the same way, with its
   * scope: `catalogs: ['@getforma/a2ui-data']`. The package has `./views.json`,
   * which names the catalog's id, its notes for a server, its compiled views and
   * its document. The document goes into the output at the path of its id, and
   * with `ssr` the manifest lists the views. `BUILD-809` when the package is not
   * installed or has no `./views.json`.
   */
  catalogs?: readonly string[];
  /** Directory containing .woff2 font files to copy */
  fontDir?: string;
  /** Enable SSR IR emission */
  ssr?: boolean;
  /** SSR entry points for IR emission (page name -> entry path) */
  ssrEntryPoints?: Record<string, string>;
  /** Enable watch mode */
  watch?: boolean;
  /** Legacy all-assets Brotli warning (includes CSS/fonts, excludes worker); independent of sizeBudgets. Default 200_000. */
  budgetThreshold?: number;
  /** Versioned application gzip policy. Does not change framework qualification or no-JS/security contracts. */
  sizeBudgets?: SizeBudgets;
  /** External machine-readable size report, including rejected builds. Defaults to `${outputDir}.size-report.json`; must be outside outputDir. No report in watch mode. */
  sizeReportJson?: string;
  /** Files that should keep unhashed copies (e.g. for server-inlined assets).
   * A zero-JS SSR owner cannot request executable server inlining. */
  serverInlined?: string[];
  /** Legacy compatibility option. SSR publication always requires the 3.0
   * server-renderable subset. False and FORMA_STRICT=0 cannot downgrade errors.
   * Every page is checked; watch retains its previous good product on failure. */
  strict?: boolean;
  /**
   * Also write every SSR diagnostic as JSON to this path (relative to the
   * working directory), whether or not the build fails: the machine-readable
   * report an agent can act on (N12). It must be outside `outputDir`, which
   * the build replaces whole and serves. When unset, the environment variable
   * `FORMA_DIAGNOSTICS_JSON=<path>` asks for the same report (an empty value is
   * unset); a value set here wins. In watch mode the report is rewritten after
   * every rebuild, failed or not, by renaming a complete file over it.
   */
  diagnosticsJson?: string;
  /**
   * The previous release's `dist/`, which the application's pipeline keeps as a
   * release artifact (FORMA-186, DR-29, L-25). The build copies that release's
   * own hashed assets into the new `dist/`, listed in the manifest `retained`
   * and `immutable`, so a tab opened before a deploy still loads its chunks
   * from the one `dist/` the application embeds. One generation: what the
   * previous release itself retained is not copied again. A directory other
   * than `outputDir`, which the build replaces whole. Leave it out for a first
   * deploy, or when no release is live. The previous dist is trusted like the source: the check below catches a damaged or
   * altered file, not someone who can also rewrite its manifest. Every copied file is checked against
   * the SHA-384 the previous manifest recorded (`BUILD-821`); a path that is
   * not a usable previous release fails the build (`BUILD-820`). Ignored in
   * watch mode.
   */
  previousDist?: string;
  /**
   * Mark this release as one that fixes a vulnerability (L-16, SR45): nothing is
   * retained from `previousDist`, so no earlier build's asset is served and a
   * revoked build's tabs meet 404s for their lazy chunks. The application's
   * deploy pipeline must mark every such release, a Forma security upgrade
   * included. `FORMA_SECURITY_RELEASE=1` (or `true`, any case) in the environment marks it too; any
   * value other than 1, true, 0, false or empty fails the build (`BUILD-822`); and a
   * `false` here does not unmark it.
   */
  security?: boolean;
}

// ---------------------------------------------------------------------------
// Result Types
// ---------------------------------------------------------------------------

export interface RouteManifest {
  /** Compiler-checked owner capability; absent for ordinary routes. */
  navigation?: { group: string; owner: string; outlet: string | null };
  mode: 'ssr' | 'browser';
  js: string[];
  /** Static ESM dependencies only; dynamic import() chunks are intentionally excluded. */
  modulepreload?: string[];
  /** In the order to link them: the sheets of what the route's entries import, then those of `cssEntries`. */
  css: string[];
  fonts: string[];
  total_size_br: number;
  budget_warn_threshold: number;
  ir?: string;
}

export interface AssetMetadata {
  /** The build guarantees this exact filename is immutable, independent of its spelling. */
  immutable: boolean;
  /** Full SHA-384 of the final uncompressed file, used by SRI and the worker. */
  integrity: string;
  /** A file of the previous release kept for tabs still open on it (FORMA-186, L-25). */
  retained?: boolean;
}

/** What a server draws the components of one A2UI catalog with (`catalogs`, FORMA-570). */
export interface CatalogManifest {
  /** The compiled module of each view, by the component's name: a file of `assets`, which has its digest. */
  views: Record<string, string>;
  /**
   * The catalog's `server.json`, by the component's name: list keys, first values and derived values. A component with
   * `browserOnly` has no module, and the server leaves it to the page.
   */
  server: Record<string, Record<string, unknown>>;
}

export interface AssetManifest {
  version: 2;
  writer: string;
  app: string;
  /**
   * The deployment identity (FORMA-186, DR-29): 16 lowercase hexadecimal
   * characters computed from the build's own outputs and the writers'
   * versions before anything is named, compiled into every JavaScript bundle
   * (`__FORMA_BUILD__`, which core compares with the page's
   * `data-forma-build`), and the same for identical inputs however often they
   * are built, from any directory when built from the project root (esbuild
   * hashes input paths relative to its working directory). `dev` in watch mode.
   */
  build: string;
  aliases: Record<string, string>;
  assets: Record<string, AssetMetadata>;
  routes: Record<string, RouteManifest>;
  /**
   * By the catalog's id. Only with `ssr` and `catalogs`. A server that does not know this member ignores it, as it does
   * any other.
   */
  catalogs?: Record<string, CatalogManifest>;
}

/** One link of a composition chain, from the page down (BUILD-403). */
export interface BuildDiagnosticChainLink {
  component: string;
  file: string;
  line: number;
  column: number;
}

/**
 * One coded SSR diagnostic (FORMA-119). The catalogue, one entry per code
 * with its fix, is `packages/compiler/docs/subset.md`.
 */
export interface BuildDiagnostic {
  /** The stable code, e.g. `BUILD-101`. */
  code: string;
  /** Unsupported SSR constructs are always `error`; `note` never fails a build. */
  severity: 'error' | 'warning' | 'note';
  /** The page (entry outfile without `.js`) whose module reported it. */
  page: string;
  /** The file to edit; empty for a build-level diagnostic. */
  file: string;
  /** 1-based line and column in `file`, as authored; 0 when unknown. */
  line: number;
  column: number;
  /** The specific report: the construct, what happens, and its fix. */
  message: string;
  /** The catalogue's why and fix for the code. */
  why: string;
  fix: string;
  /** BUILD-403: the composition chain from the page down. */
  chain?: BuildDiagnosticChainLink[];
  /**
   * The code's documentation: `https://getforma.dev/docs/<major.minor>/diagnostics/#<code lowercased>`,
   * under `@getforma/build`'s own version (FORMA-383, F3). Set on every
   * diagnostic the build reports; optional so a hand-made one still type-checks.
   */
  docs?: string;
}

export interface BuildResult {
  manifest: AssetManifest;
  buildHash: string;
  warnings: string[];
  /** Every coded SSR diagnostic the build reported, page by page. */
  diagnostics: BuildDiagnostic[];
  /**
   * The size report's routes (FORMA-021, FORMA-190): per route, its class, what
   * it loads cold in raw, gzip -9 and Brotli bytes, Forma's code
   * (`@getforma/core`, `@getforma/router` and `alien-signals` as bundled) beside the application's,
   * the service worker it registers, and its ceilings. A production build fails
   * with `BUILD-819` before publishing assets when an effective error threshold is exceeded.
   * Without application policy, these are:
   * Forma's code over N2's `FORMA_CODE_CEILING_GZIP` (28,420 B under the 3.1
   * performance decision; authenticated navigation groups use 40,708 B), all of its JavaScript over its class's (64 KiB for a group, none for a
   * route without an interactive region, 75 KiB, 365 KiB for a canvas). A route that bundles `@getforma/ag-ui` or
   * `@getforma/a2ui` reports that code as `agentUi`, against 68,500 B of its own, and has 31,000 B for Forma's code;
   * its JavaScript ceiling grows by the bytes measured, up to that. Empty in watch mode,
   * whose unminified bytes are not what a route ships. The same objects as
   * `sizeReport.routes`.
   */
  sizes: RouteSize[];
  /**
   * The one report (FORMA-190): `sizes` with the service worker, the preview
   * frame's runtime when `previewFrame` is on (the frame document row), and the
   * build's times by phase. A production build prints it and writes it, without
   * the times (so the output stays the same bytes for the same sources), as
   * `size-report.json` beside `manifest.json`. No routes in watch mode.
   */
  sizeReport: SizeReport;
}
