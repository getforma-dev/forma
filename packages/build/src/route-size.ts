/**
 * The size report per route: Forma's code and the route's own, the route's
 * class and its ceilings, the service worker, the preview frame's document,
 * and the build's times; and the gate on it (FORMA-021, FORMA-190; decision
 * brief L-64, DR-34, DR-35). One report: the build prints it, returns it as
 * `BuildResult.sizeReport`, and writes it beside the manifest as
 * `size-report.json`.
 *
 * N2 as restated by L-55 and raised by L-58, L-59, L-64 and the 3.1 decision: Forma's own browser code, `@getforma/core`, optional `@getforma/router`, and the
 * signal library `alien-signals` as the route's bundles carry them, is at most
 * 28,420 B gzip at level 9 (1 KB = 1,000 B) on a route that has any, Brotli
 * reported beside it; the application's own code is outside that ceiling. The
 * 10 KB of v2's appendix C is unreachable under the accepted strict adoption
 * (FORMA-104) and the declared island state block (FORMA-103), so the ceiling
 * is the measured Forma code rounded up to the next 500 B (DR-35's fallback):
 * 25,500 B under L-55, 27,500 B under the founder's L-58, which a client
 * `createList` in an island needs (26,366 B, FORMA-188's `negative/list-island`).
 * L-59 (2026-10-15) raises only N2 to 28,000 B after the combined indexed-row
 * and deployment-identity route measured 27,724 B; its runtime and fixture stay intact.
 * L-64 (2026-10-16) permits 28,100 B for cooperative activation, conditional
 * on the full 20-run campaign meeting the original 50 ms N3 task ceiling.
 * The prior indexed result was 28,071 B; this is a policy change, not a
 * performance pass, and supersedes the historical rounding rule above.
 * The 3.1 performance decision adds 320 B (28,420 B) for the simpler effect
 * lifecycle: the selected indexed route measures 28,304 B. Other route limits
 * stay unchanged; see docs/release/3.1-PERFORMANCE-TRADEOFFS.md for the explicit
 * delivery tradeoff and separately qualified startup acceptance policy.
 *
 * The route classes (DR-35; the manifest decides them, see `generateManifest`)
 * and what each may ship, in gzip -9 bytes (1 KiB = 1,024 B):
 *
 * - `no-interactive-region`: a page with nothing to activate. It ships 0 bytes
 *   of JavaScript, a service worker counted: its manifest lists no script, and
 *   forma-server writes the worker's registration only on a page that publishes
 *   a JavaScript entry.
 * - `islands`: a server-rendered page that activates its islands. Forma's code
 *   at most 28,420 B; all of its JavaScript at most 75 KiB, the "other
 *   server-rendered pages" ceiling of N2, or 365 KiB if the route is declared a
 *   canvas (`canvas: true` on the route).
 * - `page-script`: a server-rendered page without an island, with scripts of its
 *   own that the application names after the page's entry (FORMA-617): the same
 *   ceilings as islands, and all of their bytes count.
 * - `whole-page-mount`: a route whose page the browser mounts whole (a declared
 *   `ssr: false` entry, or any route of an application built without `ssr`),
 *   one island spanning the page: the same ceilings as islands.
 *
 * What a route loads cold is what the manifest lists for it: its `js` files
 * and their static `modulepreload` dependencies (dynamic `import()` chunks are
 * loaded later, if at all, and are not counted, as the manifest excludes
 * them), and the service worker a route with JavaScript registers. A route with
 * no JavaScript (a static SSR route) is 0 bytes.
 *
 * The agent UI packages, `@getforma/ag-ui` and `@getforma/a2ui`, are Forma's code
 * too, held to an allowance of their own (FORMA-459): 68,500 B on a route that
 * bundles either, reported as `agentUi` beside `forma`. Such a route has 31,000 B
 * for core and the router (FORMA-599): its island and the renderer of the agent's
 * surfaces each use parts of core that the other does not. Its JavaScript ceiling
 * grows by the agent UI bytes it measures, up to that allowance, and by nothing for
 * core, so the route as a whole has no more room than on any other page. The fields are present only on a route that bundles
 * one of the two, so every other route is measured and reported as if they did not
 * exist.
 *
 * How the bytes are attributed. A route's file is one minified bundle, so its
 * gzip size is a property of the whole file; the bundler's metafile says how
 * many of its raw bytes each input module contributed (`bytesInOutput`, the
 * minified bytes). Forma's share of the file's raw bytes is applied to the
 * file's gzip and Brotli sizes: `formaGzip = round(gzip × formaRaw / raw)`.
 * That is an estimate, stated as such; a marginal measurement (gzip with and
 * without Forma's bytes) is not additive either, and the two agree to within
 * one percent on the minimal template's Counter route (FORMA-021's analysis).
 *
 * One thing besides those packages' bytes is Forma's: the identity banner
 * (FORMA-186, DR-29) that Forma's build writes at the top of every JavaScript
 * file, the lead's ruling. No input owns it, so it is counted from the file's
 * own first bytes. It is a 16-hex id, which does not compress, so it costs about
 * 30 B gzip for each JavaScript file a route loads cold (measured on the SSR
 * lane's Counter: 29 B for one file, 74 B for the same page split in two).
 *
 * The file holds no clock reading: the application embeds the output directory
 * in its binary, and two builds of the same sources write the same bytes. The
 * build's times are in the printed report and in `BuildResult.sizeReport.times`.
 *
 * Verified by: packages/build/tests/route-size.test.ts > "reports each route's Forma code beside its own, in gzip -9 and Brotli, from the bundler's metafile"
 * Verified by: packages/build/tests/route-size.test.ts > "counts the identity banner at the top of a file as Forma's code, and a comment anywhere else as nobody's"
 * Verified by: packages/build/tests/route-size.test.ts > "fails the build with BUILD-819 when a route's Forma code is over the ceiling, leaving no output"
 */
