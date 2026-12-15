# Spike 0.1: fast-check fidelity (macOS)

Plan step 0.1 (`T/journeys/agent-tooling-2026-12-09/PLAN.md` §4, §15 P0). Throwaway script: `packages/cli/spikes/fast-vs-build.mjs`. Measured 2026-12-09 on macOS 26 (Darwin 25.1.0), arm64, Node 24.22.0, npm 11.19.1. **macOS only: the Ubuntu and Windows numbers come from CI later.**

## Answer

| Question | Result |
|---|---|
| Fast codes equal `build()` codes on the 52 BUILD `fail/` fixtures | **50 of 52 equal** (and 50 of 52 equal at `code file:line`). The 2 differences (BUILD-105, BUILD-401) are fixtures that import packages that do not exist; with stub packages installed both match (D1). Fast equals the fixtures' own `expect:` markers on **52 of 52**, codes and lines. |
| Fast codes equal `build()` codes on the 3 clean templates | **Equal: 0 and 0** on minimal, native-router and dashboard (dashboard has no compiler installed: compiler layer n/a). |
| Seeded faults in template copies (extra probes) | 4 of 6 equal. **Fast misses navigation-owner outlet refusals** (BUILD-610, native-router shell) that `build()` reports (D2). An in-process `formaSsrPlugin` run catches them in ~15-20 ms warm (D2, option). |
| BUILD-610 survives catch-inside with an earlier diagnostic kept | **Yes.** KEEP-610-b keeps `BUILD-501 app.tsx:3`, `BUILD-101 app.tsx:8` and the thrown `BUILD-610 app.tsx:8`; the README recipe (catch outside) keeps **0**. Across the corpus, all 35 throwing fixtures keep every diagnostic with catch-inside and lose all of them with the README recipe. |
| App `typescript` over each template | **0 errors** on all three (TypeScript 5.9.3). A planted `const x: number = 'a'` is reported as `src/home/app.tsx:38:7 TS2322`. |
| Timings | Fast cold 268-356 ms per template, warm 15-26 ms per template pass. TS cold 0.68-1.23 s; warm 2.4-3.7 ms unchanged and 5-31 ms after a one-file edit with a cached host and a semantic-diagnostics builder (table below). |

Reproduce: `export PATH="$HOME/.nvm/versions/node/v24.22.0/bin:$PATH"; node packages/cli/spikes/fast-vs-build.mjs --tag v3.2.0` (about 30-40 s wall once the apps exist; scaffolds and `npm ci`s them if missing). Work dir: `--work`, default `../spikes-work/0.1` beside the worktree. Full data: `<work>/results.json`.

## Method

