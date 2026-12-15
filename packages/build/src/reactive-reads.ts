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
 * first entry that reaches it; one an SSR page's walk also reports, in an SSR
 * build, is listed once, under the SSR page (the collector drops the copy).
 *
 * The pass never makes a build worse than it was without it: if the analysis
 * of an entry throws (an internal failure, say a Babel traversal error on
 * unusual source), that entry is skipped and a note (not an error) names the
 * entry and the error's message; the build goes on.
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
    const page = basename(entry.outfile, '.js');
    let found: CompilerDiagnostic[];
    try {
      found = analyze(file);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      collector.onBrowserDiagnostics([skippedNote(entry.entry, reason)], page);
      console.warn(`BUILD-304 (note): ${entry.entry} was not checked: ${reason}`);
      continue;
    }
    const fresh = found.filter((d) => {
      const key = `${d.code} ${d.file}:${d.line}:${d.column}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (fresh.length === 0) continue;
    collector.onBrowserDiagnostics(fresh, page);
    reported.push(...fresh);
  }
  return reported;
}

/** The note for an entry whose analysis failed: non-strict, at the entry. */
function skippedNote(entry: string, reason: string): CompilerDiagnostic {
  return {
    code: 'BUILD-304',
    file: entry,
    line: 0,
    column: 0,
    message: `${entry} was not checked for signals read once in a reactive position: the analysis failed (${reason})`,
    why: 'The browser-mode check met an internal error on this entry, so it skipped the entry rather than fail the build.',
    fix: 'Nothing is required to publish. Report the message to Forma; meanwhile, read each signal in JSX through an accessor (`{() => count()}`).',
    strict: false,
  };
}