import type { Metafile } from 'esbuild';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { IDENTITY_BANNER_HEAD } from './identity.js';
import { KEPT_SHEET_FILES } from './service-worker.js';
import type { SheetFiles } from './sheet-files.js';
import type { RouteManifest } from './types.js';
import type { SizeBudgetEvaluation } from './size-budgets.js';

/** N2's ceiling: Forma code per route, gzip -9 (28,420 B under the 3.1 decision). */
export const FORMA_CODE_CEILING_GZIP = 28_420;

/** N2's "other server-rendered pages": all of a route's JavaScript, bytes gzip -9 (75 KiB). */
export const PAGE_JAVASCRIPT_CEILING_GZIP = 75 * 1024;

/** FORMA-301 design N3/N4: an authenticated eager navigation group has a
 * distinct fixed budget. Incremental consumer qualification remains separate. */
export const NAVIGATION_INCREMENT_CEILING_GZIP = 12 * 1024;
export const NAVIGATION_JAVASCRIPT_CEILING_GZIP = 64 * 1024;
export const NAVIGATION_FORMA_CEILING_GZIP = FORMA_CODE_CEILING_GZIP + NAVIGATION_INCREMENT_CEILING_GZIP;

/** N2's canvas, the JavaScript-heavy budget: all of a declared canvas route's JavaScript, bytes gzip -9 (365 KiB). */
export const CANVAS_JAVASCRIPT_CEILING_GZIP = 365 * 1024;

/** The agent UI packages' allowance on a route that bundles either, gzip -9; the route's JavaScript ceiling grows by what is used of it. */
export const AGENT_UI_CEILING_GZIP = 68_500;

/** Forma code on such a route, gzip -9, where its class has less: an island and the renderer use different parts of core (FORMA-599). */
export const AGENT_UI_FORMA_CEILING_GZIP = 31_000;

/** The packages counted against `AGENT_UI_CEILING_GZIP` instead of N2's figure. */
export const AGENT_UI_PACKAGES: ReadonlySet<string> = new Set(['@getforma/ag-ui', '@getforma/a2ui']);

/** The packages whose bundled bytes are Forma's code under N2. */
export const FORMA_PACKAGES: ReadonlySet<string> = new Set(['@getforma/core', '@getforma/router', 'alien-signals']);

/** The generated service worker, a file of every production build. */
export const WORKER_FILE = 'sw.js';

/** How a route is classified (DR-35). */
export type RouteClass = 'no-interactive-region' | 'islands' | 'page-script' | 'whole-page-mount' | 'navigation-group';

const CLASS_LABEL: Readonly<Record<RouteClass, string>> = {
  'no-interactive-region': 'no interactive region',
  islands: 'islands',
  'page-script': 'page script',
  'whole-page-mount': 'whole-page mount',
  'navigation-group': 'navigation group',
};

/** What a route is held to, in the order reported. `agentUi` applies only to a route that bundles agent UI code. */
export const SIZE_METRICS = ['forma', 'agentUi', 'javascript'] as const;
const METRIC_LABEL = { forma: 'Forma code', agentUi: 'agent UI code', javascript: 'JavaScript' } as const;

/** What a class may ship, bytes gzip -9: Forma's code, and all of the route's JavaScript. */
export interface RouteCeilings {
  forma: number;
  javascript: number;
  /** Only on a route that bundles an agent UI package. */
  agentUi?: number;
}

/**
 * The ceilings of a class; a canvas declaration raises only the JavaScript of a route that has JavaScript.
 * `agentUiGzip` is the agent UI code a route bundles, absent when it bundles none: the JavaScript ceiling grows
 * by those bytes up to their allowance, never by the unused part of it, and Forma's code has the room that an island
 * and the renderer need together.
 */