1. **Apps.** `npx -y @getforma/create-app@3.2.0 app-<t> --template <t>` for `minimal`, `native-router`, `dashboard` (non-interactive form checked in `create-app/src/index.ts` at v3.2.0: a positional name plus `--template` skips both prompts), then `npm ci` in each `admin/`. Installed: `@getforma/{core,build}` 3.2.0 everywhere, `compiler` 3.2.0 on minimal and native-router only, `router` 3.2.0 on native-router and dashboard, `typescript` 5.9.3, esbuild 0.28.2.
2. **Fixtures.** `git archive v3.2.0 packages/compiler/tests/fixtures/conformance | tar -x`: 52 `BUILD-*/fail/` directories, entries 42 `app.tsx` and 10 `app.ts`, 3 with a `page.tsx` (BUILD-602, 610, 611); no other helpers. Each `fail/` directory is copied whole to `fx-app/admin/src/fx/<CODE>/`, where `fx-app` is a full copy of the minimal app with its own real `node_modules` (so the realpath check holds).
3. **Fast path** (`--worker-fast`, a child process so "cold" is a fresh process). Read `node_modules/@getforma/compiler/package.json`, take `exports['.'].import` (`./dist/index.js`), `realpathSync.native` it, check it lies under the realpath of the app's `node_modules`, `import(pathToFileURL(file))`. Per entry: `collectDiagnostics(() => { try { return generateRealIr(entry) } catch (err) { record err.code (matched /^BUILD-\d{3}$/) and err.constructor.name; return null } })`; `console.warn` captured (`IR:` lines); results deduped on `[code,file,line,column,message]` as the plugin does. The same page is also run through the README recipe (catch outside `collectDiagnostics`) for the comparison. Template entries are the SSR entries of each `build.ts` in SSR mode (minimal: home, about; native-router: shell, home, about; dashboard: none, `ssr:false`), stated in the script rather than parsed (that is step 1.2's `entries.ts`).
4. **Build path.** Fixtures: a scratch `spike-out/<CODE>/build.mjs` under `fx-app/admin` calling the app's `build({ app, ssr:true, strict:true, entryPoints:[{entry, outfile:'page.js'}], ssrEntryPoints:{page: entry}, routes:{'/':{js:['page'],css:[]}}, outputDir, diagnosticsJson })`, run with `node`, 4 in parallel. Templates and probes: the template's own `build.ts` copied to `build-spike.ts` with `diagnosticsJson: 'spike-out/template/diagnostics.json'` inserted, run with the app's `tsx build-spike.ts --ssr --strict` (as `build:ssr`). Codes come from the written diagnostics JSON.
5. **Compare** the sets of codes, and also the sets of `code basename:line`; the fixtures are also compared with their `expect:` markers.
6. **Step 4.** Three constructed fixtures in the script (`KEEP_610`): (a) a module-level BUILD-501 plus a `Map` prop type; (b) a module-level BUILD-501 plus a BUILD-101 body call, whose refusal throws BUILD-610; (c) as (a) with the page in `page.tsx`.
7. **Types** (`--worker-types`). The app's own `typescript` (imported by realpath from `admin/node_modules`), `readConfigFile` + `parseJsonConfigFileContent` on `admin/tsconfig.json`, `createProgram` with `noEmit:true`, `getPreEmitDiagnostics`. Timed: module load; cold check; a second fresh `createProgram` (warm module); `createProgram` with `oldProgram`; a compiler host whose `SourceFile` cache survives (path + mtime) for 3 runs; and `createSemanticDiagnosticsBuilderProgram` over that host, unchanged twice and then after a one-file in-memory edit (appended comment) twice.
8. **Probes** (extra, not in the brief, for the step 1.2 decision): six seeded faults in fresh copies of the templates (`PROBES` in the script), run through both paths.

## Numbers

### Templates (run 4; `results.json`)

| | minimal | native-router | dashboard |
|---|---|---|---|
| Fast codes / build codes | none / none | none / none | n/a (no compiler) / none |
| Fast: compiler import | 153 ms | 220 ms | n/a |
| Fast: first pass (cold), per page | 115 ms (home 87, about 6) | 136 ms (shell 96, home 10, about 4) | n/a |
| Fast: cold total (import + first pass) | 268 ms | 356 ms | n/a |
| Fast: warm passes, same process | 26 / 16 / 15 ms | 20 / 20 / 22 ms | n/a |
| Fast: whole child process (node start included) | 363 ms | 457 ms | 45 ms |
| `build()` wall (tsx `build-spike.ts --ssr --strict`, no Rust) | 747 ms | 1,280 ms | 703 ms |
| TS errors | 0 | 0 | 0 |
| TS root files | 2 | 4 | 12 |
| TS module load | 142 ms | 137 ms | 248 ms |
| TS cold check / cold total | 560 / 702 ms | 548 / 684 ms | 981 / 1,229 ms |
| TS warm, fresh `createProgram` | 435 ms | 412 ms | 676 ms |
| TS warm, `oldProgram` only | 364 ms | 349 ms | 494 ms |
| TS warm, cached host (3 runs) | 221 / 268 / 210 ms | 231 / 314 / 221 ms | 382 / 327 / 460 ms |
| TS builder: first / unchanged | 224 / 3.0, 2.4 ms | 240 / 3.7, 2.6 ms | 348 / 3.2, 2.5 ms |
| TS builder: after a one-file edit | 7.9, 5.1 ms (`src/about/app.tsx`) | 8.1, 4.6 ms (`src/about/app.tsx`) | 31.4, 30.6 ms (`src/app.tsx`) |

Run-to-run spread over four full runs: fast cold minimal 243-547 ms, native-router 235-642 ms; warm 12-27 ms; TS cold total minimal 608-708 ms, dashboard 695-1,229 ms. Treat the numbers as orders of magnitude.

### Fixtures (run 4)

