/**
 * Bundle-size gate, shared by .github/workflows/ci.yml and release.yml.
 *
 * The gate this replaces gzipped `dist/index.js` alone. With `splitting: true`
 * most of the core lives in shared chunks that `dist/index.js` merely re-exports,
 * so moving code from the entry into a chunk — or growing a chunk — was free.
 * This version walks the ES module graph and weighs everything a consumer
 * actually downloads for that entry.
 *
 * Bare (non-relative) specifiers are reported but not weighed: they are real
 * dependencies the consumer installs, not bytes this repo emits. The browser
 * artifacts have none by construction, which is checked separately in
 * scripts/verify-dist.mjs.
 *
 * Usage: node scripts/check-size.mjs [--json]
 */
import { readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve, relative, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');

/**
 * Gate definitions.
 *
 * The two entries that carry no HTML runtime kept the historical policy,
 * roughly 20% above the measured size, until 3.0.0's two accepted contracts
 * outgrew it: strict adoption (DR-5, FORMA-104: +19,043 B gzip on the core
 * entry) and the declared island state block (DR-4, FORMA-103: +3,620 B)
 * took the entry from 29,515 to 47,546 B and the browser ESM bundle from
 * 28,369 to 47,203 B against gates of 30,000 and 29,000 B. After the safe cuts
 * of FORMA-021 (C1 to C3: development warnings folded at every site, the
 * createShow/createSwitch tracing out, the duplicate-instance registry
 * development-only) they measure 46,097 and 46,115 B, and both gates are
 * ratcheted to 46,500 B under L-51 (decision brief L-55, 2026-10-15), the
 * growth stated in the CHANGELOG under FORMA-103 and FORMA-104. Integrating
 * FORMA-181 checkpoint C with FORMA-182 value rules measures 46,477 and
 * 46,504 B. L-58 permits measured +300 B for these reviewed features, so
 * those gates became 46,777 and 46,804 B (CHANGELOG, FORMA-181/182).
 * The reviewed FORMA-186 deployment guard then measures 46,997 and 47,095 B;
 * L-58 re-anchors the gates to measured +300 B: 47,297 and 47,395 B. Integrating the reviewed F5 text branches, checkpoint D
 * row focus and INV1 policies measures 47,310 and 47,398 B; L-58 re-anchors
 * these gates to measured +300 B: 47,610 and 47,698 B.
 * The separately measured indexed-row stack was 47,994 and 48,148 B;
 * its approved L-58 gates were 48,294 and 48,448 B. The reviewed FORMA-193
 * cooperative activation stack measures 48,602 and 48,836 B; L-58 re-anchors
 * these package gates to measured +300 B: 48,902 and 49,136 B. They are
 * ratchets like the runtime gates below, not a budget: the budget is N2,
 * Forma's code per route, which @getforma/build measures and fails
 * (route-size.ts). The 3.1 performance decision explicitly adds 512 B to
 * the core gate (49,414 B); selected flat effects plus the startup repair and
 * retired-branch removal measure 49,212 B. The other four gates stay unchanged.
 * See docs/release/3.1-PERFORMANCE-TRADEOFFS.md; this is an accepted delivery
 * cost for effect throughput, not a pass against the previous 48,902 B gate.
 * FORMA-294's optional compiled entry splits the shared DOM/list chunk. Main
 * excludes the helper itself but its graph grows 49,212 -> 49,796 B, mostly
 * from that compression boundary. Its separate delivery decision adds 512 B
 * to this package ratchet (49,926 B). All four runtime caps and N2's 28,420 B
 * route budget remain unchanged; template compilation is opt-in. See
 * docs/release/FORMA-294-COMPILER-CANDIDATE.md. The original +382 B failure
 * remains recorded; this is an explicit package tradeoff, not a size reduction.
 *
 * The two RUNTIME bundles are deliberately tighter (~7%). They just absorbed
 * the largest single size change this package has taken: replacing the regex
 * expression parser and the `new Function` fallback with the allowlist AST
 * interpreter moved `formajs-runtime.global.js` from 26,194 to 31,763 B gzipped
 * (+5,569, +21%) and the hardened IIFE from 24,570 to 30,764 (+6,194, +25%).
 * The design note that costed this work projected roughly break-even from a
 * prototype that had no positional diagnostics, no DOM-host wrapping and no
 * handler statements; the shipped engine has all three, and it is twice the
 * prototype's size. A loose gate on top of that is how the next 5 KB arrives
 * unremarked, so these two are set close to the measurement on purpose.
 *
 * Until 3.0.0 the two runtime gates are ratchets, not the size target
 * (decision brief L-51: N2 is, gated per route by @getforma/build's size
 * report at 28,100 B gzip -9 of Forma code, L-64's amendment to DR-35): a
 * change that passes one raises it to its new measured size rounded up to the
 * next 500 B, and its CHANGELOG entry states the growth; a change that only
 * refactors never raises one. FORMA-021's cuts put every runtime IIFE back
 * under its unchanged gate (41,254, 40,175 and 39,603 B measured against
 * 41,500, 40,500 and 40,000 B). FORMA-132 (data-fetch's timeout) raised both, 34,000 to 34,500 B
 * and 33,000 to 33,500 B (34,061 and 33,072 B measured). FORMA-028 and
 * FORMA-025 (core 2.1.0) raised them again, to 36,000 and 35,000 B (35,540
 * and 34,542 B measured). FORMA-126 and FORMA-127 (core 2.1.0: trustedHtml(),
 * the typed reconcile() and its forma-runtime policy) raised them to 36,500
 * and 35,500 B (36,374 and 35,396 B measured). FORMA-173 (deferral per
 * budget, the cap on a charge after a binding waits, its per-task allowance)
 * raised them to 37,000 and 36,000 B (36,576 and 35,599 B measured).
 * FORMA-128 (the tiered mount: roots handed in, grants, the bound on `$el`,
 * coded denials, the page's mount switch, its review's confined `closest()`
 * and gated `$dispatch`; core 2.1.0) raised them to 40,500 and 39,500 B
 * (40,329 and 39,344 B measured). Its follow-up, unreviewed markup mounted
 * without its `<link>` elements (the A2 audit, S1), raised them to 41,000 and
 * 40,000 B (40,640 and 39,657 B measured); its review (formajs#35: the one
 * parse in the root's context written as nodes, the live check, no srcdoc)
 * raised them to 41,500 and 40,500 B (41,094 and 40,106 B measured).
 * Verified by: src/__tests__/check-size.test.ts > "gates every CDN runtime artifact the docs point at"
 */
export const GATES = [
  {
    entry: 'dist/index.js',
    limit: 49926,
    note: 'core ESM entry + every shared chunk it imports',
  },
  {
    entry: 'dist/formajs-runtime.global.js',
    limit: 41500,
    note: 'CDN runtime bundle (single self-contained IIFE)',
  },
  {
    entry: 'dist/forma.esm.js',
    limit: 49136,
    note: 'CDN browser ESM bundle (self-contained, inlines alien-signals)',
  },
  {
    // 50,153 B with both license notices. Round up to the next 500 B.
    entry: 'dist/forma.global.js',
    limit: 50500,
    note: 'classic browser core (self-contained, exposes window.Forma)',
  },
  {
    // The preview frame's runtime (FORMA-128), written inline into every
    // preview document. Gated from its measurement on `main` with
    // FORMA-126/127 and FORMA-173 and #30's review fixes (38,953 B), rounded
    // up to the next 500 B, as L-51 sets the runtime gates; raised to 39,500 B
    // by unreviewed markup mounted without its `<link>` elements (39,264 B),
    // and to 40,000 B by that change's review, formajs#35 (39,705 B).
    entry: 'dist/formajs-frame.global.js',
    limit: 40000,
    note: 'preview frame runtime (one classic script, inlined by the server)',
  },
  {
    // This artifact was gated NOWHERE — not here, not in ci.yml, not in
    // release.yml — while being the build the docs pointed CSP-strict users at
    // and the target of the `runtime-csp` exports subpath.
    entry: 'dist/formajs-runtime-hardened.global.js',
    limit: 40500,
    note: 'CDN hardened runtime bundle (single self-contained IIFE)',
  },
];

/**
 * Extract every module specifier referenced by static import/export-from
 * statements, bare side-effect imports, dynamic `import()` calls and CommonJS
 * `require()` calls (the .cjs half of the dual build uses the last form).
 *
 * Verified by: src/__tests__/check-size.test.ts > "parses static, side-effect, dynamic and require specifiers"
 */
export function parseImportSpecifiers(code) {
  const found = new Set();
  // `... from "spec"` covers `import x from`, `import {a} from`, `export * from`.
  // The leading class rules out `from` as the tail of an identifier or of a
  // string such as "data-forma-from", which would otherwise match.
  for (const m of code.matchAll(/(?:^|[\s;}*])from\s*["']([^"']+)["']/g)) found.add(m[1]);
  // Bare side-effect import at the start of a line: `import "spec";`
  for (const m of code.matchAll(/^[ \t]*import\s*["']([^"']+)["']/gm)) found.add(m[1]);
  // Dynamic import with a literal specifier.
  for (const m of code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) found.add(m[1]);
  // CommonJS require with a literal specifier. A member method such as
  // `this.require("live")` is a state guard, not a module dependency.
  for (const m of code.matchAll(/(?<![\w$]|\.\s*)require\s*\(\s*["']([^"']+)["']\s*\)/g)) found.add(m[1]);
  return [...found];
}