export function routeCeilings(routeClass: RouteClass, canvas = false, agentUiGzip?: number): RouteCeilings {
  if (agentUiGzip !== undefined && routeClass !== 'no-interactive-region') {
    const { forma, javascript } = routeCeilings(routeClass, canvas);
    return {
      forma: Math.max(forma, AGENT_UI_FORMA_CEILING_GZIP), javascript: javascript + Math.min(agentUiGzip, AGENT_UI_CEILING_GZIP), agentUi: AGENT_UI_CEILING_GZIP,
    };
  }
  if (routeClass === 'no-interactive-region') return { forma: 0, javascript: 0 };
  if (routeClass === 'navigation-group') return { forma: NAVIGATION_FORMA_CEILING_GZIP, javascript: NAVIGATION_JAVASCRIPT_CEILING_GZIP };
  return { forma: FORMA_CODE_CEILING_GZIP, javascript: canvas ? CANVAS_JAVASCRIPT_CEILING_GZIP : PAGE_JAVASCRIPT_CEILING_GZIP };
}

/** Raw (minified), gzip -9 and Brotli-11 bytes. */
export interface ByteSizes {
  raw: number;
  gzip: number;
  brotli: number;
}

/** One file a route loads cold, with Forma's share of it. */
export interface RouteSizeFile extends ByteSizes {
  file: string;
  forma: ByteSizes;
  /** Optional-router attribution, included in forma; absent on legacy measurements. */
  router?: ByteSizes;
  /** The agent UI packages' share, not included in forma; absent on a file without any. */
  agentUi?: ByteSizes;
}

/** One route's size report. */
export interface RouteSize extends ByteSizes {
  route: string;
  /** What the route is: the ceilings follow from it (`ceilings`). */
  class: RouteClass;
  /** The route is declared a canvas (`canvas: true`): 365 KiB of JavaScript instead of 75 KiB. */
  canvas: boolean;
  /** The files the route loads cold: its `js` and `modulepreload` lists. Empty for a route with no JavaScript. */
  files: RouteSizeFile[];
  /** `@getforma/core`, `@getforma/router`, and `alien-signals` as bundled: N2's figure is `forma.gzip`. */
  forma: ByteSizes;
  /** Core plus signals/banner; together with router equals forma. */
  core: ByteSizes;
  router: ByteSizes;
  /** `@getforma/ag-ui` and `@getforma/a2ui` as bundled, not included in forma; absent on a route without either. */
  agentUi?: ByteSizes;
  /** Everything else in the route's files: the application's own code and its other dependencies. */
  application: ByteSizes;
  /** The service worker the route registers: `sw.js` for a route with JavaScript, zero for one without. */
  worker: ByteSizes;
  /**
   * The pictures and fonts that the route's sheets name (sheet-files.ts), and their bytes as written. In no other
   * figure: a browser loads one when something on the page needs it. What `worker` has of them is the row of each in
   * `sw.js`. Absent where the sheets name none.
   */
  sheetFiles?: { count: number; raw: number };
  /** All the JavaScript the route ships: `files` and `worker`. The class's JavaScript ceiling is measured on `javascript.gzip`. */
  javascript: ByteSizes;
  ceilings: RouteCeilings;
  /** Which ceilings the route is over: Forma's code, the agent UI's, all of its JavaScript. */
  exceeded: Array<(typeof SIZE_METRICS)[number]>;
  /** Default-policy conformance, even when an explicit application policy permits the excess. */
  over: boolean;
  /** Additive versioned policy result. Missing on legacy reports; ceilings/exceeded/over always retain default meaning. */
  budget?: SizeBudgetEvaluation;
}

/** A file the build writes that is not a route's: the service worker, the preview frame's runtime. */
export interface FileSize extends ByteSizes {
  file: string;
}

/** The preview frame's runtime in the output: the served file, and core's before the build minified it. */
export interface FrameSize extends FileSize {
  /** Raw bytes of core's `dist/formajs-frame.global.js`. */
  sourceRaw: number;
}

/** Wall-clock milliseconds, per phase of a production build and in all (N7). */
export interface BuildTimes {
  totalMs: number;
  phases: {
    /** CSS, fonts, the JavaScript bundles and the SSR modules. */
    bundle: number;
    /** Content hashing. */
    hash: number;
    /** Brotli 11 and gzip 9 of every script and style. */
    compress: number;
    /** The manifest. */
    manifest: number;
  };
}