One cold process over the 57 pages (52 fixtures, 2 stub variants, 3 KEEP): compiler import 178 ms; first pass 360 ms (first page 72 ms, then a median of 2.5 ms per page); second pass 115 ms (median 1.8 ms per page, max 9.4 ms). `build()` per fixture, one node process each: median 330 ms, max 649 ms (4 in parallel).

"Thrown" is the error the catch-inside wrapper caught; "README kept" is how many diagnostics the README recipe (catch outside) returns for the same page.

| Fixture | Fast codes | Thrown | README kept | Build codes (JSON) | Codes equal | `code file:line` equal | Fast ms cold / warm | Build ms |
|---|---|---|---|---|---|---|---|---|
| BUILD-101 | BUILD-101, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-101, BUILD-610 | yes | yes | 71.9 / 1.7 | 362 |
| BUILD-102 | BUILD-102, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-102, BUILD-610 | yes | yes | 3.7 / 1.7 | 357 |
| BUILD-103 | BUILD-103, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-103, BUILD-610 | yes | yes | 2.2 / 1.6 | 357 |
| BUILD-104 | BUILD-104, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-104, BUILD-610 | yes | yes | 3.7 / 1.8 | 358 |
| BUILD-105 | BUILD-105, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | no JSON: esbuild "Could not resolve" | **no** | **no** | 2.9 / 1.7 | 237 |
| BUILD-106 | BUILD-106, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-106, BUILD-610 | yes | yes | 4.2 / 2 | 332 |
| BUILD-107 | BUILD-107, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-107, BUILD-610 | yes | yes | 3.7 / 1.8 | 332 |
| BUILD-201 | BUILD-201 | none | 1 | BUILD-201 | yes | yes | 2.4 / 1.3 | 312 |
| BUILD-202 | BUILD-202 | none | 1 | BUILD-202 | yes | yes | 4.7 / 1.4 | 311 |
| BUILD-203 | BUILD-203 | none | 1 | BUILD-203 | yes | yes | 2 / 2 | 307 |
| BUILD-204 | BUILD-204 | none | 1 | BUILD-204 | yes | yes | 2.3 / 1.4 | 306 |
| BUILD-205 | BUILD-205 | none | 1 | BUILD-205 | yes | yes | 2 / 1.2 | 306 |
| BUILD-206 | BUILD-206 | none | 1 | BUILD-206 | yes | yes | 2.6 / 1.5 | 310 |
| BUILD-207 | BUILD-207 | none | 1 | BUILD-207 | yes | yes | 2.3 / 1.8 | 317 |
| BUILD-301 | BUILD-301, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-301, BUILD-610 | yes | yes | 3.4 / 2.2 | 321 |
| BUILD-302 | BUILD-302 | none | 1 | BUILD-302 | yes | yes | 2.6 / 1.8 | 305 |
| BUILD-401 | BUILD-401, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | no JSON: esbuild "Could not resolve" | **no** | **no** | 2.2 / 1.4 | 226 |
| BUILD-402 | BUILD-402, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-402, BUILD-610 | yes | yes | 3 / 1.9 | 339 |
| BUILD-403 | BUILD-403, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-403, BUILD-610 | yes | yes | 5.6 / 5.2 | 338 |
| BUILD-404 | BUILD-404, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-404, BUILD-610 | yes | yes | 3.2 / 2.1 | 324 |
| BUILD-405 | BUILD-405, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-405, BUILD-610 | yes | yes | 4.7 / 2.1 | 326 |
| BUILD-406 | BUILD-406, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-406, BUILD-610 | yes | yes | 2.1 / 2.1 | 330 |
| BUILD-407 | BUILD-407 | none | 1 | BUILD-407 | yes | yes | 2.7 / 2.2 | 332 |
| BUILD-501 | BUILD-501 | none | 1 | BUILD-501 | yes | yes | 1.7 / 2.4 | 326 |
| BUILD-502 | BUILD-502 | none | 1 | BUILD-502 | yes | yes | 2.8 / 1.1 | 293 |
| BUILD-503 | BUILD-503 | none | 1 | BUILD-503 | yes | yes | 4 / 1.9 | 306 |
| BUILD-601 | BUILD-601 | none | 1 | BUILD-601 | yes | yes | 1.7 / 0.8 | 326 |
| BUILD-602 | BUILD-602 | none | 1 | BUILD-602 | yes | yes | 2.3 / 1.6 | 327 |
| BUILD-603 | BUILD-603 | none | 1 | BUILD-603 | yes | yes | 1.4 / 1.3 | 318 |
| BUILD-604 | BUILD-604 | none | 1 | BUILD-604 | yes | yes | 2.8 / 9.4 | 342 |
| BUILD-605 | BUILD-605 | none | 1 | BUILD-605 | yes | yes | 3.1 / 4.7 | 317 |
| BUILD-610 | BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610 | yes | yes | 3.1 / 2 | 324 |
| BUILD-611 | BUILD-611 | BUILD-611 (EntryPolicyError) | 0 | BUILD-611 | yes | yes | 0.2 / 0.2 | 280 |
| BUILD-612 | BUILD-612 | BUILD-612 (PropsSchemaError) | 0 | BUILD-612 | yes | yes | 2.8 / 2.2 | 343 |
| BUILD-613 | BUILD-613 | BUILD-613 (PropsSchemaError) | 0 | BUILD-613 | yes | yes | 5.5 / 1.9 | 340 |
| BUILD-614 | BUILD-614 | BUILD-614 (PropsSchemaError) | 0 | BUILD-614 | yes | yes | 1.9 / 1.3 | 328 |
| BUILD-615 | BUILD-615 | BUILD-615 (PropsSchemaError) | 0 | BUILD-615 | yes | yes | 2.1 / 1.2 | 321 |
| BUILD-616 | BUILD-616 | BUILD-616 (PropsSchemaError) | 0 | BUILD-616 | yes | yes | 2.3 / 1.3 | 393 |
| BUILD-617 | BUILD-617 | BUILD-617 (PropsSchemaError) | 0 | BUILD-617 | yes | yes | 12.6 / 4.8 | 368 |
| BUILD-618 | BUILD-618 | BUILD-618 (PropsSchemaError) | 0 | BUILD-618 | yes | yes | 1.3 / 0.9 | 330 |
| BUILD-619 | BUILD-619 | BUILD-619 (PropsSchemaError) | 0 | BUILD-619 | yes | yes | 1.3 / 0.9 | 328 |
| BUILD-620 | BUILD-620 | BUILD-620 (PropsSchemaError) | 0 | BUILD-620 | yes | yes | 3.1 / 2.2 | 649 |
| BUILD-621 | BUILD-621 | BUILD-621 (PropsSchemaError) | 0 | BUILD-621 | yes | yes | 1.8 / 1.6 | 607 |
| BUILD-622 | BUILD-622 | BUILD-622 (PropsSchemaError) | 0 | BUILD-622 | yes | yes | 10.1 / 3.2 | 575 |
| BUILD-623 | BUILD-623 | BUILD-623 (PropsSchemaError) | 0 | BUILD-623 | yes | yes | 1.1 / 1.2 | 573 |
| BUILD-624 | BUILD-624 | BUILD-624 (PropsSchemaError) | 0 | BUILD-624 | yes | yes | 1 / 1.1 | 319 |
| BUILD-701 | BUILD-610, BUILD-701 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-701 | yes | yes | 2.1 / 2.7 | 350 |
| BUILD-702 | BUILD-610, BUILD-702 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-702 | yes | yes | 1.4 / 1.7 | 350 |
| BUILD-703 | BUILD-610, BUILD-703 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-703 | yes | yes | 2.5 / 2.1 | 362 |
| BUILD-704 | BUILD-610, BUILD-704 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-704 | yes | yes | 1.6 / 1.9 | 418 |
| BUILD-705 | BUILD-610, BUILD-705 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-705 | yes | yes | 1.6 / 1.7 | 389 |
| BUILD-707 | BUILD-610, BUILD-707 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610, BUILD-707 | yes | yes | 2.1 / 1.7 | 396 |
| BUILD-105+stub | BUILD-105, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-105, BUILD-610 | yes | yes | 1.5 / 1.6 | 377 |
| BUILD-401+stub | BUILD-401, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-401, BUILD-610 | yes | yes | 1.6 / 1.4 | 614 |
| KEEP-610-a | BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610 | yes | yes | 2.6 / 2.7 | 642 |
| KEEP-610-b | BUILD-101, BUILD-501, BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-101, BUILD-501, BUILD-610 | yes | yes | 1.8 / 1.6 | 646 |
| KEEP-610-c | BUILD-610 | BUILD-610 (PropsSchemaError) | 0 | BUILD-610 | yes | yes | 2.1 / 2.3 | 626 |

