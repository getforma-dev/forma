// The app's own toolchain as `forma check` loads it (plan §4, step 5.2): its
// @getforma/compiler and esbuild (compiler.ts) and its typescript (types.ts),
// each resolved under the app's node_modules with realpath containment.
//
// The shell door runs one command per process, so it resolves each package
// when the command needs it (freshToolchain; runToolchain for a run that
// builds more than once). The MCP door keeps one
// sessionToolchain for the server's life: each package is resolved once, and
// every later call reuses the loaded module (and, through types.ts, the warm
// TypeScript builder program). Only a successful load is kept: a package that
// is missing, broken or outside node_modules is looked up again on the next
// call, in a fresh worker where one loads it (BB-113), so `npm ci` in the
// middle of a session needs no restart.
//
// esbuild (D57, as D65d updates it): one esbuild module, and so one esbuild
// service at a time, serves the calls of a session, and the SDK runs tool
// calls concurrently. esbuild's stop() abandons every build in flight (its
// promise never settles), so a session never stops the service while ANOTHER
// call holds it. Each esbuild() handle is a reference: its stop() only
// releases it. The service is stopped in three cases: the session closed and
// no handle is held (now, or when the last one is released); a call abandoned
// a build and holds the only handle (at once); a call abandoned a build while
// others held the service (when the last of them releases it). After the last
// two the next call's build starts a new service. The shell door's
// freshToolchain hands out the module's own stop(), which ends its one run.
//
// A service that must go (BB-030, BB-031): a build that passed its deadline
// never settles and holds a blocked child, and a service whose child died
// answers every later build with the same error. The call that met it says so
// with its handle's abandon(). The module stays loaded (Node keeps one per
// file), its service is stopped, and esbuild starts a new one by itself on the
// next build(). The stop is at once when the abandoning call is the only
// holder, else at the last release (D65d): no other call's build is abandoned
// by it.
//
// The worker (BB-068, compiler-host.ts): both doors run the entries' bundles
// in a worker thread, so a compiler or an esbuild that blocks its thread
// cannot stop the answer. A toolchain with `worker` says so: the shell door's
// workerToolchain for a run that is the process, and the MCP door's
// sessionToolchain({ worker: true }) for a session over stdio. The service D57
// speaks of then lives in the worker, one per session, counted there by the
// worker's own sessionToolchain; this thread never builds, and loads the
// compiler for its catalogue only at the shell door: a session asks its worker
// for that too, so that a failed load can be tried again (BB-113). A toolchain
// without `worker` (a caller that embeds a command, the tests' in-memory
// transport) builds on the calling thread, with the same engine.
//
// The types worker (BB-153, types-host.ts): where there is a `worker`, the
// app's TypeScript runs in a thread of its own too, kept as long.

import { compilerInstalled, compilerReportsReactiveReads, loadCompiler, loadEsbuild, type CompilerFacts, type LoadedEsbuild } from './compiler.js';
import { compilerWorker, type CompilerWorker } from './compiler-host.js';
import { esbuildFolder, type RunsIn } from './project.js';
import { typesWorker, type TypesWorker } from './types-host.js';
import { loadTypeScript, type LoadedTypeScript } from './types.js';

export interface Toolchain {
  /** The app's compiler, or null with the reason (compiler.ts loadCompiler): a LoadedCompiler unless `worker` loaded it. `at` is for the line of a refusal. */
  compiler(npmDir: string, at?: RunsIn): Promise<{ compiler: CompilerFacts | null; reason?: string }>;
  /** The app's esbuild (compiler.ts loadEsbuild). */
  esbuild(npmDir: string, at?: RunsIn): Promise<LoadedEsbuild>;
  /** The compiler's version when it reports BUILD-304 itself, else null (compiler.ts). */
  reactiveReads(npmDir: string): Promise<string | null>;
  /** The app's typescript, or null when it is not installed (types.ts loadTypeScript). */
  typescript(npmDir: string): LoadedTypeScript | null;
  /** Runs the entries' bundles off the calling thread (compiler-host.ts). Absent: they run on it, with compiler() and esbuild(). */
  worker?: CompilerWorker;
  /** Runs the types layer off the calling thread (types-host.ts). Absent: it runs on it, with typescript(). */
  types?: TypesWorker;
  /** Lets go of the app's compiler, so the next call loads it, and what it imports, as they are on disk then (BB-121). Absent where every call does. */
  reload?(npmDir: string): void;
  /** Ends the session: stops what it keeps running once no call holds it. Absent on the shell door's toolchain. */
  close?(): Promise<void>;
}

/** Resolves every package each time it is asked for: the shell door's toolchain. */
export const freshToolchain: Toolchain = Object.freeze({
  compiler: loadCompiler,
  esbuild: loadEsbuild,
  reactiveReads: compilerReportsReactiveReads,
  typescript: loadTypeScript,
});

/**
 * freshToolchain for one run on the calling thread, whose esbuild serves the
 * compiler layer and then the bundle of the pages (bundle.ts): it is loaded
 * once, and its service is stopped once, when close() ends the run. Stopped in
 * between, it would be started a second time. A call that gives it up
 * (abandon) still stops it at once.
 */
export function runToolchain(): Toolchain & { close(): Promise<void> } {
  let loading: Promise<LoadedEsbuild> | null = null;
  return {
    ...freshToolchain,
    async esbuild(npmDir, at) {
      const loaded = await (loading ??= loadEsbuild(npmDir, at));
      return { ...loaded, stop: () => undefined, abandon: () => loaded.stop?.() };
    },
    async close() {
      const loaded = await loading?.catch(() => null);
      await loaded?.stop?.();
    },
  };
}