/** The one report of a production build. */
export interface SizeReport {
  version: 1;
  /** The policy: Forma's code per route, then all of a page's JavaScript, then a canvas's (gzip -9 bytes). */
  ceilings: { forma: number; page: number; canvas: number };
  routes: RouteSize[];
  /** The generated `sw.js`. */
  worker?: FileSize;
  /** The preview frame's runtime, inlined into every preview document and never fetched (`previewFrame`); the frame document row. */
  frame?: FrameSize;
  /** In the printed report and the build result; never in the file. */
  times?: BuildTimes;
}

/** The name in the nearest `package.json` above `file`, or undefined outside any package. */
export function packageNameOf(file: string, cache: Map<string, string | undefined>): string | undefined {
  const walked: string[] = [];
  let dir = dirname(file);
  let found: string | undefined;
  for (;;) {
    if (cache.has(dir)) {
      found = cache.get(dir);
      break;
    }
    walked.push(dir);
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name;
        found = typeof name === 'string' ? name : undefined;
      } catch {
        found = undefined;
      }
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const each of walked) cache.set(each, found);
  return found;
}

/**
 * Whether a metafile input is Forma's code: a file inside `@getforma/core`, `@getforma/router` or
 * `alien-signals`, however the bundle reached it (`formaAlias`, a workspace
 * link, a nested `node_modules`). The compatibility guard's virtual inputs are
 * nobody's bytes.
 *
 * Verified by: packages/build/tests/route-size.test.ts > "counts the bytes of @getforma/core and alien-signals as Forma's, wherever they are installed, and nothing else"
 */
export function isFormaInput(input: string, cache: Map<string, string | undefined>): boolean {
  if (input.startsWith('forma-compatibility:')) return false;
  const name = packageNameOf(resolve(input), cache);
  return name !== undefined && FORMA_PACKAGES.has(name);
}

/** Whether a metafile input is one of the agent UI packages', found the same way as `isFormaInput`. */
export function isAgentUiInput(input: string, cache: Map<string, string | undefined>): boolean {
  if (input.startsWith('forma-compatibility:')) return false;
  const name = packageNameOf(resolve(input), cache);
  return name !== undefined && AGENT_UI_PACKAGES.has(name);
}