### Probes: seeded faults in template copies

| Probe | Fault | Fast | Build | Equal |
|---|---|---|---|---|
| `nr-dup-outlet` | native-router shell with a second `<div data-forma-outlet="side">` | none | `BUILD-610 shell/app.tsx:16:46` | **no** |
| `nr-outlet-in-island` | native-router outlet moved inside the `LayoutCounter` island | none | `BUILD-610 shell/app.tsx:8` | **no** |
| `nr-no-outlet` | native-router shell outlet removed | none | none (build passes) | yes |
| `min-map` | minimal home with `{['a','b'].map(...)}` | `BUILD-610`, `BUILD-701` at `app.tsx:23` | same | yes |
| `min-unregistered-island` | minimal `activateIslands({})` without `Counter` | none | none (build passes) | yes |
| `min-getter-child` | minimal Counter `<span>{count()}</span>` | none | none (build passes) | yes |

## Differences, with evidence

**D1. Imports that do not resolve (BUILD-105, BUILD-401 fixtures).** The two fixtures import `fixture-rows-package` and `fixture-fancy-ui`, which exist nowhere. The corpus test bundles with `packages: 'external'` (`@tag packages/compiler/tests/diagnostics-conformance.test.ts`, `strictBuild`). A real `build()` must resolve them. It throws `Build failed with 1 error: src/fx/BUILD-401/app.tsx:2:22: ERROR: Could not resolve "fixture-fancy-ui"` and **writes no diagnostics JSON**. The fast path never resolves bare imports, so it still reports `BUILD-401`/`BUILD-105` plus `BUILD-610`. With stub packages installed (`BUILD-105+stub`, `BUILD-401+stub`: the import renamed to a `*-stub` package in `fx-app/admin/node_modules`), both paths report exactly `BUILD-105, BUILD-610` and `BUILD-401, BUILD-610`. So this is a fixture artefact, not a compiler fidelity gap. It still has two consequences:
- `verify build` cannot rely on `diagnosticsJson` alone. When esbuild itself fails (resolution here; the JSON is written only after all passes, `build/dist/index.js:2733` at 3.2.0), there is no JSON, and the error is only in the thrown message or stderr.
- For a missing package, `check` reports SSR codes that the build never gets to. The TS layer will add `TS2307` for the same import, which names the real cause.

