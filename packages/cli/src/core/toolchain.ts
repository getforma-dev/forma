// The app's own toolchain as `forma check` loads it (plan §4, step 5.2): its
// @getforma/compiler and esbuild (compiler.ts) and its typescript (types.ts),
// each resolved under the app's node_modules with realpath containment.
//
// The shell door runs one command per process, so it resolves each package
// when the command needs it (freshToolchain). The MCP door keeps one
// sessionToolchain for the server's life: each package is resolved once, and
// every later call reuses the loaded module (and, through types.ts, the warm
// TypeScript builder program). Only a successful load is kept: a package that
// is missing, broken or outside node_modules is looked up again on the next
// call, so `npm ci` in the middle of a session needs no restart.
//
// esbuild (D57): one esbuild module, and so one esbuild service, serves every
// call of a session, and the SDK runs tool calls concurrently. esbuild's stop()
// abandons every build in flight (its promise never settles), so a session
// never stops the service while a call holds it. Each esbuild() handle is a
// reference: its stop() only releases it. close() marks the session closing and
// stops the service once no handle is held, now or when the last one is
// released. The shell door's freshToolchain hands out the module's own stop(),
// which ends its one run.

import { compilerReportsReactiveReads, loadCompiler, loadEsbuild, type LoadedCompiler, type LoadedEsbuild } from './compiler.js';
import { loadTypeScript, type LoadedTypeScript } from './types.js';

export interface Toolchain {
  /** The app's compiler, or null with the reason (compiler.ts loadCompiler). */
  compiler(npmDir: string): Promise<{ compiler: LoadedCompiler | null; reason?: string }>;
  /** The app's esbuild (compiler.ts loadEsbuild). */
  esbuild(npmDir: string): Promise<LoadedEsbuild>;
  /** The compiler's version when it reports BUILD-304 itself, else null (compiler.ts). */
  reactiveReads(npmDir: string): Promise<string | null>;
  /** The app's typescript, or null when it is not installed (types.ts loadTypeScript). */
  typescript(npmDir: string): LoadedTypeScript | null;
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

/** A toolchain that resolves each package once per npm directory and keeps what loaded. */
export function sessionToolchain(): Toolchain {
  const compilers = new Map<string, Promise<{ compiler: LoadedCompiler | null; reason?: string }>>();
  const esbuilds = new Map<string, Promise<LoadedEsbuild>>();
  const typescripts = new Map<string, LoadedTypeScript>();
  // esbuild handles held by running calls, and whether the session is closing.
  let held = 0;
  let closing = false;
  let stopped: Promise<void> | null = null;

  /** Stops every esbuild service this session loaded; only once nothing holds one. */
  function stopEsbuilds(): Promise<void> {
    stopped ??= (async () => {
      for (const pending of esbuilds.values()) {
        try {
          await (await pending).stop?.();
        } catch {
          // A failed load or stop leaves nothing running to stop.
        }
      }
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
    compiler: (npmDir) => once(compilers, npmDir, () => loadCompiler(npmDir), (loaded) => loaded.compiler !== null),
    async esbuild(npmDir) {
      const { stop: _serviceStop, ...loaded } = await once(esbuilds, npmDir, () => loadEsbuild(npmDir), () => true);
      held++;
      stopped = null;
      let released = false;
      return {
        ...loaded,
        // Releases this call's hold; the service itself stops only at close().
        stop() {
          if (released) return undefined;
          released = true;
          held--;
          return closing && held === 0 ? stopEsbuilds() : undefined;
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
    close() {
      closing = true;
      return held === 0 ? stopEsbuilds() : Promise.resolve();
    },
  };
  return toolchain;
}