/** The shell door's toolchain for a run that is the process: freshToolchain, with the bundles and TypeScript in workers that close() ends. */
export function workerToolchain(): Toolchain & { close(): Promise<void> } {
  const worker = compilerWorker();
  const types = typesWorker();
  return { ...freshToolchain, worker, types, close: async () => void (await Promise.all([worker.close(), types.close()])) };
}

/**
 * A toolchain that resolves each package once per npm directory and keeps
 * what loaded. With `worker`, the bundles run in one worker thread kept for
 * the session, and TypeScript in another.
 */
export function sessionToolchain(opts: { worker?: boolean } = {}): Toolchain {
  const worker = opts.worker ? compilerWorker() : null;
  const types = opts.worker ? typesWorker() : null;
  const compilers = new Map<string, Promise<{ compiler: CompilerFacts | null; reason?: string; lost?: true }>>();
  const esbuilds = new Map<string, Promise<LoadedEsbuild>>();
  const typescripts = new Map<string, LoadedTypeScript>();
  // The esbuild modules that loaded: what stop() is called on.
  const services = new Set<LoadedEsbuild>();
  // esbuild handles held by running calls, and whether the session is closing.
  let held = 0;
  let closing = false;
  let stopped: Promise<void> | null = null;
  // A call abandoned a build while other calls held the service: stop it when the last one lets go.
  let abandoned = false;

  /**
   * Stops every esbuild service this session started. Each stop() is called
   * before this returns, so no build of a later call can start in between.
   */
  function stopServices(): Promise<void> {
    abandoned = false;
    const stops: unknown[] = [];
    for (const service of services) {
      try {
        stops.push(service.stop?.());
      } catch {
        // A failed stop leaves nothing running to stop.
      }
    }
    return Promise.allSettled(stops).then(() => undefined);
  }

  /** The stop that ends the session; only once nothing holds a service. */
  function stopEsbuilds(): Promise<void> {
    stopped ??= (async () => {
      // A load still pending has started no service; wait for it, then stop all.
      await Promise.allSettled(esbuilds.values());
      await stopServices();
    })();
    return stopped;
  }

  /** Keeps a pending load so concurrent calls share it; drops it when it fails or finds nothing. */
  function once<T>(cache: Map<string, Promise<T>>, npmDir: string, load: () => Promise<T>, keep: (value: T) => boolean): Promise<T> {
    const hit = cache.get(npmDir);
    if (hit) return hit;
    const pending = load().then(
      (value) => {
        if (!keep(value)) cache.delete(npmDir);
        return value;
      },
      (err: unknown) => {
        cache.delete(npmDir);
        throw err;
      },
    );
    cache.set(npmDir, pending);
    return pending;
  }

  const toolchain: Toolchain = {
    // With a worker, only the worker loads it: this thread could not load again one that failed (BB-113).
    compiler: (npmDir, at) =>
      once(
        compilers,
        npmDir,
        () => (worker && compilerInstalled(npmDir) ? worker.compiler(npmDir, at) : loadCompiler(npmDir, at)),
        (loaded) => loaded.compiler !== null && !loaded.lost,
      ),
    async esbuild(npmDir, at) {
      // By its folder: an install may move the copy that the build loads (BB-294).
      const service = await once(esbuilds, esbuildFolder(npmDir), () => loadEsbuild(npmDir, at), () => true);
      services.add(service);
      const { stop: _serviceStop, ...loaded } = service;
      held++;
      stopped = null;
      let released = false;
      return {
        ...loaded,
        // Releases this call's hold; the service itself stops at close(), or
        // here when a call abandoned a build and this was the last holder.
        stop() {
          if (released) return undefined;
          released = true;
          held--;
          if (held > 0) return undefined;
          return closing ? stopEsbuilds() : abandoned ? stopServices() : undefined;
        },
        // This call's build will never settle, or the service is dead: stop
        // it now when no other call holds it (this call is between builds),
        // else when the last holder lets go.
        abandon() {
          if (released) return undefined;
          if (held === 1) return stopServices();
          abandoned = true;
          return undefined;
        },
      };
    },
    // Read from the session's compiler, so no second resolution: the loaded
    // module either exports analyzeReactiveReadsFrom (3.3 and later) or not.
    async reactiveReads(npmDir) {
      let loaded;
      try {
        loaded = await toolchain.compiler(npmDir);
      } catch {
        // As compilerReportsReactiveReads: the compiler layer reports the install problem.
        return null;
      }
      const compiler = loaded.compiler;
      return compiler?.reportsReactiveReads ? compiler.version || 'installed' : null;
    },
    typescript(npmDir) {
      const hit = typescripts.get(npmDir);
      if (hit) return hit;
      const loaded = loadTypeScript(npmDir);
      if (loaded) typescripts.set(npmDir, loaded);
      return loaded;
    },
    reload(npmDir) {
      compilers.delete(npmDir);
      worker?.drop();
    },
    async close() {
      closing = true;
      await Promise.all([held === 0 ? stopEsbuilds() : Promise.resolve(), worker?.close(), types?.close()]);
    },
    ...(worker ? { worker } : {}),
    ...(types ? { types } : {}),
  };
  return toolchain;
}