**D2. Navigation-owner rules (native-router).** `generateRealIr(entry)` has no owner parameter at 3.2.0 (`esbuild-ssr-plugin.ts:226-229`). The owner-only check (`ctx.navigationOwner && ...data-forma-outlet...`, `compiler/dist/index.js:6110-6126`) throws a `PropsSchemaError` BUILD-610 *"navigation owner requires at most one empty div with a literal data-forma-outlet identifier outside every island; …"* only under `formaSsrPlugin({navigationOwner:true})`, which `build()` passes to every owner of a `navigationGroups` entry (`build/dist/index.js:2434`). Probes `nr-dup-outlet` and `nr-outlet-in-island`: build `BUILD-610`, fast nothing. The plan predicted this (§4 `entries.ts`: "checked only by `verify` on 3.2.0"); this spike confirms it and measures one way to close it.
- **Option measured** (scratch `spikes-work/0.1/scratch/plugin-owner.mjs`, not in the branch): run the app's public `formaSsrPlugin({page, outDir, entryPoint, clientEntryPoint, navigationOwner:true, onDiagnostics})` through the app's `esbuild.build({bundle:true, write:false, packages:'external', format:'esm', jsx:'transform', jsxFactory:'h', jsxFragment:'Fragment', logLevel:'silent'})` in-process. This catches `BUILD-610 16` and `BUILD-610 8` on the two probes, reports nothing on the clean shell, and writes no file to `outDir`. It took 100-107 ms cold and 15-21 ms warm per owner page. It also runs `createIslandRegistry`/`collectIslandEntryEdits`, which the bare `generateRealIr` path skips. It stays within A1: the esbuild binary, no app module evaluated, no `build.ts`. But it is a bundle, so `packages:'external'` matters, or a missing package becomes an esbuild error, as in D1.