/** Raw, gzip -9 and Brotli-11 bytes of content held in memory. */
export function measureBytes(content: Buffer): ByteSizes {
  return {
    raw: content.length,
    gzip: gzipSync(content, { level: 9 }).length,
    brotli: brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}

/**
 * The bytes of the identity banner at the top of `path`, or 0: Forma's build writes
 * it into every JavaScript file (identity.ts), so N2 counts it as Forma's code. Only
 * the exact header counts, and only at the very start.
 */
export function identityBannerBytes(path: string): number {
  let fd: number | undefined;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(64);
    const read = readSync(fd, head, 0, head.length, 0);
    const match = IDENTITY_BANNER_HEAD.exec(head.subarray(0, read).toString('latin1'));
    return match ? match[0].length : 0;
  } catch {
    return 0;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * A file's sizes. The compression pass has already written `.gz` (gzip -9)
 * and `.br` (Brotli 11) beside every file it could shrink, with the settings
 * N2 counts, so those are read rather than compressed again (Brotli 11 is the
 * slow part of a build); a file without one is compressed here.
 */
function compressed(path: string): ByteSizes {
  const content = readFileSync(path);
  const sidecar = (extension: string): number | undefined => (existsSync(`${path}${extension}`) ? statSync(`${path}${extension}`).size : undefined);
  return {
    raw: content.length,
    gzip: sidecar('.gz') ?? gzipSync(content, { level: 9 }).length,
    brotli: sidecar('.br') ?? brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}

const ZERO: ByteSizes = { raw: 0, gzip: 0, brotli: 0 };

const sum = (sizes: ByteSizes[]): ByteSizes => ({
  raw: sizes.reduce((total, each) => total + each.raw, 0),
  gzip: sizes.reduce((total, each) => total + each.gzip, 0),
  brotli: sizes.reduce((total, each) => total + each.brotli, 0),
});

/**
 * One route's report from its cold-load files and the service worker: the
 * sums, the class's ceilings and the verdict. The worker counts only for a
 * route that has JavaScript, since forma-server writes its registration only
 * on a page that publishes a JavaScript entry (static pages never bootstrap a
 * worker): N2's "a service worker counted" is nothing for a route without any.
 *
 * Verified by: packages/build/tests/route-size.test.ts > "S7: a route at its ceiling passes, a route one byte over fails naming the route and its bytes"
 * Verified by: packages/build/tests/route-size.test.ts > "counts the service worker in the JavaScript of a route that has JavaScript, and never in one that has none"
 */
export function assembleRoute(
  route: string,
  routeClass: RouteClass,
  canvas: boolean,
  files: RouteSizeFile[],
  worker: ByteSizes = ZERO,
): RouteSize {
  const total = sum(files);
  const forma = sum(files.map((file) => file.forma));
  const router = sum(files.map((file) => file.router ?? ZERO));
  const core = { raw: forma.raw - router.raw, gzip: forma.gzip - router.gzip, brotli: forma.brotli - router.brotli };
  const agentUiFiles = files.flatMap((file) => file.agentUi ?? []);
  const agentUi = agentUiFiles.length > 0 ? sum(agentUiFiles) : undefined;
  const owned = agentUi ? sum([forma, agentUi]) : forma;
  const registered: ByteSizes = files.length > 0 ? { raw: worker.raw, gzip: worker.gzip, brotli: worker.brotli } : ZERO;
  const javascript = sum([total, registered]);
  const ceilings = routeCeilings(routeClass, canvas, agentUi?.gzip);
  const exceeded: RouteSize['exceeded'] = [];
  if (forma.gzip > ceilings.forma) exceeded.push('forma');
  if (agentUi && agentUi.gzip > AGENT_UI_CEILING_GZIP) exceeded.push('agentUi');
  if (javascript.gzip > ceilings.javascript) exceeded.push('javascript');
  return {
    route,
    class: routeClass,
    canvas,
    files,
    ...total,
    forma, core, router,
    ...(agentUi ? { agentUi } : {}),
    application: { raw: total.raw - owned.raw, gzip: total.gzip - owned.gzip, brotli: total.brotli - owned.brotli },
    worker: registered,
    javascript,
    ceilings,
    exceeded,
    over: exceeded.length > 0,
  };
}

/** What `routeSizes` needs besides the files: how each route is classified, which are canvases, the worker. */
export interface RouteSizeContext {
  /** Each route's class, as `generateManifest` decided it. */
  classes: Readonly<Record<string, RouteClass>>;
  /** The routes declared `canvas: true`. */
  canvases?: ReadonlySet<string>;
  /** The generated `sw.js`, which a route with JavaScript registers. */
  worker?: ByteSizes;
  /** The files that sheets name, which the route's `css` is asked for. */
  sheetFiles?: SheetFiles;
}

/**
 * The size report for every route of a production build: `routes` as the
 * manifest names them (hashed files), `metafiles` from every bundling pass,
 * `assets` the hashing pass's map of pre-hash to hashed names, `distDir`
 * where the files are.
 */
export function routeSizes(
  routes: Record<string, Pick<RouteManifest, 'js' | 'modulepreload'> & { css?: string[] }>,
  metafiles: readonly Metafile[],
  assets: Record<string, string>,
  distDir: string,
  context: RouteSizeContext,
): RouteSize[] {
  // Each file the manifest names, by its final name, to the metafile output
  // that wrote it: the bundling pass names the pre-hash file, the hashing
  // pass renames it, and a code-split pass hashes as it writes.
  const outputs = new Map<string, Metafile['outputs'][string]>();
  for (const metafile of metafiles) {
    for (const [path, output] of Object.entries(metafile.outputs)) {
      const name = basename(path);
      outputs.set(assets[name] ?? name, output);
    }
  }
  const packages = new Map<string, string | undefined>();
  const measured = new Map<string, RouteSizeFile>();
  const measure = (file: string): RouteSizeFile => {
    const known = measured.get(file);
    if (known) return known;
    const output = outputs.get(file);
    if (!output) throw new Error(`BUILD-819 route file ${file} was written by no bundling pass, so its Forma code cannot be attributed`);
    const sizes = compressed(join(distDir, file));
    let formaRaw = 0, routerRaw = 0, agentUiRaw = 0;
    for (const [input, contribution] of Object.entries(output.inputs)) {
      if (isAgentUiInput(input, packages)) agentUiRaw += contribution.bytesInOutput;
      else if (isFormaInput(input, packages)) {
        formaRaw += contribution.bytesInOutput;
        if (packageNameOf(resolve(input), packages) === '@getforma/router') routerRaw += contribution.bytesInOutput;
      }
    }
    // The identity banner is Forma's (see the header). The file's own bytes are the
    // denominator: its module wrapper and export lines, which no input owns, count as
    // the application's.
    formaRaw += identityBannerBytes(join(distDir, file));
    const share = sizes.raw > 0 ? formaRaw / sizes.raw : 0;
    const agentUiShare = agentUiRaw / Math.max(1, sizes.raw);
    const result: RouteSizeFile = {
      file,
      ...sizes,
      forma: { raw: formaRaw, gzip: Math.round(sizes.gzip * share), brotli: Math.round(sizes.brotli * share) },
      router: { raw: routerRaw, gzip: Math.round(sizes.gzip * (sizes.raw ? routerRaw / sizes.raw : 0)), brotli: Math.round(sizes.brotli * (sizes.raw ? routerRaw / sizes.raw : 0)) },
      ...(agentUiRaw > 0 ? { agentUi: { raw: agentUiRaw, gzip: Math.round(sizes.gzip * agentUiShare), brotli: Math.round(sizes.brotli * agentUiShare) } } : {}),
    };
    measured.set(file, result);
    return result;
  };

  return Object.entries(routes).map(([route, mapping]) => {
    const routeClass = context.classes[route];
    if (!routeClass) throw new Error(`BUILD-819 route ${route} was given no class, so its ceilings cannot be chosen`);
    const files = [...new Set([...mapping.js, ...(mapping.modulepreload ?? [])])].map(measure);
    const size = assembleRoute(route, routeClass, context.canvases?.has(route) === true, files, context.worker);
    const named = context.sheetFiles?.files.size ? context.sheetFiles.namedIn((mapping.css ?? []).map(file => readFileSync(join(distDir, file), 'utf8')).join('')) : [];
    return named.length === 0 ? size : { ...size, sheetFiles: { count: named.length, raw: named.reduce((total, file) => total + statSync(join(distDir, file)).size, 0) } };
  });
}

/** The worker the build generated, from its source: the same bytes it writes as `sw.js`. */
export function workerSize(source: string): FileSize {
  return { file: WORKER_FILE, ...measureBytes(Buffer.from(source)) };
}

/**
 * The preview frame's runtime as the build wrote it into `distDir`: the file
 * forma-server inlines into every frame document, so its served bytes, with
 * the length of core's file beside them (`sourceRaw`, before the build
 * minified it).
 */
export function frameSize(file: string, distDir: string, sourceRaw: number): FrameSize {
  return { file, ...compressed(join(distDir, file)), sourceRaw };
}

/** The ceilings the report states. */
export const REPORT_CEILINGS: SizeReport['ceilings'] = {
  forma: FORMA_CODE_CEILING_GZIP,
  page: PAGE_JAVASCRIPT_CEILING_GZIP,
  canvas: CANVAS_JAVASCRIPT_CEILING_GZIP,
};

/** The report as `size-report.json` holds it: without the times, so the file is the same bytes for the same sources. */
export function serializeSizeReport(report: SizeReport): string {
  const { times: _times, ...file } = report;
  return `${JSON.stringify(file, null, 2)}\n`;
}

const bytes = (n: number): string => n.toLocaleString('en-US');

const time = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);

const classOf = (size: RouteSize): string => `${CLASS_LABEL[size.class]}${size.canvas && size.class !== 'no-interactive-region' && size.class !== 'navigation-group' ? ', canvas' : ''}`;

const sheetFilesLine = ({ sheetFiles }: RouteSize): string[] => (sheetFiles
  ? [`      pictures and fonts that its sheets name: ${sheetFiles.count}, ${bytes(sheetFiles.raw)} B in all; not counted, a browser loads those that the page shows. ${WORKER_FILE} keeps at most ${KEPT_SHEET_FILES} of an application, each with a row of about 60 B gzip that counts in the JavaScript of every route that has any`] : []);

/** The report as the build prints it: one line per route, then the worker, the frame document and the times. */
export function formatSizeReport(report: SizeReport): string[] {
  const { routes } = report;
  const routeWidth = Math.max(1, ...routes.map((size) => size.route.length));
  const classWidth = Math.max(1, ...routes.map((size) => classOf(size).length));
  const label = (name: string): string => `   ${name.padEnd(14)}   `;
  const lines = [
    '   Size report (gzip -9, Brotli beside it; 1 KB = 1,000 B, 1 KiB = 1,024 B). Estimated Forma code is @getforma/core, @getforma/router and alien-signals as bundled;',
    `   N2's ceilings are policy (DR-35 and the 3.1 performance decision): Forma code ${bytes(report.ceilings.forma)} B, the JavaScript of a page ${bytes(report.ceilings.page)} B, of a canvas ${bytes(report.ceilings.canvas)} B, a route with no interactive region none.`,
  ];
  if (routes.some(size => size.class === 'navigation-group')) lines.push(
    `   FORMA-301 N3/N4: verified navigation groups allow ${bytes(NAVIGATION_FORMA_CEILING_GZIP)} B aggregate Forma and ${bytes(NAVIGATION_JAVASCRIPT_CEILING_GZIP)} B total JavaScript; incremental <= ${bytes(NAVIGATION_INCREMENT_CEILING_GZIP)} B requires paired consumer qualification.`,
  );
  if (routes.some((size) => size.agentUi)) lines.push(
    `   Agent UI code (@getforma/ag-ui and @getforma/a2ui) has its own ${bytes(AGENT_UI_CEILING_GZIP)} B on a route that bundles either, and raises that route's JavaScript ceiling by its measured bytes, up to that figure.`,
  );
  for (const size of routes) {
    const route = size.route.padEnd(routeWidth);
    const kind = classOf(size).padEnd(classWidth);
    if (size.files.length === 0) {
      lines.push(`   ${route}  ${kind}  no JavaScript`, ...sheetFilesLine(size));
      continue;
    }
    const over: string[] = [];
    if (size.exceeded.includes('forma')) over.push(`Forma code by ${bytes(size.forma.gzip - size.ceilings.forma)} B`);
    if (size.agentUi && size.exceeded.includes('agentUi')) over.push(`agent UI by ${bytes(size.agentUi.gzip - AGENT_UI_CEILING_GZIP)} B`);
    if (size.exceeded.includes('javascript')) over.push(`JavaScript by ${bytes(size.javascript.gzip - size.ceilings.javascript)} B`);
    lines.push(
      `   ${route}  ${kind}` +
        `  Forma ${bytes(size.forma.gzip)} of ${bytes(size.ceilings.forma)} B` +
        (size.agentUi ? `  agent UI ${bytes(size.agentUi.gzip)} of ${bytes(AGENT_UI_CEILING_GZIP)} B` : '') +
        `  JavaScript ${bytes(size.javascript.gzip)} of ${bytes(size.ceilings.javascript)} B` +
        (size.class === 'navigation-group' ? `  [core/signals ${bytes(size.core.gzip)}, router ${bytes(size.router.gzip)} B]` : '') +
        `  (Brotli: Forma ${bytes(size.forma.brotli)}, JavaScript ${bytes(size.javascript.brotli)})` +
        `  ${size.files.map((file) => file.file).join(' ')}` +
        (over.length > 0 ? `  OVER: ${over.join(', ')}` : ''),
      ...sheetFilesLine(size),
    );
    if (size.budget) for (const metric of SIZE_METRICS) {
      const rule = size.budget.metrics[metric];
      if (!rule) continue;
      lines.push(`      ${metric}: ${rule.severity}; actual ${bytes(rule.actual)} B${rule.estimated ? ' (estimate)' : ''}; default warn/error ${bytes(rule.default.warning)}/${bytes(rule.default.error)} B; effective warn/error ${bytes(rule.effective.warning)}/${rule.effective.error === null ? 'warning-only' : bytes(rule.effective.error)} B; source ${rule.source}; policy ${size.budget.policy}; default excess ${bytes(rule.defaultExcess)} B`);
    }
  }
  if (report.worker) {
    const { file, raw, gzip, brotli } = report.worker;
    lines.push(`${label('Service worker')}${file}  ${bytes(raw)} B raw, ${bytes(gzip)} B gzip, ${bytes(brotli)} B Brotli; counted in the JavaScript of each route that has JavaScript`);
  }
  if (report.frame) {
    const { file, raw, gzip, brotli } = report.frame;
    lines.push(`${label('Frame document')}${file}  ${bytes(raw)} B raw (core's file: ${bytes(report.frame.sourceRaw)} B), ${bytes(gzip)} B gzip, ${bytes(brotli)} B Brotli; inlined into every preview document, never fetched, and not a route's`);
  }
  if (report.times) {
    const { totalMs, phases } = report.times;
    lines.push(
      `${label('Build time')}${time(totalMs)}: ` +
        `bundle ${time(phases.bundle)}, hash ${time(phases.hash)}, compress ${time(phases.compress)}, manifest ${time(phases.manifest)}`,
    );
  }
  return lines;
}

/** One bundled source file's bytes in what a route loads. */
export interface RoutePart {
  /** The file, after the name of its package: `@getforma/a2ui/dist/basic.js`. */
  name: string;
  metric: (typeof SIZE_METRICS)[number];
  /** Its share of the gzip bytes of the files it is in, estimated as Forma's share is. */
  gzip: number;
}

/**
 * The source files in a route's scripts, and the worker that it registers, the largest first. For a route that is over:
 * what to look at. `listed` is how many pictures and fonts of sheets have a row in the worker (`keptSheetFiles`).
 */
export function routeParts(size: Pick<RouteSize, 'files' | 'worker'>, metafiles: readonly Metafile[], assets: Record<string, string>, listed = 0): RoutePart[] {
  const packages = new Map<string, string | undefined>();
  const parts = new Map<string, RoutePart>();
  for (const [path, output] of metafiles.flatMap((metafile) => Object.entries(metafile.outputs))) {
    const name = basename(path);
    const file = size.files.find((each) => each.file === (assets[name] ?? name));
    if (!file) continue;
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const part = parts.get(input) ?? { name: partName(input, packages), metric: isAgentUiInput(input, packages) ? 'agentUi' : isFormaInput(input, packages) ? 'forma' : 'javascript', gzip: 0 };
      part.gzip += (file.gzip * bytesInOutput) / Math.max(1, file.raw);
      parts.set(input, part);
    }
  }
  const rows = listed > 0 ? ` (with a row for each of ${bytes(listed)} pictures and fonts that style sheets name)` : '';
  const worker: RoutePart[] = size.worker.gzip > 0 ? [{ name: WORKER_FILE + rows, metric: 'javascript', gzip: size.worker.gzip }] : [];
  return [...worker, ...parts.values()].sort((a, b) => b.gzip - a.gzip);
}

/** A dependency's file by its package, wherever it is installed; the application's own by its path. */
function partName(input: string, packages: Map<string, string | undefined>): string {
  const installed = input.lastIndexOf('node_modules/');
  if (installed !== -1) return input.slice(installed + 'node_modules/'.length);
  const name = packageNameOf(resolve(input), packages);
  if (name === undefined || !(FORMA_PACKAGES.has(name) || AGENT_UI_PACKAGES.has(name))) return input;
  let root = dirname(resolve(input));
  while (!existsSync(join(root, 'package.json'))) root = dirname(root);
  return `${name}/${relative(root, resolve(input)).split(sep).join('/')}`;
}

/**
 * What the build says when a page still names an entry of the agent UI packages that is for development. A production
 * build resolves the inspector to one that does nothing, so nobody downloads a panel, and whoever wonders where it is
 * reads why. The testing entries have no such file: a page that names one has all of it.
 *
 * Verified by: packages/build/tests/route-size.test.ts > "says that the inspector of @getforma/a2ui is not in a production build of a page that names it"
 * and > "says that a page has a testing entry in it"
 */
export function developmentNotices(metafiles: readonly Metafile[]): string[] {
  const packages = new Map<string, string | undefined>();
  const inputs = metafiles.flatMap(({ outputs }) => Object.values(outputs)).flatMap((output) => Object.entries(output.inputs));
  const named = new Set(inputs.filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([input]) => partName(input, packages)));
  return [
    ...(named.has('@getforma/a2ui/dist/inspector.js') ? ['The inspector of @getforma/a2ui is not in this build: inspect() does nothing in production. It is there in watch mode.'] : []),
    ...['@getforma/a2ui', '@getforma/ag-ui'].filter((name) => named.has(`${name}/dist/testing.js`))
      .map((name) => `${name}/testing is in this build, and every visitor downloads it. It is for tests: import it only from files that no page imports.`),
  ];
}

