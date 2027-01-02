# Changelog

## [Unreleased]

- FORMA-662: the README lists every code that the build stops or warns with. Each leads to the section of the diagnostic catalogue that explains it.
- FORMA-536: what a package can bring into the output is its own. Each path in the `./views.json` of a package that `catalogs` names leads to a file of the folder of `views.json`, with links followed: a compiled module for a view, which has the name of a component, and JSON with the catalog's id for the document. Anything else is `BUILD-809` with the package, the entry and the reason. In the sheet of an installed package, an `@import`, a class that `composes` names and a `url()` bring files of packages in the `node_modules` of the application, installed or linked, in the layouts of npm, pnpm and Yarn's Plug'n'Play alike. When you upgrade: the catalogs and `url()` are of this release, and the bound on `@import` and `composes` is new for a sheet that a page imports. Six things that 3.2 followed there, in the sheet of an installed package, now stop the build: a relative address that leads out of packages (`../../src/theme.css`), a link inside of a package that leads out of it, a file of the application that is built or of a folder above it, by the name under which `node_modules` links it, a linked folder that has no `package.json` (give it one), a name that the `browser` map of a package leads to the `node_modules` of another project, and an alias in the `imports` or `browser` field of a package that leads to a package linked from your workspace. An alias that leads to another installed package stops too where pnpm keeps packages in its store for the whole computer, and one in `imports` also under Plug'n'Play. The message then says that the file is in no package, because only the name of a package shows whose it is: have the sheet import it by that name. The message has the sheet, the address and two ways out. A package of your workspace that an installed theme imports by its name, such as `@acme/tokens`, goes on working.
- FORMA-655: a style sheet brings the pictures and fonts that it names. `url(./images/layers.png)` in a sheet that a page imports stopped the build with esbuild's `No loader is configured`, and in `cssEntries` it was left as it was and led nowhere. Now the file beside the sheet, also of one that came by `@import`, is written to the output with its hash, the sheet names it there, and the manifest has it with its digest: for a page's own sheet, and for `cssEntries` with one input, with several, and with `tailwind: true`. `?v=4.7.0` and `#iefix` stay behind the new name. In a sheet that a page imports an address that no file answers stops the build before anything is written, and one message has all of them with sheet, line and path. In `cssEntries` it is left as it is written, and one warning has all of them, with what a browser will ask for. Only pictures and fonts are taken, and the sheet of an installed package can name files of packages alone. The service worker keeps and checks 64 of them at the most, the fonts first, because each costs every page with a script a row in `sw.js`, about 60 B gzip; the others come from the network and the browser's own cache. Retention keeps them for open tabs, `.svg`, `.ttf` and `.otf` are compressed, and the size report has one line with their bytes. An address with a scheme, a host or a first slash, and one that is only `?x` or `#x`, stays word for word, and is now taken in a page's own sheet too. A `cssEntries` sheet in which no file answers an address, and every build without one, has every byte as before. The time of the sheets of `cssEntries` is in the phase `bundle` of the report, as it was. When you upgrade: an address in `cssEntries` that no file answers stops no build. One that your server answers, such as `url(../images/pin.png)` for `/images/pin.png`, works as before, with a warning until you write it with a slash, `url(/images/pin.png)`. So does one that Tailwind makes of a class in any file that it reads, a text too. Two things change. One that a file does answer is now the copy in the output, with its hash, and such files add at most about 4,000 B gzip to the JavaScript of a route, for their rows in `sw.js`. And an `@import "./other.css"` in `cssEntries` without Tailwind, which was left as it was, is followed where the file is there, or is in an installed package: its rules now apply to your pages. The inputs of such an entry are then bundled, which puts what is left of their `@import`s at the top: one of another host, `@import url(https://...)`, in a later input or in a sheet that is followed, which no browser followed there, is now loaded. An `@import` whose sheet is not there stays, with the warning.
- FORMA-655: the build warns with `BUILD-828` when a cascade layer of a sheet that a page imports loses to the application's layers, such as `@getforma/a2ui/basic.css` beside the reset of Tailwind 4. Once for each sheet and cause, with the routes (`/r0, /r1 and 11 more`), all layers of the sheet that lose, the layers that win over them, and the lines to write: the order, in a `layers.css` that the page imports before the library. The layers of the library keep the order that it states. Where no layer of the application has the name of a reset, the line leaves the order as it is and the warning says how to have the other. Of a layer without a name it says that none can be written.
- FORMA-665: in the view of a component of a catalog (experimental), `BUILD-615` and `BUILD-610` say what such a view may use: a value under `derive`, with the lines for `catalog.ts` and for the view, made from the expression that was refused, under a name that the component does not have yet. What is refused in a function that a view draws a part with, also in another file, gets an example for the component, whose view hands the value on. They named comparisons and props from a handler, which a view cannot have. Where a list is written in another form than `createList(() => props.rows, row => row.id, row => (<li>...</li>))`, they, `BUILD-612` and `BUILD-616` give that form. Elsewhere their words are as before.
- FORMA-650: a style sheet that a page imports is linked to the page. `import './widget.css'`, in a page or in anything it imports, was written to the output and linked by no route, and where the page's entry had the name of the application's own sheet (`dashboard.js` beside `dashboard.css`, as in the dashboard template) it took that sheet's place without a word. The build now writes what each entry reaches as `<entry>.page.<hash>.css` and the manifest links it to the entry's routes, before the sheets of `cssEntries`, so the application's sheet has the last word where its rules are in no cascade layer. That holds for a server-rendered page without a script, for what `import()` brings later, and in watch mode. Refused before anything is written: a `cssEntries` outfile named `<entry>.page.css` (with `./` before it too), `tailwind: true` with more than one input (the second was dropped without a word), and a sheet that only a separate `ssrEntryPoints` file imports. Refused after bundling: CSS modules in two entries of one route that are bundled apart, whose class names can meet. The sheet that the bundler writes beside a chunk of `import()` is no longer in the output, because nothing linked it and the entry's sheet holds its rules. A build without such an import writes every byte as before. The README has the rules and what does not work. When you upgrade: rules that were lost before now apply to your pages. If you linked such a sheet by hand, its name in `aliases` and in `serverInlined` is now `<entry>.page.css`, and the route links it by itself. If you named it in `cssEntries` as well, take it out there or it is linked twice.
- FORMA-527: watch mode prints no `Budget exceeded` warning. Its output is not minified and can hold development tools, so the size said nothing about the page. A production build warns as before.
- FORMA-654: the early warning for agent UI code (`agentUi`) begins at 99.5% of its limit, 68,157 of 68,500 B, and not at 98%. A page with a conversation, a question, a table and a tool of the page, each written as the guides teach it, is above 98%, so two of the seven such pages were warned of with nothing in them that their author could change. The error above 68,500 B stays.
- FORMA-626: the early warning for agent UI code (`agentUi`) begins at 98% of its limit, 67,130 of 68,500 B, and not at 90%. A page that only holds a conversation is above 90% by itself, so the line stood in the output of a build in which nothing was wrong. The error above 68,500 B stays, and every other metric still warns from 90% on.
- FORMA-527: a route with agent UI code has no early warning for Forma's own code. Its 31,000 B are what an island and the renderer need together, so the line stood in the output of every such build and named nothing to change. The error above 31,000 B stays, and so does every other warning.
- FORMA-604: `catalogs` takes the name of a package that brings an A2UI catalog (experimental), with its scope, as in `catalogs: ['@getforma/a2ui-data']`. The package has `./views.json`, which names the catalog's id, its notes for a server, its compiled views and its document. The document goes into the output at the path of its id, and with `ssr` the manifest lists the views after the application's own. Two catalogs of other ids whose documents would have one path fail the build, as two of the application's own do. `BUILD-809` when the package is not installed or has no `./views.json`.
- FORMA-617: a server-rendered page without an island can have scripts of its own: entries with `ssr: false`, named after the page's entry in `routes[route].js`. `BUILD-611` refused them. The page's own entry still has no browser output, and a page that names no script ships none and is written as before. Such a route has the new class `page-script`, with the ceilings of `islands`. With `catalogs` (experimental), the build warns when a page has a place for a surface and no script.
- FORMA-526: a production build says when a page has `@getforma/a2ui/testing` or `@getforma/ag-ui/testing` in it (experimental).
- FORMA-512: `catalogs: ['@getforma/a2ui/basic']` (experimental) is how an application with no catalog of its own asks for what a server draws the Basic Catalog with. With `ssr` the manifest's `catalogs` then lists the 18 views and the notes that the installed `@getforma/a2ui` brings. No file is written and no document is served. Beside a `catalog.ts` the name changes nothing, and without `ssr` it does nothing, which the build says. `@getforma/build/catalogs` exports the name as `BASIC_CATALOG`, and `runCatalogs` passes over it. A build that does not name it writes the same bytes as before.
- FORMA-525: a production build says when a page names `@getforma/a2ui/inspector`, whose panel is only in watch mode (experimental).
- FORMA-570: with `ssr` and `catalogs` (experimental), the build compiles each view of a catalog to a module of its own and lists it in the manifest's new member `catalogs`, under the catalog's id and with its `server.json`. The Basic Catalog's come compiled with `@getforma/a2ui`. A view that a server cannot draw fails the build with the compiler's diagnostic, unless its component is `browserOnly`. `@getforma/build/catalogs` exports `compileViews` for this repository's own packages: it is marked `@internal` and may change in any release. The manifest stays schema 2: an older `forma-server` ignores the member. A build without `catalogs` writes the same bytes as before.
- FORMA-504: `@getforma/build/catalogs` exports `runCatalogs(files, { check })` (experimental), which writes an application's A2UI catalogs without a build, or says what writing them would change. `forma catalog` uses it.
- FORMA-500: `catalogs` names an application's A2UI catalogs (experimental). The build writes each one's `generated/` files before it bundles and on each save in watch mode, with the application's own `@getforma/a2ui`, and puts its document into the output at the path of its id, listed in the manifest. A refused catalog fails the build at its line and column. A build without the option writes the same bytes as before. A `BUILD-819` failure also names the largest source files of what is over.
- FORMA-501: an entry can set `isolated: true` to stay out of the graph `codeSplitting` shares. It is bundled with its own copy of what it uses, so adding it changes no script another route loads; its `import()` calls stay separate chunks, and the manifest, preloads, worker, identity, size report, server rendering, licence comments and watch mode treat it as any split entry. A build without the option writes the same bytes as before. An isolated owner of a navigation group is refused with `BUILD-827`, because a group is one script.
- FORMA-383 (F3): every diagnostic the build reports (`result.diagnostics` and a refusal's `error.diagnostics`) carries an optional `docs` field, `https://getforma.dev/docs/<major.minor>/diagnostics/#<code lowercased>` under `@getforma/build`'s own version, by the same rule as the diagnostics JSON's `docs_url`. This is a 3.3 change: the site serves `/docs/3.2/` today, and the 3.3 docs arrive with the 3.3 release. The `diagnosticsJson` report carries `docs` on each diagnostic too (schema `version` stays 1: a field may be added without a version change). The strict refusal and the preview-frame refusal (BUILD-805 to BUILD-807) add a line linking the versioned diagnostics page, `https://getforma.dev/docs/<major.minor>/diagnostics/`, beside the existing `blob/main` `subset.md` link, which stays until it is dropped (D47). The raw-entry lint's text keeps its single `subset.md` link.
- FORMA-459: a route that bundles `@getforma/ag-ui` or `@getforma/a2ui` (both experimental and unpublished) reports their code as `agentUi`, held to 68,500 B gzip of its own, and its JavaScript ceiling grows by the agent UI bytes measured, up to that figure. `sizeBudgets` accepts an `agentUi` metric for such routes. A route that bundles neither is measured and reported exactly as before.
- FORMA-599: such a route may have 31,000 B gzip of `@getforma/core` and the router, where other pages have 28,420 B. An island and the renderer of an agent's surfaces each use parts of core that the other does not. The limit for all of its JavaScript is as before, and so is every limit of a route without agent UI code.
- FORMA-382 (F2): `build()` writes the JSON diagnostics report to `FORMA_DIAGNOSTICS_JSON=<path>` when the config leaves `diagnosticsJson` unset, so an agent gets it without editing the build script; an explicit `diagnosticsJson` (`""` included) wins, an empty variable is unset, and the path is resolved and checked like `diagnosticsJson` (a refusal names the variable). In watch mode the report is now written once every page has compiled, also when a failing page holds back the dev manifest (it used to wait for a publishable manifest), and rewritten after every rebuild, successful or failed, by renaming a complete file over it; a rename that fails with EPERM, EACCES or EBUSY (Windows, while a reader holds the report open) is retried up to five times over about 100 ms, and a rewrite that still fails is printed and retried on the next rebuild. The report's schema and `version` (1) are unchanged.
- FORMA-385: browser-mode (`ssr: false`) entries are now checked for **BUILD-304**, a signal read once in a reactive position (`{count()}` instead of `{() => count()}`), whenever the optional `@getforma/compiler` is installed. The compiler's `analyzeReactiveReadsFrom` walks each such entry and the modules it reaches through relative imports; a finding is a strict error reported at its file, line and column with the SSR pages' diagnostics, so publication is refused the same way. It judges only a signal whose setter is bound, or a memo that reads one (D44); a setter-less signal is never reported. Without the compiler the check is skipped and the build proceeds as before.
- FORMA-232: add explicit version-1 application gzip budgets, per-metric warnings/errors and exact route overrides. Preserve shipped default ceilings and force the unchanged framework policy during qualification. Reports keep default conformance visible beside effective policy, and retain rejected-build measurements outside the asset directory. No-JavaScript and correctness/security refusals remain mandatory.

Current source prepares **3.2.0-rc.3**, which is not yet published. Stable
3.1.0 remains available; the coordinated [3.2.0-rc.2 prerelease](https://github.com/getforma-dev/forma/releases/tag/v3.2.0-rc.2)
is published. The development notes below retain their earlier scope; the RC3
entry records the new coordinated preparation separately.

- FORMA-301: enforce the reviewed explicit navigation-group class (64 KiB total and 40,708 B aggregate Forma); ordinary ceilings stay unchanged. Attribute optional-router bytes and report core/router breakdown. Paired consumer qualification separately holds the incremental 12 KiB limit.

- FORMA-301: Build explicit native navigation groups into one integrity-checked executable bootstrap with separate owner FMIR, immutable initialization metadata, shared-island provenance checks, outlet capabilities and unchanged default/static behavior. Preserve existing identity, atomic publication, retention and size gates; refuse unsupported watch/split groups and unbounded imports.

- FORMA-294: add `clientTemplates: true` for explicitly selected builds with a
  supporting compiler/core set. Off by default; split, ordinary and watch builds
  keep the same choice and all route size gates. Refuse unsupported compiler
  sets before publication. Inventory authored compiled-template sinks in raw
  lint; generated output follows the existing reviewed compiler boundary.

Earlier development notes are retained here; publication status is stated above.

- **`outputDir` that is a symbolic link (a junction on Windows) is refused, with `BUILD-824`, before anything is written** (FORMA-170). The atomic swap renamed a real staging directory over the link, so the link became a directory and the previous build stayed in the link's old target, where a server reading the link kept serving it; watch mode removed the link when it emptied `outputDir`. The error names the link and its target (a dangling link is refused too), and the link, its target and the directory beside it are left untouched. A symlinked directory above `outputDir` is still followed. Following the link was considered and not chosen: it would move the output to a path the configuration does not name. No other behavior changes.
- Tests: `tests/build.test.ts` > "refuses before writing: the link stays a link to the same target, whose files are unchanged, with nothing left beside it", "refuses a link written with a trailing separator, which the filesystem would otherwise resolve", "refuses a link to a directory that no longer exists, naming where it pointed", "does not refuse a symlinked parent: the output is swapped in beside outputDir, inside the parent the link names", "still swaps a real outputDir in whole, leaving only the external size report beside it", "refuses watch mode too: it empties outputDir first, which would remove the link"; `tests/output.test.ts` > "refuses a symlinked output before recovering or creating anything beside it (BUILD-824)".
- **Diagnostics report path hardening** (FORMA-245, from FORMA-119's third review; no new diagnostic code): (1) `diagnosticsJson` is now written to a temporary file beside the path and renamed over it, so a report path outside `outputDir` that is a hard link to a served file inside it (`dist/manifest.json`) no longer rewrites that file when a strict build fails; the existing report keeps its permission bits, and a path that is a symbolic link to a file is followed, so the link stays a link, and one that is a symbolic link to nothing is replaced by the report (it used to be created through the link); a destination that is not a regular file (a FIFO, `/dev/null`, `/dev/stdout`) is written in place as before; known limit: an existing report in a directory the build cannot write to now fails with `EACCES` (the temporary file cannot be created) where it used to be rewritten in place, and writing through is not offered because it would reopen the hard-link hole; (2) the "report is inside `outputDir`" check compares both paths in Unicode normalization form C, so on macOS an NFD report path under an NFC `outputDir` that does not exist yet is refused (paths used for I/O are unchanged); (3) a report whose directory is a symbolic link (a junction on Windows) to nothing is refused with the link and its missing target named, as a config problem before any compiling, instead of a bare `ENOENT ... mkdir '<link>'` after it.
- Tests: `tests/strict.test.ts` > "replaces a hard-linked report path instead of writing through it: the file inside outputDir keeps its bytes", "leaves no temporary file beside the report, and replaces an existing report whole", "follows a report path that is a link to a file: the link stays a link, its target is replaced", "refuses a report whose parent is a link to nothing, naming the link and where it points, before creating anything", "still writes a report beneath a link that points at a directory, creating what is missing there", "writes a device in place and does not replace it...", "writes a FIFO in place...", "keeps the permission bits of the report it replaces", "leaves nothing behind when the report path is a directory", "replaces a report path that is a link to nothing...", "says a link that loops back on itself loops...", the "isInsideOutputDir and Unicode normalization (FORMA-245)" block, and `tests/report-write-failure.test.ts` (the temporary file is removed when the rename fails).

## [3.2.0-rc.3] - Prepared; publication pending

- Coordinate this package with the eight-package RC3 set. No package runtime
  behavior changes are introduced by these release-record and harness repairs.
- The finite router placeholder receipt and duplicate-work reduction require new
  exact-source qualification. Published RC2 and all historical entries remain
  unchanged. See [RC3 preparation](../../docs/release/3.2-RC3-PREPARATION.md) for
  evidence and remaining acceptance.

## [3.0.0] - Prepared; publication pending

- Prepare coordinated final versions, dependency locks and template source seeds from published RC.5 at12320f43, including the reviewed packed-qualification test-fixture repair. Preserve its product, tests and qualification harness unchanged.
- RC.5 passed its independent whole-release audit, exact-main CI and tagged61/61 P17, then published all seven verified packages through trusted publishing. Bind the final preparation to those actual RC.5 records. Final-delta review, exact final CI and trusted final publication remain required; the L-66-QUOTA post-final soak remains deferred with zero active credit until a separate authenticated completion receipt.

## [3.0.0-rc.5] - Prepared; publication pending

- Correct the synthetic packed-qualification prerelease fixture so it cannot inherit a final-only soak deferral. The real guard, runtime, qualification harness and thresholds are unchanged; the regression rejects the original inconsistent fixture and preserves rejection of unnormalized deferrals.
- Published RC.4 remains immutable and qualified. This successor carries the test repair through the existing exact-source audit and final-diff rules; final publication and the actual post-release active soak remain outstanding.
- Coordinate all seven package versions, dependency locks and scaffold source seeds. Require independent review, exact-source CI, packed qualification and trusted publication.

## [3.0.0-rc.4] - Prepared; publication pending

- Bound each background island-load callback to four direct queue entries as well as its existing 12 ms deadline. Preserve whole-island adoption, synchronous input promotion, cancellation and readiness; neither bound can preempt an expensive island or additional promoted work.
- Keep the strict 50 ms mobile-task and 500 ms response gates. RC.3 failed its tagged mobile campaign and remains unpublished and immutable; this candidate requires fresh packed qualification and independent audit before publication.
- Coordinate all seven package versions and source template seeds. The actual same-RC active soak remains outstanding after final publication under L-66-QUOTA.

## [3.0.0-rc.3] - Prepared; publication pending

- Coordinate the seven-package RC.3 set and template source seeds; published RC.2 remains unchanged.
- Correct synthetic release-test fixtures to reconstruct their declared milestone states without carrying live final-soak deferral metadata. Exercise both ordinary and deferred input snapshots; production gate validation remains strict and unchanged.
- Require independent review, exact-source CI and tagged packed qualification before trusted publication. Final publication and the actual post-release active soak remain outstanding.

## [3.0.0-rc.2] - Prepared; publication pending

- Coordinate the seven-package RC.2 set and template source seeds. RC.1 remains published and immutable; no runtime behavior changes in this preparation.
- Correct the release verifier's Actions archive request media type, with a regression test reproducing the observed HTTP 415. Release asset downloads keep their binary media type, and archive identity, provenance and size checks remain enforced.
- Require independent review, exact-source CI and the new tag's packed qualification before trusted publication. Actual post-release soak remains outstanding.

## [3.0.0-rc.1] - Prepared; publication pending

Prepared as part of the coordinated seven-package 3.0.0-rc.1 set, including the
changes below and the preceding 3.0 prereleases. This heading does not assert
publication; the release workflow and registry verification establish that.

- L-64: raise the enforced N2 Forma-code route ceiling from 28,000 to 28,100 gzip bytes for cooperative island activation, conditional on the full 20-run campaign satisfying the original 50 ms N3 task ceiling. Exact 28,100 acceptance and 28,101 refusal remain tested. Other route classifications, attribution, JavaScript ceilings and zero-JavaScript rules are unchanged; the historical 28,071/28,000 refusal is retained. No performance pass is inferred from this policy change.

### N2 is 28,000 B (L-59)

- The founder approved a one-time increase from 27,500 to **28,000 B gzip -9**
  on 2026-10-15. The combined indexed-row and deployment-identity route measures
  27,724 B with its representative fixture and safety checks intact; its Browser
  mount measures 27,077 B. This changes the shared Forma-code ceiling only.
  BUILD-819, printed/returned reports and size-report.json retain the same gate:
  28,000 B passes, 28,001 B refuses before publication. Page/canvas JavaScript
  ceilings, static zero-JavaScript policy and package-size gates are unchanged.

### Lexical JSX SVG namespaces — FORMA-171

- Compiled JSX creates SVG `a`, `title`, `style`, `font` and `script` in their lexical namespace. Properties and children still evaluate once, before creation; HTML integration points and the existing script construction refusal remain intact. The private build-time factory adds no core code.
- Compiler and build loaders share the original source snapshot with adoption hooks and SSR/Browser entry ownership. Handwritten `h`, separate component bodies, custom JSX factories and the deferred dynamic SVG title adoption boundary keep their existing contracts.

### Shared physical SSR and Browser entries — FORMA-186

- A split build now gives an explicit Browser root that collides with an SSR client source its own entry identity. It keeps its mount while dependencies and core remain shared. Both role products use the compiler's same source snapshot, graph mapping, deployment identity and watch publication boundary.


### Legacy import warning — FORMA-141

- `formaAlias` still resolves bare `formajs` imports throughout 3.x. Each `build()`
  call now warns once, on the console and in its result, listing the importing
  source files and `@getforma/core` replacement. Subpaths, TypeScript-only imports
  and re-exports are covered; duplicate imports and both identity passes share
  one warning. No legacy import means no warning.
### N2 is 28,000 B (L-59)

- The founder approved a one-time increase from 27,500 to **28,000 B gzip -9**
  on 2026-10-15. The combined indexed-row and deployment-identity route measures
  27,724 B with its representative fixture and safety checks intact; its Browser
  mount measures 27,077 B. This changes the shared Forma-code ceiling only.
  BUILD-819, printed/returned reports and size-report.json retain the same gate:
  28,000 B passes, 28,001 B refuses before publication. Page/canvas JavaScript
  ceilings, static zero-JavaScript policy and package-size gates are unchanged.

### Mandatory SSR admission — FORMA-101

- Default SSR, legacy false flags and direct compiler builds all refuse unsupported native constructs. Complete per-entry diagnostic reports use error severity; failed production and watch cycles preserve the prior product. The published subset and catalogue live at `packages/compiler/docs/subset.md`.

### The preview frame's runtime is minified in the application's output (FORMA-190)

- With `previewFrame: true`, a production build writes core's
  `dist/formajs-frame.global.js` into `dist/` **minified** (an esbuild
  transform: whitespace and names, ES2022, no comments, deterministic) instead
  of copying it unchanged. forma-server writes these bytes into every preview
  document under `no-store`, so every load paid core's 164 KB readable file
  (the A2 audit's F1); it is now about half that, and about 29 KB gzip against
  39.6. Core's published file stays readable: the readable-distribution policy
  holds for anything published to npm, so the saving is made here, in the
  application's output. The transform runs before the hashing pass: the
  `forma-runtime.<hash>.js` name, the manifest's SRI and the SHA-256
  forma-server computes for the frame's policy are those of the bytes served.
  `BUILD-806`'s check (`</script`, `<!--`, a carriage return, a NUL, not UTF-8,
  empty) runs on core's file as before and again on the minified bytes.
- **`BUILD-823`** is new: esbuild cannot parse core's frame runtime for ES2022
  (a file something rewrote). It fails the build before anything is written,
  strict mode or not.
- The size report's **frame-document row** reports the served bytes and, in
  `sourceRaw`, core's file before the build minified it.
- **Watch mode copies core's bytes unchanged**, as before: a development
  build, readable in the browser's tools.
- Tests: `tests/preview-frame.test.ts` > "writes core's dist/formajs-frame.global.js minified as a hashed forma-runtime.<hash>.js, names it in the manifest's assets, and leaves core's file as published", "the minified runtime does what core's does, and two builds write the same bytes", "BUILD-823: a runtime that is not JavaScript the build can minify fails the build, naming it, and leaves the previous output as it was"; the frame e2e lane (`e2e/frame/`) asserts the served file is minified, named and listed by its own hash, embedded and allowed by forma-server, and run in Chromium under the hash-only policy.

### Retention and the security mark — FORMA-186 (DR-29, L-25, L-16, SR45)

- New `BuildConfig.previousDist`: the previous release's `dist/`, kept by the
  application's pipeline. The build copies that release's own hashed assets into
  the new `dist/`, listed in the manifest `{ immutable: true, retained: true,
  integrity }`, so forma-server serves them as immutable and a tab one deploy old
  still loads its chunks from the one `dist/` the application embeds. One
  generation (what the previous release retained is not copied again); never
  `manifest.json`, `sw.js`, `.ir` modules or non-immutable files; a file both
  builds emit is the new build's own. Each copied file is checked against the
  SHA-384 the previous manifest recorded: `BUILD-821` for a missing, linked,
  altered or colliding file, `BUILD-820` for a path that is not a usable previous
  release (missing, no manifest, another app, a dev build, flat-name violations,
  overlapping `outputDir`). A schema-1 previous dist retains nothing and says so.
  Copied before compression, inside the staging directory, so a failure leaves the
  existing output untouched (L-21). The identity does not depend on it.
- New `BuildConfig.security` and `FORMA_SECURITY_RELEASE=1`: a release marked
  security retains nothing from `previousDist` (a `false` does not unmark it).
  Both option names, and the environment variable, are approved (L-57).
- `FORMA_SECURITY_RELEASE` is parsed as `FORMA_STRICT` is (trimmed, case-insensitive):
  `1`/`true` marks, unset/empty/`0`/`false` does not, any other value fails the build
  with `BUILD-822`, so a mark can never fail open. The previous `dist/` is trusted like
  the source: the SHA-384 check catches damage or alteration, not a rewritten manifest.
- Watch mode ignores both options, with a note.

### N2 is 27,500 B (L-58)

- The ceiling on Forma's code per route (`FORMA_CODE_CEILING_GZIP`, N2) is
  **27,500 B gzip -9**, up from 25,500 B: the founder's decision L-58 (decision
  brief commit `f27cce6`), one ceiling for all routes, 1 KB = 1,000 B. An island
  holding a client `createList` loads 26,366 B of Forma code (FORMA-188's
  `negative/list-island`), over the old figure and under the new. `BUILD-819`,
  `size-report.json` (`ceilings.forma`, each route's `ceilings.forma`) and the
  printed report read the constant; the page and canvas JavaScript ceilings (75
  and 365 KiB) are unchanged. Not configurable.

### The size report with route classes and ceilings — FORMA-190

- **One report, extended.** The size report of FORMA-021 now classifies each
  route (DR-35) and holds it to its class's ceilings, gzip -9 with 1 KB =
  1,000 B and 1 KiB = 1,024 B: `no-interactive-region` (a server-rendered page
  without an island, or a route that lists no script) ships no JavaScript, a
  service worker counted; `islands` and `whole-page-mount` (a declared
  `ssr: false` entry, or any route of an application built without `ssr`) carry
  at most 25,500 B of Forma code (N2, unchanged) and at most 75 KiB of
  JavaScript in all; a route declared `canvas: true` may ship 365 KiB. A route
  over a ceiling fails the build with `BUILD-819`, now naming the route, its
  class and each figure against its ceiling (the code is the same; its message
  and catalogue entry cover the new ceilings).
- `RouteMapping.canvas` (optional boolean) declares a route a canvas: a page
  that hosts many modules. It raises only the JavaScript ceiling of a route that
  has JavaScript; anything else but `true` or `false` is refused before the
  build writes anything.
- The generated `sw.js` counts as JavaScript in each route that lists a script
  (forma-server registers it only on such pages) and is reported as a row of its
  own. With `previewFrame`, a **frame document** row reports the runtime
  forma-server inlines into every preview document (raw, gzip -9, Brotli; it is
  not a route's and carries no ceiling here: core's package gate holds it).
- **Written beside the manifest.** A production build writes `size-report.json`
  next to `manifest.json` (and prints the report): the routes with class,
  ceilings, files, Forma and application bytes and verdict, the worker, the
  frame row. The file holds no clock reading, so the same sources are the same
  bytes (the application embeds this directory); forma-server refuses to serve
  it, as it refuses the manifest. The manifest does not list it.
- **Build times** (N7) by phase (`bundle`, `hash`, `compress`, `manifest`) are
  printed with the report and returned in `BuildResult.sizeReport.times`; they
  are not in the file, for the same reason.
- `BuildResult.sizeReport` is the whole report; `BuildResult.sizes` stays, the
  same route objects, with the new fields `class`, `canvas`, `worker`,
  `javascript`, `ceilings` and `exceeded` (`over` is true when `exceeded` is not
  empty). Both are empty in watch mode.

### BUILD-616 is mandatory — FORMA-181, FORMA-183 finding F1

- The compiler's new BUILD-616 (a `createList` source that is provably not a function) is an
  error in every mode, like BUILD-610 to BUILD-613.

### The deployment identity — FORMA-186 (DR-29, L-6 as amended by L-56)

- `manifest.build` (and `BuildResult.buildHash`) is now the build's deployment
  identity: 16 lowercase hex characters, computed first from every output of a
  first bundling pass (bundles, `.ir` modules, css entries, fonts) and the
  writers' versions, before any file is named. It was a hash of the hashed
  filenames. The same inputs give the same identity wherever they are built
  (from the project root); an edit that changes no output byte changes nothing;
  the previous `dist/` is not an input. `dev` in watch mode, as before.
- The identity is compiled into every production bundle twice: the constant
  `__FORMA_BUILD__` (esbuild `define`; what core compares with the page's
  `data-forma-build`) and a `/*forma-build:<id>*/` banner in every JavaScript
  output, so every deploy renames every bundle, including entries and lazy
  chunks the change did not touch. A chunk that kept its name across deploys
  now does not; a build's names are unique to the build.
- Cost: one more bundling pass per production build; the SSR plugin's
  "IR emitted" and "IR: ..." lines are printed once, as before.
- **N2's figure rises.** The banner is Forma's code in the size report (the lead's
  ruling: Forma's build writes it), and a 16-hex id does not compress: a route's
  Forma figure rises by about 30 B gzip for each JavaScript file it loads cold, and a
  route with none of core's bytes now reports the banner's 33 raw bytes. Measured on
  the SSR lane's Counter (the minimal template's shape, whole-route gzip -9 of Forma
  code): `/` 25,091 B to 25,120 B (+29), the client-rendered `/csr` 24,418 B to
  24,451 B (+33), and the same page code-split into an entry and a chunk, 25,091 B
  to 25,165 B (+74, two cold files). The minimal template's Counter route, 25,101 B
  after FORMA-021's cuts, becomes about 25,130 B: its headroom under N2's 25,500 B
  falls from 399 B to about 370 B.

### The size report per route and N2's gate — FORMA-021

- A production build reports, per route, what the route loads cold (its `js`
  files and their `modulepreload` dependencies) in raw, gzip -9 and Brotli-11
  bytes, with Forma's code (`@getforma/core` and `alien-signals` as bundled)
  beside the application's own, attributed from the bundler's metafile
  (`bytesInOutput`, Forma's share of the raw bytes applied to the compressed
  size). The lines are printed after the bundle summary and returned as
  `BuildResult.sizes`; a route with no JavaScript reports 0 bytes. Watch mode
  reports nothing: its unminified bytes are not what a route ships.
- **N2's gate** (decision brief L-55, DR-35's fallback): a route whose Forma
  code is over **25,500 B gzip -9** (`FORMA_CODE_CEILING_GZIP`, 1 KB = 1,000 B)
  fails the build with `BUILD-819`, naming each such route and its bytes,
  before the manifest is written and the staging directory swapped in, so the
  previous output stays as it was. The ceiling is not configurable. The
  minimal template's Counter route measures 25,101 B after core's FORMA-021
  cuts.
- `BuildConfig.budgetThreshold`, the Brotli warning over a route's whole
  payload (default 200 KB), is unchanged and separate: it is the application's
  budget, N2 is Forma's.

### Value rules 6 and 7 are mandatory refusals in the report — FORMA-182

- The diagnostics report and `result.diagnostics` label `BUILD-614` (a boolean in text) and `BUILD-615` (a condition that is not boolean-typed) `error` with or without `--strict`, as they do `BUILD-610` to `BUILD-613`. The compiler refuses both whatever the mode, so a default build already failed on them, but its report and `--diagnostics-json` called them `warning`. Verified by `tests/strict.test.ts` > "reports BUILD-614 (a boolean in text) and BUILD-615 (a condition that is not boolean-typed) as errors, as BUILD-610 to 613 are".

### Static SSR entry products — FORMA-105

- Consume exact-result compiler products before publishing browser/native output. Keep the configured native route owner and IR when its reachable island set is empty; publish no JS or module preload for that route.
- Retain active static/dynamic chunk closures, CSS/font resources and explicit non-static inlined resources. Watch commits candidate metadata only with the manifest and preserves old generation URLs through static/island transitions and failed publication.
- Refuse contradictory extra native/script or server-inlined static route mappings with `BUILD-611`.

### Paired publication — FORMA-103

- Compile watched browser and native output together, including SSR-only and type-only dependencies. Publish immutable JS/chunk and SHA-256 IR generations, then switch the manifest by rename; retain older files for requests holding an earlier manifest.
- Stage output and rollback failed replacements, validation or final manifest writes. Watch consumers must use manifest aliases, not stable entry or IR filenames. Production still promotes its complete staging directory.

## [3.0.0-alpha.2] - 2026-10-15

Supersedes `3.0.0-alpha.1`, whose tag never published (its release run stopped in P17, the verification harness, before any publish job: the packed build's optional compiler peer resolved through the unbuilt workspace instead of the packed set; nothing reached the registries). The harness now resolves packed libraries inside the packed set and proves it. Version only; the alpha.1 notes below stand.

## [3.0.0-alpha.1] - 2026-10-15

The first 3.0.0 pre-release (milestone M2), on npm under `next`; `latest` stays 0.3.1. Part of the seven-package set 3.0.0-alpha.1; the verified production workers (FORMA-111), manifest 2 and the start-time checks (FORMA-112) and the removals (FORMA-110) below are the alpha's gates. The per-build size report with route classes (FORMA-190) and the restated N2 ceiling (L-55: 25,500 B gzip per route) are pending before the rc. See the root CHANGELOG for the set and the pending gates.

### Verified production workers — FORMA-111

- Production workers use finalized immutable manifest metadata and full SHA-384,
  including lazy chunks. Cache hits and network responses are verified before
  serving; corrupt entries are refetched without HTTP-cache reuse. Verification
  failures cannot fall back to unchecked bytes. Storage failures still permit a
  verified network response.
- On-demand is the sole production policy and the default. `precache` fails
  configuration validation; historical fixtures remain preserved. Per-app waiting,
  retirement patterns and the exact development worker bytes remain unchanged.


### Earlier unreleased entries, also in this alpha

### Changed — FORMA-112

- Manifest 2 records the numeric writer, application, route modes, aliases and filename-keyed immutable/SHA-384 metadata. The final deployment identity remains FORMA-186 and integrity enforcement remains FORMA-111.
- Before output writes, validate the nearest Cargo.lock against the manifest/SSR writers and any installed optional compiler against the build. Recheck watched locks; a failed browser rebuild retains the last valid outputs.
- Require a valid app or already-valid nearest Cargo package name (BUILD-815). Report multiple physical core copies in production (BUILD-816), including equal versions; symlink aliases of one copy remain quiet. Refuse missing declared output (BUILD-817). Existing raw-lint810–814 meanings stay unchanged.
- Replace the unnamed-worker BUILD-802 bridge and missing-compiler SSR fallback with early errors. Browser builds still do not require the optional compiler. See the compatibility guide for checked server worker startup.

### Removed — FORMA-110

- Removed the `wasm` configuration key, `wasm-pack` invocation, walker artifact copying and `manifest.wasm`; retired their `BUILD-803`/`BUILD-804` deprecations. Native Rust rendering and browser island updates remain supported.
- Added `BUILD-808`: module/function `"use server"` directives fail regardless of strict mode, including imported modules, separate SSR entries and watch rebuilds. Initial rejection preserves previous output; comments and ordinary string values remain valid. The optional diagnostics report includes the source position and Rust-route migration.


### Changed

- FORMA-117: CSS builds require a locally installed `@tailwindcss/cli`; a missing CLI fails before replacing output and never falls back to fetching `npx`.

- **A production build prints its own summary, under `outputDir`** (A2 audit
  F3, FORMA-180). 0.3.1's bundling pass ran esbuild at `logLevel: 'info'`
  with the staging directory as its `outdir`, so its summary named
  `.dist.forma-staging-<pid>-<hex>/home.js`, a path nothing reads. The pass
  now runs at `logLevel: 'warning'`, and once the files have their hashed
  names the build prints one line per bundle from esbuild's metafile, as the
  manifest names it (`dist/home.<hash>.js  12.3kb`), before `N assets
  hashed`. esbuild's warnings and errors print as before. Watch mode writes
  in place and keeps esbuild's summary. A script that parses the output
  should be checked against it.

## [0.3.1] - 2026-10-14

Release A2, the bridge to 3.0.0: additive, with deprecations. Released with
`@getforma/compiler` 0.3.7, which strict mode needs (the peer range stays
`^0.3.0`: without strict mode an older compiler is used as before).

### Upgrading from 0.3.0: what an application may meet

- **The default build fails on nothing it passed before; its console output
  changes.** Strict mode is opt-in (`strict: true` or `FORMA_STRICT=1`).
  Without it, what a build prints differs in three ways: each `IR:` line
  carries a code and a position, and `BUILD-303` adds a line for a
  `createList` over a plain read of a signal initialised with literal rows
  (compiler 0.3.7); the deprecated paths add `BUILD-802` to `BUILD-804`
  lines (below); and esbuild's summary names the staging directory the build
  writes into (`.dist.forma-staging-<pid>-<hex>/home.js`), not `dist/`. A
  script that parses the output should be checked against it.
- **A production build replaces `outputDir` whole,** by renaming a staging
  directory beside it (`.<name>.forma-staging-<pid>-<hex>`) into place, so a
  failed build leaves the previous output untouched. A process holding the
  old directory open, or watching it by inode, sees a new directory; an
  `outputDir` that is a mount point is filled in place, with a warning.
- **Warnings for the deprecated paths,** once per `build()` call, on the
  console and in `BuildResult.warnings`: `BUILD-802` for `serviceWorker`
  without `app`, `BUILD-803` for the `wasm` key, `BUILD-804` when the
  wasm-pack step runs.
- **Watch mode is a development build:** it resolves the `development` export
  condition and defines `process.env.NODE_ENV` as `"development"`, so core
  2.1.0's development warnings appear in watch builds. Watch builds with
  `ssr: true` name each page's module in the dev manifest, so forma-server
  renders the page (Phase 2) as in production, and they replace
  `manifest.json` and `sw.js` by rename.
- **`previewFrame: true` is opt-in** (FORMA-175). With it on, the build copies
  the frame runtime of the `@getforma/core` the bundles import (2.1.0 or
  later) into the output as `forma-runtime.<hash>.js` for forma-server's
  preview frame, and fails, strict or not, before writing anything, with
  `BUILD-805` (that core has no frame runtime, or no core is found),
  `BUILD-806` (a runtime forma-server could not inline) or `BUILD-807` (the
  bundles import two cores whose runtimes differ). Off, the output is what
  it was without the setting (`tests/preview-frame.test.ts` > "with
  previewFrame off or unset the output is byte-identical, names no runtime,
  and reads no frame runtime").
- **A new bin, `forma-raw-lint`,** for an application's CI: 24 raw-entry
  exits, among them core 2.1.0's `mountMarkup` and a mount handle's `update`
  given a string (#27, the A2 audit's S2). `build()` and the package's exports
  are unchanged.

### Added
- **`previewFrame: true` copies the preview-frame runtime of the `@getforma/core` the bundles import into the output as `forma-runtime.js` (FORMA-175; DR-14 tier (c), DR-26, L-27, L-44).** forma-server's preview frame (`PageResponse::frame`, FORMA-125) inlines core's frame runtime (FORMA-128) and allows it by its SHA-256 hash; `PreviewFrame::load` reads it at start from the manifest's `assets["forma-runtime.js"]`, and until a build writes it the frame refuses to start (FRAME-101). Off by default; off (or `false`), nothing is read and the output is byte-identical to a build without the setting.
  - **Which core: the one the bundles import.** Before anything is written, each entry is bundled in memory (nothing written) with the bundles' own esbuild options, and every file it loads is mapped to its package, a core being a directory whose package.json is named `@getforma/core`. So the copied core is the bundles', however they reach it: `formaAlias`, whose target esbuild resolves from the working directory (a build run from a monorepo's root takes the root's core, as its bundles do); tsconfig `paths` to a vendored copy; a linked or pnpm-installed core, by its real path. When the bundles import no core, the one installed where the build runs (the working directory) is copied. The entries must bundle at start, in watch mode too.
  - **What it copies:** that core's `dist/formajs-frame.global.js` (core 2.1.0 and later), never its `dist/forma-runtime.js`, the CDN alias of the auto-mounting runtime that shares the target's name. The bytes are copied unchanged (no minify, no transform, no line endings rewritten), so the hash forma-server computes is the hash of core's file. A production build hashes it with the other assets as `forma-runtime.<hash>.js` and names it under `assets["forma-runtime.js"]`; it is inlined, never fetched, so it gets no `.br` or `.gz` copy, no route loads it, and the on-demand worker's immutable list leaves it out. Watch mode writes it as `forma-runtime.js`, named as itself in the dev manifest.
  - **Coded refusals, before anything is written** (the previous output stays as it was, in watch mode too), with or without strict mode: `BUILD-805` when the core the bundles import has no frame runtime (older than 2.1.0) or no core is found, naming its version, directory and the entries that import it, never falling back to another core; `BUILD-806` when the runtime is empty, not UTF-8, or contains `</script` or `<!--` (in any ASCII case), a carriage return or a NUL, which forma-server refuses with FRAME-103, at the file, line and column; `BUILD-807` when the bundles import more than one core and their frame runtimes differ (entries from two packages with their own cores, a library bundling its own), naming each core and its entries, rather than pick one; one version installed twice, with the same runtime, is one core. The error (`FormaPreviewFrameError`) carries the diagnostic in `error.diagnostics`, and a `diagnosticsJson` report, when asked for, holds it alone. A `previewFrame` that is not a boolean, and an entry whose `outfile` is `forma-runtime.js` in any case (`Forma-Runtime.js` is the same file on macOS and Windows) while it is on, are config errors.
  - Tests: `tests/preview-frame.test.ts` (30) > "copies core's dist/formajs-frame.global.js unchanged as a hashed forma-runtime.<hash>.js and names it in the manifest's assets", "the runtime is inlined, never fetched: no compressed copies, and no entry in the on-demand worker's immutable list", "with previewFrame off or unset the output is byte-identical, names no runtime, and reads no frame runtime", "BUILD-805: a core without the frame runtime (older than 2.1.0) fails the build, naming its version, and leaves the previous output as it was", "BUILD-805: the bundles import no core, and none is installed where the build runs", "when the bundles import no core, it copies the core installed where the build runs", "BUILD-806: a runtime with %s fails the build with its code, before anything is written" (9: `</script`, in any case, `<!--`, CRLF, a lone CR, a NUL, nothing, only whitespace, not UTF-8), "BUILD-806 names the line and column of what it refuses", "a refused runtime is the JSON report's one diagnostic, so a report from an earlier build is not left standing", "refuses a previewFrame that is not a boolean, and an entry that takes forma-runtime.js in any case, before anything is written", "watch mode writes it as forma-runtime.js, unchanged, and the dev manifest names it, with and without code splitting", "watch mode refuses a runtime it cannot inline, with its code, and leaves the previous output as it was", "BUILD-805, BUILD-806 and BUILD-807 carry the catalogue's why and fix"; and review-FORMA-175's scenarios, each comparing the core the frame copied with the cores the bundles contain: "an application in a monorepo whose root has another core: the application's, as its bundle", "formaAlias resolved from the working directory, as esbuild resolves it: from the monorepo's root, the root's core" (a build in a child process per working directory), "hoisted: the root's core only", "a linked core (npm link, workspaces): the link's target, as its bundle", "tsconfig paths to a vendored core: the vendored core, as its bundle", "BUILD-807: entries from two packages with cores whose runtimes differ fail the build, naming each core and its entries", "one version installed twice, with the same runtime, is one core to the frame: the build copies it", "BUILD-807: a library that bundles its own older core (a pnpm layout), naming the core without a frame runtime", "BUILD-805: an old core next to the entry is refused, never another core in a parent directory". End to end, `e2e/frame/frame.spec.ts` (the CI `e2e` job): core packed from formajs and installed from its tarball into a fixture application whose lockfile pins core's dependencies, the application built with the setting and without it, a forma-server application that embeds the output and calls `PreviewFrame::load` on it, and Chromium mounting a module in the frame under its hash-only policy; off is FRAME-101, a tampered runtime BUILD-806 and FRAME-103.
- **`forma-raw-lint`, the raw-entry allowlist lint for an application's CI (FORMA-126; v2's SR8, M8, DR-19, L-37).** A new bin, the package's first (`"bin": { "forma-raw-lint": "dist/raw-lint-cli.js" }`, built from its own entry; `build()` and the package's exports are unchanged; adding the bin left `dist/index.js` byte-identical to the build before it, in #23). `npx forma-raw-lint src crates` finds every use of INV1's and INV2's exits in TypeScript, JavaScript, Rust and HTML and fails on any that `forma-raw-allowlist.json` does not list with an owner and an end date, and on any entry past its end date.
  - **The exits it finds** (24; `--exits` lists them): `trustedHtml` (called, renamed, on core's namespace or `FormaRuntime`, referenced, exported under another name); the string forms the A2 bridge still accepts, `dangerouslySetInnerHTML` (every `__html` key, wherever written) and `setHTMLUnsafe`, `template`, `templateMany`, `reconcile`, core 2.1.0's `mountMarkup` and a mount handle's `update` (`MountHandle.update`; the A2 audit's S2: on a name assigned the handle by `=`, `??=`, `||=` or a ternary arm, by dot or bracket, chained on the call, or destructured as `update` or under another name; by name, file-wide) and `srcdoc` given a value not traced to `trustedHtml()`, through string, computed and `const` keys, `Reflect.set`, `Object.defineProperty`, and core's namespace destructured, aliased or by bracket; a sink re-exported from core, and `core-reexport` for `export * from` core; `h('script')`, JSX `<script>` included; in markup, the HTML runtime's `data-bind:srcdoc` and a list row's `srcdoc="…{item…"` (character references and string escapes decoded), and core's Trusted Types registry key; in Rust, `RawHtml::trusted` (qualified, `<RawHtml>::trusted`, `Self::trusted` in an `impl` for it, or through an alias from any file), `RawHtml` under another name (`use … as`, `type … =`, any `= RawHtml`), `r#html`, a `body_prefix` not traced to a `RawHtml`, `config_json`, the deprecated `config_script` (each also when written through an `Option` method or `&mut`), `into_parts_unchecked`, `with_module_preloads`, `with_head_link` and `relax_trusted_types`. A typed use is one raw entry, its constructor.
  - **Trust is lexical:** a TypeScript name is trusted markup only where its nearest binding is a `const` bound to `trustedHtml()`; a Rust name holds a `RawHtml` only where its last binding in scope makes or declares one, and `self.x` only for a field the `impl`'s own struct declares `RawHtml`. Any shadowing binding undoes it.
  - **The allowlist**, version 1 JSON: entries of `path`, `line` or `symbol` (the innermost named function, method, class, `impl` or module, as the lint prints it), `exit`, `owner`, `until` (the last valid day, UTC, at most a year after the run), `reason` and an optional `count` (default 1: a second use in the same symbol is not listed until the count says so, and slack in a count is a note). An unknown or missing field, an unknown exit, an impossible date or an `until` more than a year out stops the run.
  - **Coded findings in the catalogue's BUILD-8xx family** (`docs/DIAGNOSTICS.md`): `BUILD-810` a raw entry not on the allowlist, `BUILD-811` an entry past its end date, `BUILD-812` an allowlist the lint cannot use, `BUILD-813` an entry listing fewer uses than it says (a note), `BUILD-814` a source file or path it cannot read or parse, a link that leads nowhere or loops included (fails closed). Exit codes: 0 pass, 1 on 810, 811 or 814, 2 on 812 or a usage error. `--json` prints, and `--report <file>` writes, `{ version: 1, today, allowlist, files, rawEntries, diagnostics, exitCode }`; `rawEntries` is the inventory an allowlist starts from.
  - **How it reads:** esbuild parses TypeScript and JavaScript (a `.js` file is also tried as JSX and TypeScript) and the lint reads its output, types erased, JSX as `h()` calls, comments gone, positions mapped back through the source map; Rust is a token scan that knows Rust's lexical grammar and pairs brackets; HTML is read in one pass, comments only in text, inline scripts as JavaScript and other script types as markup. Skips and `--exclude` come before anything is read; links are followed, loops cut. No dependency beyond esbuild. What it misses is listed in the README (a namespace reached in a `.then` callback, provenance across files, names built at run time, props from parsed data, macro-assembled Rust names, struct update, a mount handle the file does not hold under a plain name).
  - Tests: `tests/raw-lint.test.ts` (44) > "SR8: a seeded body_prefix outside the allowlist fails, and so does an entry past its end date", "a near miss passes: a comment, a string literal mentioning trustedHtml, a variable named rawHtml", "TypeScript exits: each fails unlisted, passes listed, fails expired" (11), "markup exits: …" (3), "Rust exits: …" (10), each over `tests/fixtures/raw-lint/<exit>/` (fail files with `expect:` markers, the review's bypass corpus among them, and near misses), unlisted, listed by line, listed by symbol, until today, and expired; "BUILD-812: an allowlist the lint cannot use stops the run with exit code 2, naming the entry and the field", "an entry lists at most its count (default 1): the rest are not on the allowlist", "BUILD-813: an entry that lists nothing is a note, and the run passes", "BUILD-813: an entry that lists fewer uses than its count is a note, so counts stay tight", "BUILD-811: an entry past its end date fails even when it lists nothing", "matches paths written with \\ or a leading ./, relative to the allowlist's directory", "BUILD-814: a file esbuild cannot parse fails the run at its line, and so does an inline script", "reads TypeScript in a .js file and JSX in a .js file rather than failing them", "walks directories, skipping node_modules, target and dot-directories, and leaves out what --exclude matches", "a dangling symbolic link or a loop never crashes: skips and --exclude come first, and what cannot be read is a BUILD-814", "refuses a path that does not exist, a file it does not read, and a bad date", "positions are the author's: lines and columns through JSX, template literals and HTML", "a CRLF source reports the lines and columns an LF one does", "the command: exit codes, text and JSON", "is the package's bin, built from its own entry", "the compiler catalogue and docs/DIAGNOSTICS.md carry BUILD-810 to BUILD-814 as the lint reports them", "the README lists every exit the lint knows". CI runs `scripts/test-raw-lint-bin.mjs` after the build on every runner: the packed tarball, installed with esbuild at the lockfile's version into a scratch application, fails a seeded `body_prefix` (1), passes it listed (0), fails it past its end date (1), and exits 2 on a usage error, through npm's `.cmd` shim on Windows.
- **Strict mode, the SSR diagnostics report, and `result.diagnostics` (FORMA-119; DR-1 migration step 1, N12, S6).** With `@getforma/compiler` 0.3.7, every construct a page's module cannot represent is a coded diagnostic (`docs/DIAGNOSTICS.md`). The build gathers them from every page and returns them as `result.diagnostics` (`code`, `severity`, `page`, `file`, `line`, `column`, `message`, `why`, `fix`, and for `BUILD-403` the `chain`), in the config's entry order.
  - **`strict: true`, or `FORMA_STRICT=1` in the environment when the config leaves `strict` unset,** fails the build on every diagnostic but a note, after every page is compiled, with all of them at once (`FormaStrictBuildError`, its `diagnostics` attached, each as `file:line:column  CODE  message` with its why and fix). A failed build leaves the previous output as it was. `strict: false` ignores the variable, and a value of it other than `1`, `true`, `0`, `false` or empty is refused. `build()` reads no command-line flag, as for `ssr` and `watch`: a build script maps its own `--strict` to the config (the templates do from create-app 0.6.2, FORMA-133). In watch mode a page with an error keeps its last good module and logs its first error.
  - **The default stays a warning:** without strict mode every build behaves as it did, the only difference in its output being the code and position in each `IR:` line.
  - **A compiler that predates coded diagnostics is refused in strict mode** (`strict mode (strict: true or FORMA_STRICT=1) needs @getforma/compiler 0.3.7 or later`) rather than passing pages it never checked; without it, it is used as before.
  - **`diagnosticsJson: '<path>'`** writes `{ version, strict, diagnostics }` to that path, also when strict mode fails the build. The path must be outside `outputDir` (the build replaces it whole and serves it); one inside is refused before anything is written, inside as the filesystem sees it: through real paths (a symlink or junction into `outputDir` is inside), case-insensitively where the filesystem ignores case, and with `..` only as a whole segment (`dist/..diag.json` is inside). `version` is 1; a field may be added without changing it, and renaming or removing one, or changing what one means, increments it.
  - **SSR without the compiler is `BUILD-801`:** its warning carries the code (`Warning: BUILD-801 @getforma/compiler not available for SSR. Skipping IR emission.`) and strict mode fails on it. **`serviceWorker` without `app` (`BUILD-802`, FORMA-130), `wasm` in the config (`BUILD-803`) and the wasm-pack step (`BUILD-804`, FORMA-131)** join the report as notes strict mode does not fail on: the old paths keep working in A2, so a build that still sets `wasm` passes in strict mode. The WASM step now runs before the report is written, so the report names `BUILD-804` when it ran.
  - Tests: `tests/strict.test.ts` > "S6: an unrepresentable construct fails the strict build with its code, file and line", "without --strict the same build succeeds, prints its lines as before, and returns the diagnostics", "reports BUILD-802 (serviceWorker without app) as a note --strict does not fail on", "passes a clean build, and never fails on a note", "pins its keys: the report, and each diagnostic", "refuses a JSON report path inside outputDir, before anything is written", "is written on request, also when --strict fails the build", "takes strict from the config, else from FORMA_STRICT, and reads no command-line flag", "applies FORMA_STRICT=1 to a build whose config does not set it", "ignores a --strict on the command line of the process that calls build()", "keeps a page with an error unpublished, says why, and publishes it once fixed"; `tests/strict-compiler.test.ts` > "reports SSR without @getforma/compiler with its code, and fails it under --strict", "is refused under --strict, and used as before without it".
- **Per-application, per-build service-worker caches with a waiting upgrade:
  `BuildConfig.app`** (FORMA-130, the build half; DR-25, SR28). Set it to the
  string the server passes to forma-server 0.2.2's
  `sw::ServiceWorker::for_app`. The production worker, in either mode, then
  names its cache `forma:<app>:<build>` (the build hash's first 12 hex), deletes
  on activation only Forma's v1 names
  (`^forma-(?:dev|[0-9a-f]{12})(?:-on-demand-v1)?$`) and its own application's
  older caches, never another application's or anything else, and neither
  skips waiting nor claims pages: a new build's worker waits until no tab uses
  the previous one, which a reload alone does not end. An invalid name is a
  config error naming it. Without `app`, the workers are 0.3.0's, byte for
  byte; the development (watch) worker is unchanged either way. The contract is
  forma-server's (`forma_server::sw`); `tests/helpers/cache-vectors.ts` copies
  its shared vectors from forma PR 15 (`d859f03`, after its review added the near misses). Tests:
  `tests/service-worker.test.ts` > "per-application workers (FORMA-130)" (the
  vectors, the waiting upgrade, own-cache reads, 0.3.0's workers byte for byte
  against `tests/fixtures/workers-0.3.0/`, the development worker unchanged);
  `tests/build.test.ts` > "names the worker's cache per application and build,
  and gives it a waiting upgrade", "rejects an application name forma-server
  cannot take, naming it" (every name in `tests/helpers/app-name-vectors.ts`,
  the accepted and refused names copied from forma-server's tests so the two
  grammars stay one, the trailing-hyphen and one-character edges included; a
  refused value is printed escaped, as forma-server's `{:?}` does), "the
  generator refuses a name or a cache name outside the contract on its own";
  `browser-tests/per-application-upgrade.spec.ts`
  (SR28's lifecycle half in Chromium: two tabs, upgrade, rollback and
  upgrade, the new worker waiting while an old tab is open and after reloads,
  the old tab reading its build's asset from its own cache with the HTTP
  cache emptied and no request reaching the server, also while two instances
  alternate `/sw.js` over six update checks, an unrelated cache and a second
  application's cache surviving, v1's name retired).

### Deprecated

Each keeps working through 0.3.x, warns once per `build()` call, and goes in
3.0.0:

| Deprecated in 0.3.1 | Use instead (3.0.0's form) |
|---|---|
| `serviceWorker` without `app` (`BUILD-802`) | set `app` to the name the server passes to forma-server's `sw::ServiceWorker::for_app` |
| the `wasm` key (`BUILD-803`) and the wasm-pack step (`BUILD-804`) | none: islands re-render in the browser with `@getforma/core`'s `h()` |

- **`serviceWorker` without `app`** (BUILD-802; FORMA-130). The worker it
  writes is 0.3.0's: cache names every Forma application on the origin
  shares, and an immediate takeover of open tabs. The build now says so once
  per `build()` call, in watch mode and in production alike, on the console
  (`Warning: BUILD-802 ...`) and as an entry in `BuildResult.warnings`; set
  `app` to the name the server passes to forma-server's
  `sw::ServiceWorker::for_app`. From 3.0.0 a worker is written only for a
  named `app`. Nothing changes without `serviceWorker`, or with `app`. Test:
  `tests/build.test.ts` > "warns when serviceWorker is set without app, naming
  the 3.0.0 change, and is silent with app". The code is in the diagnostic
  catalogue (`docs/DIAGNOSTICS.md`, BUILD-8xx).
  The build's `app` and the server's `for_app` meet by convention: FORMA-168
  records `app` in the manifest so the server can check it.
- **The `wasm` key and the wasm-pack step** (BUILD-803, BUILD-804;
  FORMA-131, DR-23). Both go in 3.0.0 with the WASM walker: forma-ir's `wasm`
  feature and `@getforma/core/wasm` are deprecated in the same release, and
  islands re-render in the browser with `h()`. A config that sets `wasm` gets
  `Warning: BUILD-803 the wasm key is deprecated ...` once per `build()` call,
  in watch mode and in production alike, on the console and in
  `BuildResult.warnings`, as BUILD-802 is. When the wasm-pack step runs (a
  production build with `wasm-pack` on `PATH`), it says
  `Warning: BUILD-804 the wasm-pack step is deprecated ...` as it starts, and
  that build's `BuildResult.warnings` lists it. Nothing else changes: the
  step still runs, and the manifest's `wasm` entry and the worker still name
  its outputs. `BuildConfig.wasm` and `AssetManifest.wasm` are `@deprecated`
  in the types. Tests: `tests/wasm-deprecation.test.ts` > "a config that sets
  wasm warns BUILD-803 once per build, naming 3.0.0", "the wasm-pack step
  warns BUILD-804 when it runs, and still ships the walker" and "a config
  without wasm warns neither". Both codes are in the catalogue
  (`docs/DIAGNOSTICS.md`, BUILD-8xx), with BUILD-802.

### Changed
- **Watch mode is a development build: it resolves each package's `development` export condition (FORMA-169; L-18's A2 bridge).** `@getforma/core` points that condition at a build of every entry that keeps its development warnings (hydration mismatches, dropped props, raw-HTML sinks, the `FORMA_W_DEPRECATED_` codes), which an application built from npm never saw before: every published file of core folds them away, and the build passed esbuild no conditions. Watch mode now passes `conditions: ['development', 'module']`: `module` because esbuild adds it by itself only while no custom conditions are set, so the list is what esbuild would have used plus `development` (it still adds `browser`, `import` or `require`, and `default` itself). It also defines `process.env.NODE_ENV` as `"development"`, which esbuild already did for watch mode's unminified browser build; stating it keeps it so whatever the minify setting. A production build passes neither and its options are unchanged, so it resolves the same files (`tests/development-condition.test.ts` > "a production build resolves the production files, with module and browser, as it did"). When this merged, an application built from the packed core and this build was byte-identical to the same application built from core and build `main`; that was checked by hand, and no test repeats it. A core without the condition (2.0.x) resolves as before in both modes. Tests: `tests/development-condition.test.ts` > "watch mode resolves the development condition and keeps module and browser, with and without code splitting" (fails with `conditions: ['development']` alone: the module package resolves to its `default`), "a production build resolves the production files, with module and browser, as it did".
- **Watch builds with `ssr: true` now give Phase 2 rendering in development.** Without `codeSplitting` (the default) the dev manifest named no `.ir`, so `forma-server` rendered each page client-side (Phase 1); it now names each page's module, and the server renders the page as production does. `forma-server` loads the modules when the application starts, so until it restarts it serves the module it loaded, under the rebuilt bundle: restart it on a change under `outputDir`. FORMA-166 tracks the server half.
- **Release and CI install with `npm ci` (DR-32, FORMA-010; the package is unchanged).** `release.yml`, `ci.yml` and `compat.yml` install exactly what `package-lock.json` records instead of running `npm install`; `compat.yml` still installs the newest `@getforma/core` on top, deliberately. Each `uses:` names the commit its tag or branch pointed to on 2026-10-14, with the ref in a comment, and every CI job declares `contents: read`; `release.yml` keeps its workflow-level `contents: read` and `id-token: write`.
- **Only the release's publish job can mint the publish credential (SR43, L-34, L-42, FORMA-134; the package is unchanged).** `release.yml` splits into `test`, `pack` and `publish`. Tests and builds run in jobs without `id-token: write`; `pack` restores no cache, packs the tagged package with `npm pack --ignore-scripts` and records its SHA-256; `publish`, the only job holding `id-token: write`, restores no cache and installs nothing, checks the downloaded tarball against that record (whose own hash travels as a job output) and runs `npm publish <tarball> --provenance --access public --ignore-scripts`. A `build-v*` release now also runs the compiler's suite, as CI does. The tags stay the only trigger. CI's new `release-workflow` job runs actionlint (binary checked against a pinned SHA-256), `scripts/check-release-workflow.rb --self-test` and `scripts/test-release-artifacts.sh`. The lint also refuses a publish job that could go on after a failed check (`continue-on-error`, an `if:` on a step up to the publish, `always()`, `failure()` or `cancelled()` in the job's `if`, a check line that can swallow its failure, a shell without errexit), `container:` or `services:` on the publish or pack job, and a checkout of another repository or ref; every rule has a seed in `--self-test`, which fails if one does not. The artefact test flips a byte instead of writing one that may already be there. `pack`'s setup-node sets `package-manager-cache: false`, so a move to setup-node v5 keeps its cache off.
- **CI installs Chromium in two bounded steps (FORMA-179; the package is unchanged).** The `e2e` job installs Chromium's system packages, then the browser, each restored from a cache keyed on the Playwright version (the packages' also on the runner image) and each cut at a bound with one retry, where `npx playwright install chromium --with-deps` had only the job's timeout: a slow apt mirror once held formajs's WebKit install past its job's. CONTRIBUTING says which skipped checks are by design.
- **The release's artefact upload can be re-run (A2 audit S7, FORMA-179; the package is unchanged).** The release's `pack` job uploads `release-packed` with `overwrite: true`, so re-running all jobs after a failure replaces the earlier attempt's artefact instead of failing on its name (A2 audit S7); `publish` still checks every file against the record whose hash `pack` passes as a job output. The SR43 lint's new rule K4 requires it, with two seeds in `--self-test`.

### Fixed
- **Watch mode keeps server-rendered pages' FMIR modules current (N7, L-31).** Watch mode rebuilt the bundles but, without `codeSplitting`, wrote no `.ir` at all and the dev manifest named none, so a page the server renders never changed on an incremental rebuild (v1 6.4). With `codeSplitting`, every page's module was re-emitted on every browser rebuild, written in place, and never re-emitted for an edit to an SSR entry the browser bundle does not import. Now each server-rendered page gets its own esbuild watcher over its SSR entry (`ssrEntryPoints`, else the browser entry; packages external, nothing written), so an edit re-runs the compiler for exactly the pages whose module graph it touches. The module is published as `<page>.ir` by rename, only when its bytes changed, and the dev manifest names it in the route's `ir`. A page with an esbuild error (a syntax error, an import that does not resolve) keeps its last good module and logs the first error; a compiler emission failure writes the compiler's placeholder module, as a production build does. A module that cannot be published (a file Windows will not release, a full disk) is logged with its page; the page watchers print nothing through esbuild, so this was silent. Each rewrite logs its time (`IR rewritten: home.ir in 36 ms`); those times join the per-build report when it exists (DR-34, FORMA-118). Measured on an Apple M1 Pro, Node 22, 20 pages, 20 edits to a component one page renders: from the file write to the new `.ir` on disk p50 63 ms and max 200 ms without code splitting, p50 40 ms and max 144 ms with it; the other 19 pages were not re-emitted. The server must reread the module: `forma-server` loads modules at startup, so restart it on a change under `outputDir` (see the README). Tests: `tests/watch-ir.test.ts` > "rewrites a page's .ir when a component it renders changes, and no other page's" (failed before this change: the dev manifest named no `.ir`) "rewrites a page's .ir when only its SSR entry changes, in a code-splitting build" (failed before this change: the module kept its first content) and "logs a page's module it could not publish, naming the page, and recovers".
- **A build that fails part way leaves the previous output exactly as it was (L-21).** The build emptied `outputDir` first and then wrote into it step by step, so a failure in a late step (a wasm-pack compile error, a Tailwind error, a disk-full write) left the last good build deleted and part of the new one in its place, and an application that embeds `outputDir` then shipped half a build. A production build now writes into a staging directory beside `outputDir` (`.<name>.forma-staging-<pid>-<hex>`, on the same filesystem) and swaps it in only when every step has succeeded; on failure the staging directory is removed and `outputDir` is untouched, byte for byte. The swap is two renames (no platform renames a directory over a non-empty one); if the second fails, the first is undone. On Windows a rename refused because another process holds a handle (EPERM, EACCES, EBUSY: a virus scanner, the indexer, an editor) is retried for up to 5 s before the build fails, with `outputDir` restored. An `outputDir` that is a mount point (EBUSY or EXDEV on the rename, such as a container volume) has its contents replaced in place instead, with a warning, since the build being swapped in is already complete; if that copy fails, the error says `outputDir` may be partial. Staging directories left by a killed build are removed by the next one, except a previous output: a build that stops between the swap's two renames (a Ctrl-C during a Windows retry) leaves no `outputDir` and the last good build beside it, so the next build first moves that back (the newest, if several) and says so. A swap that can neither move the new build in nor restore the previous one names where the previous one is, and the next build moves it back. Validation still runs before anything is written. Watch mode still writes in place. Tests: `tests/build.test.ts` > "leaves the previous build byte-identical when a build fails after writing files" (failed before this change: the output held the failed build's unhashed `app.js` and `main.css`), "a failed first build leaves no output directory and nothing beside it", "a successful build replaces the previous output whole"; `tests/output.test.ts` (the swap's failure paths, with an injected failing rename or copy), among them "puts back the previous output a build killed between its two renames left aside, the newest if several", "names where the previous output is when it cannot be put back either, and the next build puts it back" and "says the output may be partial when a mount point's copy fails".
- **Watch mode replaces `manifest.json` and `sw.js` by rename instead of rewriting them in place.** A reader between the truncate and the write saw an empty or partial file: with a code-splitting watch build of 41 entries, a reader polling `manifest.json` through 51 rebuilds failed to parse it 13 to 20 times per run before this change, and 0 times after. This was the intermittent failure of the test "updates the watched graph and removes obsolete chunks instead of accumulating them", which also now waits for the manifest state it asserts rather than reading once after a chunk appears on disk. Test: `tests/code-splitting.test.ts` > "replaces the watched manifest by rename, so a reader never sees half of it".

## [0.3.0] - 2026-10-14

Consolidated from the local, unpublished builds Ledger vendors as `0.2.1-ledger.1`, `0.2.2-ledger.1` and `0.2.2-ledger.2` (checkpoint `205b612`), plus the fixes made while preparing this release. None of those labels was published; the version is set at release.

### Changed
- **Config validation rejects two `entryPoints` that share an `outfile`.** A config that built under 0.2.0 now fails: both bundles were written to one file, and the route served whichever finished last.

### Fixed
- **Production workers delete and read only Forma caches.** Activation deleted every cache on the origin except the worker's own, including other applications', and lookups matched requests against all of them. The worker now reads only its own cache and deletes only caches named `forma-*` other than its own; caches named otherwise survive. Every worker mode still deletes all `forma-*` caches but its own, so Forma applications sharing an origin, which share that prefix, still delete each other's caches; per-application cache names are not part of this release. Content-hashed assets stay cache-first.
- **The default (precache) worker answers before it saves.** A fetched asset is returned at once and written to the cache in the background; a failed write, such as a quota error, is ignored, and when CacheStorage itself fails the worker answers from the network.
- **Development workers (watch mode) are network-only.** They bypass CacheStorage and the HTTP cache for stable asset URLs, take over from an old cache-first worker, and delete every `forma-*` cache, so rebuilt CSS and JavaScript appear on reload.
- Generated workers intercept only same-origin `GET` requests; cross-origin requests and writes pass through untouched.
- **A route without `css` (or `js`) fails with a message naming the route.** A JavaScript config, or TypeScript run without a type check, could omit either list, and validation threw `TypeError: mapping.css is not iterable`, naming neither the route nor the key. It now reports, for example, `routes['/'].css is missing: list the route's CSS base names, or [] for none`; a string in place of the list is reported as `not an array` rather than read letter by letter. Validation still runs before the output directory is touched.

### Added
- Opt-in `codeSplitting` builds one shared ESM graph, retains native dynamic imports, and preserves esbuild's linked content hashes. Chunks are compressed and included in the asset manifest without renaming their import targets.
- Routes expose static-only `modulepreload` dependencies and count those dependencies in byte budgets. Lazy chunks are excluded from initial preload and budget totals.
- `BuildEntry.ssr: false` keeps one entry browser-only in an otherwise SSR application. Split watch mode refreshes graph manifests and removes obsolete emitted chunks.
- Optional `serviceWorker: 'on-demand'` installs without downloading assets, so deferred tools remain deferred and installation does not compete with first paint. The option accepts only `'precache'` (the default) and `'on-demand'`; any other value is a config error naming it, for example `serviceWorker is 'ondemand': use 'precache' (the default) or 'on-demand'`.
- On-demand caching is restricted to exact content-hashed manifest JS/CSS/WASM URLs and successful, non-redirected immutable asset responses. Navigations, APIs, query URLs, private/no-store responses and unknown asset paths are excluded.
- CacheStorage and quota failures no longer turn a successful asset request into a failed page load in on-demand mode. Precache remains the default; watch mode remains network-only.
- Tests: generated-worker unit coverage (cache scoping, development takeover, on-demand eligibility, storage failures in both production modes); code-splitting builds (multi-entry singleton and dynamic import, linked invalidation, mixed SSR, server-inlined copies, watched graph, the on-demand allowlist); config validation for missing route lists, duplicate outfiles and the `serviceWorker` value; and a controlled-browser upgrade and rebuild regression, `npm run test:browser -w packages/build`.

## [0.2.0] - 2026-08-06

### Removed
- **Breaking: the generated island registry (`<page>.islands.js`) is gone.** It could not work in any configuration and every consumer had to delete it by hand. It was written *after* the esbuild pass, so it shipped unbundled with a bare `import { activateIslands } from '@getforma/core'` no browser can resolve; it imported the page component as `'../<entry>'` — a source path, relative to the *output* directory, that resolves from nowhere; and it mapped every island name to the page ROOT component, which is the clobber pattern the islands protocol exists to avoid. It was then hashed, brotli+gzip compressed and registered in `manifest.json`, so it reached production bundles as dead weight. The registry was redundant by construction as well as broken: the compiler only knows an island exists *because* the entry point already calls `activateIslands({ ... })` with the real components, so the user's own bundle registers exactly the right set. Nothing replaces it — delete any scrubbing step you added.
- **`<page>.islands.json` is no longer written** (from `@getforma/compiler`, whose SSR plugin emitted it). It was build metadata deposited in the *served* asset directory, its only consumer was the island registry above, and it was not hashed — so it lingered in `outputDir` and got embedded verbatim by asset-embedding servers. The island table it duplicated is inside the `.ir` binary, and `generateRealIr()` returns it to programmatic callers.

### Fixed
- **WASM builds work when `wasm-pack` is an npm shim on Windows.** The tool was spawned with `execFileSync` and no shell, which CreateProcess cannot use to run a `.cmd` — the same defect as the 0.1.9 tailwind/`npx` fix. The failure was silent: the ENOENT was caught by the same `catch` as the version probe and reported as "wasm-pack not found — skipping WASM build", so a Windows build quietly shipped no WASM.
- **A wasm-pack *compile* failure is no longer reported as "wasm-pack not found".** The version probe and the build are separate now: a missing tool still skips the step with a warning, while a build failure propagates. A run that reports success but produces no `forma_ir_bg.wasm` fails with the path it expected.

### Added
- **Config validation before the output directory is touched.** Two silent misconfigurations are now build errors: an `outfile` containing a path separator (esbuild wrote it into a subdirectory the hashing pass never reads, so the asset vanished from the manifest and its route 404'd in production), and a route naming a JS/CSS base that no entry produces (a typo that surfaced as a missing `<script>` on a deployed page). Validation runs *before* the clean, so a config error no longer destroys the previous build's output.

### Changed
- Test suite reassessed: the ten "exports X type" tests asserted fields of object literals they had just written — vitest strips types without checking them, so they passed with `build.ts` deleted. They are replaced by one two-sided export-surface test plus real coverage for `serverInlined`, budget warnings, SSR `.ir` wiring (single and multi-route), the WASM path, and config validation. 17 tests → 15, of which 15 can fail.

## [0.1.9] - 2026-08-05

### Fixed
- Tailwind CSS step no longer fails on Windows. `execFileSync('npx', ...)` cannot spawn the `npx.cmd` shim there — the build now resolves the locally installed `@tailwindcss/cli` and runs its entry script with the current Node executable (no shell on any platform, so paths with spaces are safe and nothing is exposed to shell injection). `npx` remains as a fallback for projects without a local install, spawned through a shell on Windows with quoted arguments.

### Added
- Functional test for the Tailwind CSS entry path (uses a fake locally installed `@tailwindcss/cli`, no network)

### Changed
- Optional `@getforma/compiler` peer range widened to `^0.1.0 || ^0.2.0`

## [0.1.5] - 2026-03-16

### Added
- 6 functional tests for the build pipeline (manifest structure, content hashing, compression, font copying, multi-entry, directory creation)
- Build failure cleanup — removes output directory if build fails and we created it

### Changed
- `@getforma/compiler` moved from `dependencies` to optional `peerDependencies` — non-SSR users no longer install Babel
- Added `engines: { node: ">=18" }` to package.json
- README route config examples fixed — routes expect base names without extension (`"app"` not `"app.js"`)

### Removed
- TODO comment from generated island registry code (was shipping in user output)

## [0.1.4] - 2026-03-16

### Changed
- Stack table in README uses Frontend/Backend/Full Framework split with links

## [0.1.3] - 2026-03-16

### Added
- README with full documentation

## [0.1.2] - 2026-03-15

### Fixed
- Build order in CI — compiler built before build package for DTS resolution