**Not differences, but worth knowing.**
- `nr-no-outlet`: an owner with no outlet passes both the fast path and the build at 3.2.0.
- `min-getter-child`: `{count()}` as a child inside an island passes both paths with 0 findings. CHECK-101 (step 1.4) is the only detector.
- KEEP-610-a and -c: a props-type refusal (a `Map` prop) is raised before module analysis, so the module-level BUILD-501 on line 3 is reported by **neither** path. Both paths agree: such a page shows one refusal at a time.
- The thrown error is already reported into the open collector before the rethrow (`esbuild-ssr-plugin.ts:241-244`). The catch-inside wrapper must therefore **not** report it again (the plugin does, then dedupes on `[code,file,line,column,message]`). The spike reports nothing again and matched build at `file:line` in all 55 comparable cases.
- 35 fixtures throw: 34 as `PropsSchemaError` (BUILD-610 and 612-624), 1 as `EntryPolicyError` (BUILD-611). `err.code` was a `BUILD-\d{3}` string every time. `err.constructor.name` is available too, but the classes are not exported, so match on the code.
- D14 confirmed: `createRequire(admin/package.json).resolve('@getforma/compiler')` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED: No "exports" main defined`, and `exports['.'].import` (`./dist/index.js`) imports cleanly after the realpath check.
- Messages carry absolute paths: the thrown message begins `BUILD-610 /Users/.../app.tsx:6:11: …`, and `build()`'s strict error repeats the code and path. The renderer has to relativise these.

## Conclusions for steps 1.2-1.5

- **1.2 Compiler layer.**
  - Keep D14's loader as written.
  - Keep catch-inside with `err.code` matching, deduped like the plugin and never reported twice. It reproduces `build()` and the corpus markers on every fixture whose imports resolve (55 of 55 incl. stubs and KEEP, at `file:line`).
  - **Decide D2 before building:**
    - either fast `check` misses outlet refusals on navigation owners and says so (`done:false`, `next: verify full`), as the plan states now;
    - or owners (and possibly every SSR entry) run through `formaSsrPlugin` + `esbuild.build({write:false, packages:'external'})`, which matched build on the probes at about 20 ms warm per page.
  - Seeded tests for 1.2 should include an owner outlet fault and a missing package (D1).
  - Dashboard: `n/a` confirmed (no compiler in `node_modules`).
- **1.3 Renderer.** Relativise absolute paths inside compiler messages, not only in `file`. The thrown and strict texts embed the full path and repeat the code.
- **1.4 CHECK-101/102.** Needed. `{count()}` inside an island passes both the compiler and `build()` with 0 findings on minimal.
- **1.5 Types.**
  - 0 errors on all three clean templates with their own TypeScript 5.9.3 (expected 0). The planted error came back as `TS2322 file:line:col`.
  - A one-shot CLI pays 0.7-1.2 s cold.
  - For the MCP's "warm", keep a compiler host with a `SourceFile` cache and a `createSemanticDiagnosticsBuilderProgram`:
    - 2.4-3.7 ms when nothing changed;
    - 5-31 ms after a one-file edit (comment-only, so dependents were not re-checked; a signature change costs more);
    - versus 350-500 ms for re-running `createProgram`, even with `oldProgram`.
  - `parsed.errors` (config errors) should join the list, as the spike does.
- **`verify build` (P2).** Parse the thrown or stderr text when `diagnosticsJson` is absent (D1). In SSR strict failures under `tsx`, the error escapes `build.ts` as an uncaught rejection, with the JSON still written.

## Limits

- macOS arm64 only, one machine, timings noisy (see the spread). Ubuntu and Windows come from CI later.
- Fixture builds use a one-entry synthetic config, not a template's own `build.ts`; templates and probes use their own.
- Six probes are a sample, not a corpus.
- `TEMPLATE_ENTRIES` is hand-stated, not parsed from `build.ts`.
- Scratch (apps, fixture app, probes, `results.json`, run logs) is in `<work>/spikes-work/0.1/` (about 1 GB), not in the branch.