/**
 * Walk the module graph from `entry` (a repo-relative path), following relative
 * specifiers only. Returns repo-relative file paths plus the bare specifiers
 * left unresolved.
 *
 * Verified by: src/__tests__/check-size.test.ts > "walks a chunked module graph transitively"
 */
export function collectGraph(entry, root = ROOT) {
  const absEntry = resolve(root, entry);
  if (!existsSync(absEntry)) throw new Error(`check-size: missing artifact ${entry}`);

  const files = [];
  const external = new Set();
  const seen = new Set();
  const queue = [absEntry];

  while (queue.length > 0) {
    const abs = queue.shift();
    if (seen.has(abs)) continue;
    seen.add(abs);
    files.push(relative(root, abs).split('\\').join('/'));

    const code = readFileSync(abs, 'utf8');
    for (const spec of parseImportSpecifiers(code)) {
      if (!spec.startsWith('.')) {
        external.add(spec);
        continue;
      }
      const target = resolve(dirname(abs), spec);
      if (!existsSync(target)) {
        throw new Error(`check-size: ${relative(root, abs)} imports missing file ${spec}`);
      }
      queue.push(target);
    }
  }

  return { files: files.sort(), external: [...external].sort() };
}

/** Gzipped size of a set of repo-relative files, summed. */
export function gzipTotal(files, root = ROOT) {
  let total = 0;
  for (const f of files) total += gzipSync(readFileSync(resolve(root, f))).length;
  return total;
}

