/**
 * BUILD-304 on browser-mode entries (FORMA-385, decision D32).
 *
 * A signal read once in a reactive position (`<p>{count()}</p>`) shows its
 * first value. The SSR walk reports it on server-rendered pages; this pass
 * runs the compiler's same parse-only analysis over every entry the build
 * bundles for the browser alone (`ssr: false` on the build, or on the entry),
 * from the entry through every module it reaches by relative imports. Its
 * findings go to the build's collector under the entry's page, so they are
 * strict errors exactly like an SSR page's: production refuses publication,
 * and the JSON report and `result.diagnostics` carry them.
 *
 * `@getforma/compiler` is an optional peer. When it is not installed the pass
 * is skipped without a word; when it is, browser builds are checked too.
 * A finding in a module two browser entries share is reported once, under the
 * first entry that reaches it.
 *
 * Verified by: packages/build/tests/reactive-reads.test.ts
 */
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';

import type { CompilerDiagnostic, DiagnosticsCollector } from './diagnostics.js';
import type { BuildConfig } from './types.js';

export type AnalyzeReactiveReadsFrom = (entry: string) => CompilerDiagnostic[];

/** Runs the pass; returns the findings it reported to the collector. */
export function checkBrowserReactiveReads(
  config: BuildConfig,
  analyze: AnalyzeReactiveReadsFrom,
  collector: DiagnosticsCollector,
): CompilerDiagnostic[] {
  const seen = new Set<string>();
  const reported: CompilerDiagnostic[] = [];
  for (const entry of config.entryPoints) {
    if (config.ssr && entry.ssr !== false) continue;
    // A missing entry is the bundler's to report.
    let file: string;
    try { file = realpathSync(entry.entry); } catch { continue; }
    const fresh = analyze(file).filter((d) => {
      const key = `${d.code} ${d.file}:${d.line}:${d.column}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (fresh.length === 0) continue;
    collector.onDiagnostics(fresh, basename(entry.outfile, '.js'));
    reported.push(...fresh);
  }
  return reported;
}