/** How many parts a failure names. */
const PARTS_SHOWN = 3;

/**
 * The failure for the routes over a ceiling, naming each with its class, its
 * bytes and, where `partsOf` knows them, the largest parts of what is over, or
 * undefined when every route is within its own.
 */
export function routeSizeFailure(sizes: readonly RouteSize[], partsOf: (size: RouteSize) => readonly RoutePart[] = () => []): Error | undefined {
  const over = sizes.filter((size) => size.budget ? size.budget.severity === 'error' : size.over);
  if (over.length === 0) return undefined;
  const listed = over
    .map((size) => {
      const exceeded = size.budget ? SIZE_METRICS.filter(metric => size.budget!.metrics[metric]?.severity === 'error') : size.exceeded;
      const measures = exceeded.map((each) => {
        const ceiling = size.budget?.metrics[each]?.effective.error ?? size.ceilings[each] ?? 0;
        return `${METRIC_LABEL[each]} ${bytes(size[each]?.gzip ?? 0)} B against ${bytes(ceiling)} B`;
      });
      // The worker is named where it is part of the figure: not Forma's code, but JavaScript the route ships.
      const files = [...size.files.map((file) => file.file), ...(exceeded.includes('javascript') && size.worker.gzip > 0 ? [WORKER_FILE] : [])];
      const parts = partsOf(size).filter((part) => exceeded.includes('javascript') || exceeded.includes(part.metric)).slice(0, PARTS_SHOWN)
        .map((part) => `${part.name} ${bytes(Math.round(part.gzip))} B`);
      return `${size.route} (${classOf(size)}) ${measures.join(' and ')} (${files.length > 0 ? files.join(', ') : 'no files'})`
        + (parts.length > 0 ? `, the largest parts (estimated) ${parts.join(', ')}` : '');
    })
    .join('; ');
  return new Error(
    `BUILD-819 ${over.length === 1 ? 'a route is over its size ceiling' : `${over.length} routes are over their size ceilings`} ` +
      `(gzip -9; DR-35 and the 3.1 performance decision; 1 KB = 1,000 B, 1 KiB = 1,024 B): ${listed}. ` +
      'Inspect the import graph and try a bounded safe optimization first. An explicit application sizeBudgets policy requires measured tradeoffs; it never changes framework qualification, no-JavaScript or security contracts.',
  );
}