/**
 * Weigh one gate. `over` is the verdict the CI step acts on, computed here
 * rather than at the call site so the comparison itself is testable.
 *
 * Verified by: src/__tests__/check-size.test.ts > "a gate reports over when its graph exceeds the limit"
 */
export function measure(gate, root = ROOT) {
  const { files, external } = collectGraph(gate.entry, root);
  const bytes = gzipTotal(files, root);
  return { ...gate, files, external, bytes, over: bytes > gate.limit };
}

function main() {
  const json = process.argv.includes('--json');
  const results = GATES.map((g) => measure(g));
  let failed = false;

  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const r of results) {
      const pct = Math.round((r.bytes / r.limit) * 100);
      console.log(`${r.entry}`);
      console.log(`  ${r.bytes} B gzipped (limit ${r.limit}, ${pct}%) — ${r.note}`);
      console.log(`  files: ${r.files.map((f) => posix.basename(f)).join(', ')}`);
      if (r.external.length > 0) {
        console.log(`  external (not weighed): ${r.external.join(', ')}`);
      }
    }
  }

  for (const r of results) {
    if (r.over) {
      failed = true;
      console.error(`::error::${r.entry} is ${r.bytes} B gzipped, over the ${r.limit} B limit`);
    }
  }

  if (failed) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
