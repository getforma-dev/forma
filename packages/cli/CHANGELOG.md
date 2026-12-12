# Changelog

## [Unreleased]

- Verify identifies redirects it did not follow, the server’s working directory, and the scope of a busy verification resource. When the only build script emits a browser shell for a server-rendered page, its repair step names the required SSR configuration. A dropped trailing URL space is identified at the skipped route.
- Rust and TypeScript availability messages identify usable toolchain repairs. Workspace members explain why their crate versions were not compared even before Cargo writes a lockfile.
- Info reports an overlapping registered Rust route pattern as unknown. Check and verify translate esbuild byte columns to source columns, including a first-line byte order mark. An unknown column is reported as 0.
- A stale Forma install gets the appropriate npm repair when the existing lock or the app’s declared range rules out the installed minor. Before recommending `npm ci`, Forma checks the resolved versions against the current declarations, with `npm-shrinkwrap.json` taking precedence.

- Bug bash round 13 (BB-218): forma agents (and --check) run by a CLI older than the @getforma/cli the package-lock.json
  gives, or than AGENTS.md's cli= stamp, refuses CLI-003 (stale install, next npm ci in admin/); nothing is rewritten older.

- Bug bash round 13 (BB-219): a path that names a location (a finding's file, its file:line in the text, info's
  pages[].entry) is the whole root-relative path, never cut at 300 characters; sentences keep their cap.

- Bug bash round 12 (BB-217): quoted project text leaves the renderer well-formed, a lone surrogate as U+FFFD; the
  --json writer and the MCP answers never write an unpaired \ud800-\udfff escape, so strict JSON readers take them.

- Bug bash round 12 (BB-216): where admin/package.json declares @babel/traverse itself, BUILD-611's npm line is npm's
  scoped override, which pins only the compiler's copy; the app's own dependency is no longer rewritten.

- Bug bash round 12 (BB-215): info asks main.rs about every route of a page, not only the first: rust_route is false
  when any is unserved (each named in the text and in rust_unrouted), unknown when one may be, true when all are. A cut
  of routes says how many of those it left out are unserved; the layout note follows the first route, as the rule does.

- Bug bash round 11 (DOC-29): recipes/browser-page section 5 says that after a refetch a row whose key stays the same
  keeps its old content unless createList gets `{ updateOnItemChange: 'rerender' }`, with the one-line form.

- Bug bash round 11 (BB-214): a TS2322 lacking name of the form on + an HTML or DOM event (onToggle, onDragStart)
  gets the line to keep the handler and declare it in admin/src/jsx.d.ts as a function, as recipes/form-post shows;
  only a name that is neither a standard attribute nor a handler is to be corrected or removed.

- Bug bash round 11 (BB-213): a skill copy is compared with the shipped skill with line ends folded, as AGENTS.md and
  CLAUDE.md are: a copy that differs only by CRLF is current and is not rewritten; any other difference stays CLI-009.

- Bug bash round 11 (BB-212): a server code in free text (a plain stderr line, another logger's line) fails bind only
  where the server did not listen, and pages only at ERROR level or where a page got no 200; else it is a warning.
  In check --log a line that shows no level keeps its severity, as bb-042 pins.

- Bug bash round 11 (BB-211): an app whose own Forma npm packages are at two minors gets the disagreement answer
  with or without crates: each side named, and the npm line that brings the off packages to the CLI's minor,
  never the install line of the CLI that is answering.

- Bug bash round 11 (BB-210): an install npm never finished (@getforma/core, build, compiler or typescript lacks
  a file its package.json names) is CLI-003, exit 3, naming the package and the file, before any layer runs;
  next npm ci where a package-lock.json stands, npm install where none does.

- Bug bash round 10 (DOC-28): a RENDER-601 whose message says 'owner reuse key requires' gets the key's rule
  first in its fix line (1 to 128 of A-Z a-z 0-9 - _ . :, never the route path), in check --log and verify full;
  recipes/add-layout gives the key's form.

- Bug bash round 10 (DOC-27): recipes/form-post's template line points a dashboard app to browser-page section 5.

- Bug bash round 10 (BB-209): forma mcp launched through an admin/node_modules that links to a folder in
  no app refuses CLI-015 naming the link, with a next line to replace it with a real install (none where
  the link is admin itself or the CLI alone, which an install does not mend).

- Bug bash round 10 (BB-208): a BIND or RENDER line whose props key holds a space (`["first name"]`)
  keeps its route, props path and both places, in the line and in a tracing `path=` field.

- Bug bash round 10 (BB-206): offline cargo (its offline-mode reminder, CARGO_NET_OFFLINE, net.offline)
  that cannot get a package Cargo.lock records is CLI-010, exit 3, with a line naming the setting and then
  the fetch line; a name the lock does not record stays the code's.

- Bug bash round 10 (BB-205): a TS2430 or TS2717 in @getforma/core's jsx.d.ts names the app's src/jsx.d.ts
  and the type every element's own fits, and check's next line sends no one to a file:line in node_modules;
  recipes/form-post says the same for max, min, value, type, name.

- Bug bash round 9 (DOC-26): recipes/testing says verify full sends a navigation route a plain GET and one
  with `Accept: application/vnd.forma.navigation+json` (both 200), with the two curl lines; add-layout points there.

- Bug bash round 9 (DOC-25): the rules block's native-router row says its pages hold no `browserOnly`
  island (BUILD-827); check's fix line for that BUILD-827 first says to keep widgets outside the group.

- Bug bash round 9 (BB-204): check reports an island that is not native (a browserOnly one) in a
  navigation owner as BUILD-827 at its declaration, as the build refuses it, read from the plugin's product.

- Bug bash round 9 (BB-203): verify full also locks the cargo target folder it builds into when that
  is not the app's target/ (CARGO_TARGET_DIR, build.target-dir); a second run there refuses CLI-013,
  naming the folder and what set it, and a folder it cannot write refuses CLI-019 naming that folder.
  A folder that cannot be made for another reason (a file, a missing root) is the app's lock alone,
  and cargo's own error speaks.

- Bug bash round 9 (BB-202): an esbuild finding's column, in check and verify, counts the
  characters of its line from 1, as TypeScript and lint findings do, not esbuild's UTF-8 bytes.

- Bug bash round 8 (DOC-24): recipes/testing says that verify full starts the server at
  the app root, as `cargo run` does, also when verify runs in admin/.

- Bug bash round 8 (DOC-23): check's fix line for BUILD-610 "unsupported pre-return expression
  or mutation" first says that code run in the browser on load goes in an element's `ref`.

- Bug bash round 8 (BB-201): `forma docs --search shared signal` searches "shared signal":
  the bare words after --search's value, up to the next flag, are more words of the query.

- Bug bash round 8 (BB-200): Forma packages installed below the minor that the npm folder's
  package-lock.json gives are a stale install: CLI-001's next line is `npm ci`, with no upgrade line.

- Bug bash round 8 (BB-199): a cargo workspace member with no Cargo.lock of its own, below a
  workspace that has one, gets info's line that the crate versions were not compared.

- Bug bash round 8 (BB-198): `forma mcp` serves the app its launch path names, even where admin/node_modules
  is a link to another checkout's, and says once on stderr where its node_modules come from.

- Bug bash round 8 (BB-197): the jsx.d.ts fix line of a TS2322 is for a standard HTML or SVG
  attribute only (capture included); any other name (key, defaultValue, a misspelling) is to be corrected
  or removed. A camelCase SVG name (vectorEffect) gets the line with SVG's spelling (vector-effect).

- Bug bash round 7 (DOC-22): recipes/browser-page registers a new page in the
  dashboard's `PALETTE_ITEMS` too (what Cmd+K finds).

- Bug bash round 7 (DOC-21): recipes/add-layout says that NavigationBranch::new takes
  `uri.path()`, never the query (RENDER-601), and that Axum's `Query` reads it.

- Bug bash round 7 (DOC-20): recipes/form-post says what to do with an attribute
  Forma 3.2's JSX types lack: the camelCase spelling, or a declaration in admin/src/jsx.d.ts.

- Bug bash round 7 (DOC-19): the AGENTS.md block's docs heading names
  `forma docs --search <words>`.

- Bug bash round 7 (DOC-18): recipes/add-prop-field shows text with formatting
  (Markdown) on an SSR page: parsed in Rust into typed rows, nested createList and createShow.

- Bug bash round 7 (DOC-17): the README and recipes/testing say that check's types
  layer needs TypeScript 5 or 6: with TypeScript 7, which has no JavaScript API, it is n/a.

- Bug bash round 7: with TypeScript 7 installed, the types layer's n/a line says
  it has no JavaScript API and that TypeScript 5 or 6 has; a TS2322 for an
  attribute Forma 3.2's JSX types lack gets a fix line that names jsx.d.ts.

- Bug bash round 7 (BB-196): `forma agents` counts a CLI installed above admin/
  as installed, and in a workspace that hoists Forma gives the version gate's
  own line (or none), never `npm ci`.

- Bug bash round 7 (BB-195): in a hoisted workspace where admin/ depends on a
  package of that workspace, CLI-003 names it and gives no `npm install
  --no-workspaces`, which would look for it in the registry.

- Bug bash round 7 (BB-194): run in an admin/ that is a link, forma takes the
  folder whose admin/ it is as the app root; with two such folders, verify full
  is CLI-003, never done. In such a layout admin/'s files are outside that root
  by real path, so `forma check` reads none of them, from either folder, and
  says so; before, check run in the linked folder took it as a TypeScript-only
  app and ran its compiler, lint and types layers there.

- Bug bash round 7 (BB-193): when the binary cargo reused was built in another
  folder, `forma verify` also cleans every crate of the build inside the app
  root (a path crate at any depth, with no embed or [workspace] table); a
  crate that `cargo vendor` copied into the root is the registry's, and is not
  cleaned. When target/ itself was built in another folder (its dep-info,
  before cargo runs), each crate inside the root whose build there names that
  folder is cleaned too, not only the app crate and the embed crates.

- Bug bash round 7 (BB-192): `forma docs --search` with two words or more, where
  no line holds them as typed, finds the sections that hold every word
  (`tailwind css`); a query with hits today keeps them.

- Bug bash round 7 (BB-191): recipes/deploy says where each template's address is
  set: dashboard's `FORMA_HOST`, and the bind line of minimal and native-router,
  with a sample that keeps loopback the default; a failed Rust advisory's fix.

- Bug bash round 7 (BB-190): a word shaped like a server code that Forma does
  not define (`LOAD-301`), in an app's own line, is a warning at most: it no
  longer fails bind in `verify full` or exits 2 in `check --log`.

- Bug bash round 7 (BB-189): when cargo names only other packages as needing a
  newer Rust, CLI-003 says a crate the app uses asks for it, without quoting the
  app's rust-version.

- Bug bash round 7 (BB-188): a linker, Xcode's tools or a program cargo could
  not find is CLI-003, exit 3, naming what to install; before, VERIFY-002, exit 2.

- Bug bash round 7 (BB-187): `rustup target add`, and raising a channel pinned
  in a rust-toolchain file, are given only when rustup is on the PATH cargo
  runs with; without it the next line is to install Rust with rustup (naming
  the target). `rustup update` keeps its line.

- Bug bash round 7 (BB-186): a Rust target that is not installed is CLI-003,
  exit 3, next `rustup target add`; its E0463 copies are left out.

- Bug bash round 7 (BB-185): a logger's next field after an absolute path
  (`route=/company/about ir_file=about.ir`) is no part of it, so the route is
  shown as printed.

- Bug bash round 7 (BB-184): `forma check` reports CHECK-001 where a browser
  page's module imports a file esbuild has no loader for (`.svg`), in esbuild's
  words, as the build fails on it.

- Bug bash round 7 (BB-183): `forma info` says a page's route is unknown in
  main.rs, not "not in main.rs", where a parameter or catch-all route
  (`/docs/{page}`, `/{*path}`) may serve it.

- Bug bash round 7 (BB-182): a navigation owner `main.rs` does not route, in a
  group with no outlet in the built manifest, is the layout: `verify full` does
  not request it and `forma info` says layout (not a route).

- Bug bash round 7 (BB-181): `check --log` reads a log collector's one-line JSON
  record (Docker's, journald's) as the server lines its values hold, so a
  finding keeps both places and a wrapped tracing ERROR line is a finding.

- Bug bash round 7 (BB-180): on a Node older than 22 that cannot load the CLI,
  the launcher says Node.js 22 or later is needed, not `npm ci`.

- Bug bash round 7 (BB-179): after a MANIFEST code, `verify full`'s next line
  points at `admin/build.ts`, not at the rebuild the run has just done.

- Bug bash round 7 (BB-178): a browser route with no script beside a
  server-rendered page no route carries is CLI-007, next `routes` in `build.ts`.

- Bug bash round 7 (BB-177): `forma check` shows none of the text of a file
  outside the app root that esbuild or TypeScript quoted (a link, an `extends`):
  the finding keeps its code and place, with forma's own message.

- Bug bash round 7 (BB-176): `forma agents --client codex --skill` copies the
  skill to `.agents/skills/forma-stack/`, where Codex reads a repository's skills.

- Bug bash round 6 (BB-175): an app named like a Forma crate is not refused with
  CLI-001 for its own version in `Cargo.lock`, and `forma new` refuses such a
  name.

- Bug bash round 6 (BB-174): CLI-001's line that says which crate to set in
  `Cargo.toml` names one required with a wildcard (`3.1.*`) too.

- Bug bash round 6 (BB-173): a Rust older than the app needs, which stops cargo
  before it compiles, is CLI-003, exit 3, next `rustup update stable` or the
  rust-toolchain file to raise; before, it was VERIFY-002, exit 2.

- Bug bash round 6 (BB-172): `forma agents` gives the line that installs the CLI
  in an app whose `package.json` does not declare it (`npm ci` where it does and
  it is not installed), with `--client` or without.

- Bug bash round 6 (BB-171): `forma verify` also finds the npm that PATH has
  (a node linked into a prefix, as Homebrew does it). When there is none, it says
  to install npm, then gives a line that runs in the folder it is printed in,
  with the level that was typed.

- Bug bash round 6 (BB-170): `forma info` calls a navigation layout one whatever
  `main.rs` says. Before, with a `.fallback` or `.merge` there, the native-router
  shell read "route in main.rs unknown".

- Bug bash round 6 (BB-169): a relative import that resolves to no file, in a
  browser page or a module it imports, is CHECK-001 in `forma check`, exit 2,
  where it is written. A navigation group's client file that is not there is
  noted as CHECK-001 in `build.ts`. Before: "no findings", and the build failed.

- Bug bash round 6 (BB-168): `forma verify full` requests a page whose route
  holds a space, as a browser does (`%20`); before, the route was refused as
  no path on the server (VERIFY-004), and the app was never done. A route that
  ends in a space stays refused: no address keeps it.

- Bug bash round 6 (BB-167): `forma check` names a module outside the app root
  that a page imports and its lint layer does not read. Before, a fault there
  was "no findings", with nothing said.

- Bug bash round 6 (BB-166): an app with a `Cargo.toml` in a folder above it, as a
  cargo workspace member, is not refused with CLI-001 for its own `Cargo.lock`,
  which cargo may not read; one info line says so.

- Bug bash round 6 (BB-165): a build() call with no entryPoints (a misspelt key)
  is a page list that was not read, in `forma check` (CHECK-103) and `forma info`
  ("pages: unknown"). Before: "declares no server-rendered entry", "pages: 0".

- Bug bash round 6 (BB-164): `/école` in `build.ts` and `/%C3%A9cole` in `main.rs`,
  the form axum matches, are one route. `forma info` said "route not in main.rs"
  of a page that is served.

- Bug bash round 6 (BB-163): with `.typed_get(…)`, `.routes(…)`, `.api_route(…)`
  or `.route_with_tsr(…)` in the Rust sources, `forma info` says "route in
  main.rs unknown". Before: "route not in main.rs", for a page that is served.

- Bug bash round 6 (BB-162): `forma info` names a Rust source that is not valid
  UTF-8 (PowerShell's `>` writes UTF-16) and says "unknown" of what it may hold.
  Before: "rust none" and "route not in main.rs" for every page.

- Bug bash round 6 (BB-161): a package.json that does not parse is a VERIFY-001
  of `forma verify` at that file and the parser's line, exit 2; before, it was
  CLI-003, exit 3, fix `npm ci`. In a TypeScript-only app, "No Forma app found
  here" names the file.

- Bug bash round 6 (BB-160): a server that prints FORMA_LISTENING on stderr or
  inside a log line gets a VERIFY-005 that says so; before, it said that none
  was printed. `forma explain VERIFY-005` states the form.

- Bug bash round 6 (BB-159): a build that failed because node_modules holds
  another system's esbuild is CLI-003, exit 3, next `npm ci`, as in `forma
  check`; and VERIFY-001's message is never a bare `Error:`.

- Bug bash round 6 (BB-158): when part of the CLI's own install is missing or
  broken, every command answers CLI-003, exit 3, and `npm ci`. Before: a Node
  stack, exit 1.

- Bug bash round 6 (BB-157): the app is the nearest Forma app. A folder with a
  `Cargo.toml` and an `admin/` that is not Forma's no longer hides the Forma
  package below it, nor does a Stack app hide a second frontend in its folder.

- Bug bash round 6 (BB-156): where the app's Rust server is not beside an
  `admin/`, `forma verify full` says so with CLI-003, exit 3, and `info` and
  `check` in one line. Before: "TypeScript-only app", and done.

- Bug bash round 6 (BB-156): the README says that forma reads a Rust server only
  where `Cargo.toml` stands beside `admin/package.json`.

- Bug bash round 6 (BB-155): the rules block, the skill, the README and the
  recipes say that `forma verify full` requests the routes in build.ts; an API
  or form route of main.rs is yours to try. Before: "one GET per route".

- Bug bash round 6 (DOC-11, DOC-12): the rules block and `recipes/add-layout` say
  what a page of a navigation group may not hold (RENDER-601), and the way out;
  `recipes/form-post` refuses a post from another site in its handler.

- Bug bash round 6 (DOC-13 to DOC-16): the recipes say where an island's browser
  code goes and what an attribute may read, how a page gets its title, and that a
  poll skips its tick while a request runs.

- Bug bash round 5 (BB-154): an option error in a config above the app root that
  `tsconfig.json` extends, at `<outside-root>/<name>`, and an error in the
  `tsconfig.json` of a referenced project are findings of `forma check`. Before,
  they were dropped.

- Bug bash round 5 (BB-153): `forma check` runs the app's TypeScript in a worker
  with a 30-second deadline. One that stalls, dies or fills its memory leaves the
  types layer n/a with one info line; before, it took the whole answer with it.

- Bug bash round 5 (BB-152): nothing the app's TypeScript prints (its
  `traceResolution` trace) reaches `forma check`'s stdout, and in `forma mcp`
  nothing but the server's own answers does.

- Bug bash round 5 (BB-151): `forma new` stopped by SIGINT, SIGTERM or SIGHUP
  says so and what it may have left, and dies of the signal. Before: an
  internal error, exit 1.

- Bug bash round 5 (BB-150): `forma verify full` is no longer stale because
  cargo wrote .rs files in its own target or build folder, when that is inside
  the app under another name.

- Bug bash round 5 (BB-149): a forma handed over to the app's own CLI stops as
  one command: a signal reaches that CLI, its status or signal is the
  answer's, and nothing runs on when the forma that was typed is killed.

- Bug bash round 5 (BB-148): in a cargo workspace, a Rust error outside the
  app is shown as outside it. Before, it was shown in the app's file of the
  same relative path, when there was one.

- Bug bash round 5 (BB-147): where `Cargo.toml` pins a Forma crate to another
  version (`=3.1.0`), CLI-001's first next line says which to set there. Its
  `cargo update` lines fail until that is done.

- Bug bash round 5 (BB-146): a full disk, a read-only file system or a
  toolchain rustup cannot download is CLI-010, exit 3, with a next line that
  fits it. Before: VERIFY-002 findings, "The Rust build failed", exit 2.

- Bug bash round 5 (BB-145): a PropsError or IrLoadError printed by `{:#?}` or
  `dbg!` is read as its one-line form is, by `check --log` and `verify full`;
  and VERIFY-003's cause is never a line of brackets and commas only.

- Bug bash round 5 (BB-144): `info` and `verify` read the crates inside the app
  that Cargo.toml names by path too. Before: a false CLI-007, `rust none` and
  `no #[folder]` for what such a crate holds. One not read, as one outside the
  app, leaves it unknown.

- Bug bash round 5 (BB-143): verify's headline counts the errors over all
  findings, not over those a cut answer shows; its JSON has the count as
  `errors`.

- Bug bash round 5 (BB-142): `forma info` takes `/people/{id}` in build.ts and
  `/people/{person_id}` in main.rs for the one route they are, and no longer
  says "route not in main.rs".

- Bug bash round 5 (BB-141): for a bind of `models::AboutProps`, `forma info`
  no longer shows the fields and the place of another struct AboutProps: a path
  from a crate or module that was not read gives the name alone.

- Bug bash round 5 (BB-140): where TypeScript had no file of the app (a
  `tsconfig.json` with only project references), `forma check` says the types
  layer is n/a and why. Before: "no findings (layers run: ... types)".

- Bug bash round 5 (BB-139): `forma verify` reads a plugin error that esbuild
  prints with no place (`error: BUILD-606 ...`): the BUILD finding with its
  page, or VERIFY-001 with its text, not "Build failed with 1 error:".

- Bug bash round 5 (BB-138): an import that does not resolve, or a module that
  does not parse, is its page's only finding. `forma check` added what the
  compiler said of the half-read page, such as a false BUILD-610.

- Bug bash round 5 (BB-137): CHECK-101's fix no longer offers a local that holds
  the first value, which the compiler refuses (BUILD-102, BUILD-610). For a
  one-time read: render the value the signal starts from.

- Bug bash round 5 (BB-136): `forma explain`'s fail excerpt keeps the faulty line
  when it must shrink (BUILD-612, 613 and 616 lost it). Two sides cut to one
  text print their file paths only (BUILD-622).

- Bug bash round 5 (BB-135): the `AGENTS.md` block no longer says the compiler
  refuses what breaks a contract; it says that a component with handlers left
  out of `activateIslands` renders dead HTML, and that nothing reports it.

- Bug bash round 5 (BB-134): `forma info` shows every route that build.ts gives
  a page, not only the first: `routes /, /overview` in text, `routes` in JSON.

- Bug bash round 5 (BB-133): a RENDER or BIND finding keeps both places in
  tracing's `.pretty()` format too: its `, name: value` fields, as the default
  ` name=value` ones, are no part of the error.

- Bug bash round 5 (BB-132): a page that verify gave up on is 'gave no answer
  within 10 s', no longer 'no response', and VERIFY-004 names the bound.

- Bug bash round 5 (BB-131): VERIFY-004 for a page that got no answer gives
  the panic the server printed while it was requested, at its place in the
  app.

- Bug bash round 5 (BB-130): CLI-007's next and fix lines name the app's own
  build script: an app without build:ssr is no longer told to run it.

- Bug bash round 5 (BB-129): VERIFY-002 carries the cause and the place cargo
  gives when rustc gives none, and where a failed step has a finding with no
  place, `forma verify` shows the last lines of its tool (`output` in --json).
  The next line of `check` and `verify` says "at its file:line" only where a
  finding has one.

- Bug bash round 5 (BB-128): without `@getforma/compiler`, `forma check` no
  longer says that no page is server-rendered when `build.ts` declares one, or
  could not be read. It says that those pages were not checked.

- Bug bash round 5 (BB-127): two `entryPoints` with one `outfile` are one error,
  at the second `outfile` in `build.ts`. `forma check` gave a false BUILD-610 or
  BUILD-611 in a healthy page; `forma info` listed the page twice.

- Bug bash round 5 (BB-126): an entry that `build.ts` names and that does not
  exist is its page's CHECK-001, at that path, exit 2. For a browser page
  `forma check` said "no findings".

- Bug bash round 5 (BB-125): where BIND or LOAD findings name more than one
  page, as BIND-110's do, verify's next line no longer says that one run shows
  one page.

- Bug bash round 5 (BB-124): `forma verify full` names the routes it does not
  request, because they have a parameter, in an info line.

- Bug bash round 5 (BB-124): the block, the skill, the README and the recipes
  say `forma verify full` sends one GET per route without a parameter. They
  said one per route.

- Bug bash round 5 (BB-123): a page that answers `forma verify full` with a
  redirect elsewhere, a 401 or a 403 is an info line, no longer a VERIFY-004:
  an app with a page behind a sign-in can be done.

- Bug bash round 5 (DOC-1 to DOC-3): `add-page` and `add-layout` show a page
  with a parameter (`/blog/:slug`), a not-found page, and a header or footer on
  every page without the router.

- Bug bash round 5 (DOC-4, DOC-5, DOC-8): the block and the skill say how to
  see the app running, that a conditional attribute on server data is refused,
  and that `cargo add` and `npm i -E` update the lockfiles.

- Bug bash round 5 (DOC-6, DOC-7, DOC-9, DOC-10): the recipes cover a list row
  with its own state, `createFetch`, saving data and timers in a browser page,
  links out of a navigation group, and the router's own `role="status"`.

- Bug bash round 4 (BB-122): a `forma verify` stopped by SIGINT, SIGTERM or
  SIGHUP writes its whole answer and then dies of the signal. Before, on a busy
  machine, it could die first and print nothing or half of its JSON. It has 3
  seconds once its children are gone; a second signal ends it at once.

- Bug bash round 4 (BB-121): `@babel/traverse` 7.29.16 and later make the 3.2.0
  compiler refuse every page (BUILD-611). `forma check` and `forma verify` now
  say that (CLI-001, exit 3), with what clears it, in place of the false
  findings, and `forma info` says it too. It is the copy the compiler loads that
  counts, in a pnpm install too, and the next line is one for npm, pnpm or yarn.

- Bug bash round 4 (BB-120): a path, name or value of the project in an info
  line, a next line or a message of forma's own is plain when it is made of
  letters, digits, `. _ / - @ + #` and spaces, and quoted and escaped
  otherwise. Before, a file name or an `outputDir` that holds `$(id)`, a
  backtick or a `;` stood in `forma verify`'s next lines, and in `info`'s and
  `check`'s info lines, as it was written.

- Bug bash round 4 (BB-119): the block and the skill say the lockfiles pin
  Forma 3.2.0. They said npm and Cargo pin `=3.2.0`; new apps have `^3.2.0`.

- Bug bash round 4 (BB-117, BB-118): the `AGENTS.md` block and the skill show
  the list row and the `browserOnly` component in the form Forma 3.2's types
  take, and `forma check`'s fix line for the TS2322, TS2345 and TS2786 they
  gave names that form.

- Bug bash round 4 (BB-116): when npm and `Cargo.lock` are at different Forma
  minors, CLI-001 says which side is at which version, and the next lines bring
  them together (`cargo update -p <crate> --precise <npm's version>`, or
  `npm i` when npm is behind). Before: a CLI that refused the app again.

- Bug bash round 4 (BB-115): a package that pnpm keeps outside
  `admin/node_modules` is still not loaded (CLI-002), and the refusal says so
  and what works: `forma verify build`, or pnpm's `virtualStoreDir` setting.

- Bug bash round 4 (BB-114): packages a workspace hoists above `admin/` are
  refused as that (CLI-003), with a next line that clears it until the next
  install at the workspace's root, `npm install --no-workspaces`. Before:
  "Forma is not installed", next `npm ci`, for ever.

- Bug bash round 4 (BB-113): in a `forma mcp` session whose compiler or
  esbuild failed to load, the next call loads it in a fresh worker, so
  `check` answers once `npm ci` has repaired the install, with no restart.

- Bug bash round 4 (BB-112): `forma check` prints at most 16 info lines, as
  `forma info` does; past that, the last one counts the rest, so an app that
  imports a shared folder no longer has its findings cut to one a page.

- Bug bash round 4 (BB-111): in a `forma mcp` session, `check` resolves every
  import again on each call, so a module that was missing and now exists (an
  `npm i`, a JSON file written) is seen without an edit of the file that
  imports it, and so is one that is gone.

- Bug bash round 4 (BB-110): a file outside the app root that tsconfig.json's
  `files` or `include` names (a monorepo's `globals.d.ts`) stays in
  `forma check`'s TypeScript program, so what it declares is known. It still
  gets no findings of its own.

- Bug bash round 4 (BB-109): `forma check`'s types layer takes every option
  that only concerns emit away as one set, so a healthy tsconfig.json with
  `declarationDir`, `isolatedDeclarations`, `mapRoot` or `outFile` no longer
  gets a TS5069 or TS6082.

- Bug bash round 4 (BB-108): on a page with an island, `forma check` puts a
  CHECK-001 from esbuild at the line of the file, not of the text the compiler
  made of it; a line the file does not have, or has twice, gives the file
  alone.

- Bug bash round 4, build.ts (BB-107): of several build() calls forma reads the one
  whose output folder the server embeds, else the first with server-rendered pages,
  and one info line says which. A call it could not read whole is named, not
  passed over. Before, it read the first, in silence.

- Bug bash round 4, build.ts (BB-106): of a conditional (`...(x ? {} : { ssr:
  true })`) forma reads the branch that makes pages server-rendered, on either
  side. Where both or neither do, the options that differ are named as not read.

- Bug bash round 4, build.ts (BB-105): a list or object that build.ts changes
  after it declares it (a push in a loop, an assignment, Object.assign) is named
  as not read: CHECK-103 in check, `pages: unknown` in info. Before: `pages: 0`.
  A list that is only read stays read; where a call may change it, info and check
  name the call's line. Where the routes were not read, info takes
  a page's route from the built manifest, else says `route unknown`, `built
  unknown`; where the output folder was not, verify looks in the folder the
  server embeds, or in a TypeScript-only app the one the options name. A run
  that did not write the folder the server embeds is CLI-007; where that
  folder is not known either, verify says `dist not checked`, and verify full
  exits 2.

- Bug bash round 4, info (BB-104): `bind::<T>("/about")` gives the page of that
  route its Rust struct, as `bind::<T>("about")` does, and `bind_with` too.
  Before, info said `rust none`.

- Bug bash round 4, the Rust scan (BB-103): it starts from `src/main.rs` and
  `src/lib.rs`. Where it did not read every source or `#[folder]` (a `$` in one, a
  module not found), verify gives no CLI-007 and no "no #[folder]" line.

- Bug bash round 4 (BB-102): a BIND or RENDER finding whose props type is
  declared in another file (`types.ts`, `../shared/types.ts`) names that file,
  found from the page's entry: `admin/src/shared/types.ts`. Before, it named
  a file that does not exist, or `<outside-root>/types.ts`.

- Bug bash round 4 (BB-101): a props failure at request time, as forma-server
  prints it (`RENDER-402 /: RENDER-402 route / props ..`; `RENDER-405 /; ..`),
  has its route, its prop path and both locations, in `verify full` and
  `check --log`, also after text a handler writes before the error
  (`render failed: ..`). Before, only its code and its text.

- Bug bash round 4 (BB-100): a server log in JSON (tracing's `.json()`) is
  read as the default format is, and an ERROR line that holds a server code
  anywhere (`error=RENDER-301 /: ..`) is a finding with that code. Before,
  `check --log` answered "no findings" for such a log of a failed page. A
  JSON message of several lines gives each line its own finding, and a props
  error logged as a field (`error=RENDER-402 ..`) keeps its route and places,
  also after a field that holds its code.

- Bug bash round 4 (BB-099): Forma's server errors in Rust's Debug form, as
  `.unwrap()`, `.expect()` and the startup code in `forma docs server` print
  them, give the findings their Display form gives, in `check --log` and
  `verify full`. Before: "no findings", or a bare VERIFY-003. A quoted text
  after `.expect()`'s own words is read too, and errors joined with `; ` or
  `, ` are one finding each.

- Bug bash round 4 (BB-098): in an app that is a member of a cargo workspace
  above it, a Rust location (cargo's findings, BIND and RENDER lines) is the
  file inside the app root, `src/main.rs`. Before, it was shown as rustc names
  it from the workspace root, `apps/minimal/src/main.rs`: no file of the app.

- Bug bash round 4 (BB-097): the requests `forma verify full` makes to the app
  it started do not go through the proxy that `NODE_USE_ENV_PROXY=1` turns on.
  Before, the proxy refused them: VERIFY-004 on every page of a healthy app.
  They still go through a global dispatcher that a `--require` preload sets.

- Bug bash round 4 (BB-096): VERIFY-001 says what the build script said: its
  first error line with the list under it, with the place of a tsc error, else
  npm's own error (`Missing script: "typecheck"`), else its last line. Before,
  `exited with an error and named no code` for most.

- Bug bash round 4 (BB-095): a Rust toolchain that is not installed, or that
  rustup cannot choose, is CLI-003, exit 3, with the `rustup` line that installs
  or links one. Before, VERIFY-002, exit 2: `Fix the Rust error at its
  file:line`.

- Bug bash round 4 (BB-094): in a sandbox that refuses local connections (tsx's
  `listen EPERM`, or verify's own requests) `forma verify` answers CLI-010,
  exit 3, and asks for a run outside it. Before, it blamed the build or pages.

- Bug bash round 4 (BB-093): VERIFY-003 gives what stopped the server: the last
  panic with its text, else the last `Error` line, the last ERROR log line or
  the last line that is no log line. Before, the first line of stderr.

- Bug bash round 4 (BB-092): a program `forma verify` cannot start is no
  internal error: CLI-010, exit 3, with the errno for npm and cargo, VERIFY-003
  for the app's binary. The steps that passed stay in the answer.

- Bug bash round 4 (BB-091): `forma verify full` starts the app with the `[env]`
  of its own `.cargo/config.toml`, as `cargo run` does; one info line names what
  it could not read there. Configs in parent folders and CARGO_HOME, and the
  CARGO_* variables cargo itself sets, are not given.

- Bug bash round 4 (BB-090): a server that dies while `forma verify full`
  requests its pages is one VERIFY-003 that names the route, and the requests
  stop. Before, each later page was VERIFY-004 and no line said it had exited.

- Bug bash round 4 (BB-089): the folders an interrupted frontend build leaves
  beside its output (`admin/.dist.forma-staging-*`, `.dist.forma-previous-*`)
  are no input of `forma verify`: the next run on an unedited app is not stale.

- Bug bash round 3, the README (BB-087): the README opens for a user of
  3.2.1: what the CLI is, the install line in `admin/`, the commands this
  version ships (`info`, `check`, `verify build` and `verify full`, `explain`,
  `docs`, `agents`, `new`; `mcp` from 3.2.2), the loop and the done command,
  and the exit statuses and codes. Before, it said checks, verify and explain
  came "in later steps" and listed only `forma info` under "What works now".
  The maintainer notes (how each command is built, the release state) moved
  under Development. `tests/readme.test.ts` holds the opening to the command
  table and to `package.json`.

- Bug bash round 3, wording (BB-086): `forma explain` on a rustc code (E and
  four digits, the code `forma verify` puts first in a VERIFY-002 message)
  answers `E0560 is a rustc code, not a Forma code: forma explain has no entry
  for it`, next `rustc --explain E0560`, exit 2. Before, it suggested the
  Forma code with the nearest number (`next: forma explain BUILD-601`). Any
  other unknown word keeps the nearest-code suggestion.

- Bug bash round 3, recipes (BB-085): `forma docs recipes/testing` states the
  rule `forma verify` follows for the frontend build: `npm run build:ssr`
  where the app has that script (minimal and native-router), `npm run build`
  where it has none (dashboard). Before, it said `npm run build` for
  native-router, where verify runs `npm run build:ssr`.

- Bug bash round 3, recipes (BB-084): `forma docs recipes/add-island` no
  longer says its steps work as printed on native-router pages. It gives the
  one difference: on a native-router page the registration is written without
  `await` (`activateIslands({ Toggle });`), because `await` there is
  BUILD-611. minimal keeps its `await` form. The slow suite now writes the
  recipe's own code into the scaffolded minimal and native-router pages and
  expects `forma check` to find nothing.

- Bug bash round 3 (BB-083): a value on a global flag is refused for what it
  is. `forma info --json=true` answers `flag --json takes no value`, exit 2,
  as a `forma-refusal/1` object on stdout (an argument that names `--json`
  asks for JSON), with the next line `forma info --help`; `--help=1`, `-h=1`
  and `--version=1` answer the same way. Before, the answer was `unknown flag
  --json for forma info`, in text, and its next line pointed at a help that
  lists `--json`. The global flags are one table that both parsers read after
  a flag is split at `=`.

- Bug bash round 3, next lines (BB-082): an npm next line is written for the
  folder the command ran in. In `admin/`, `forma info` prints `next: npm run
  build:ssr (the SSR build)` for a CLI-007 flag and `forma agents --client
  <client>` prints `next: npm i -D -E @getforma/cli@<version>` when the CLI is
  not installed; at the app root they print `npm --prefix admin run build:ssr`
  (as before) and `npm --prefix admin i -D -E @getforma/cli@<version>`. Before,
  both lines assumed the app root: `npm --prefix admin ...` failed in `admin/`
  (it looked for `admin/admin/package.json`), and `cd admin && npm i ...`
  found no `admin` there. One helper (`npmLine` in `core/project.ts`) writes
  both; CLI-001's and CLI-003's lines are unchanged.

- Bug bash round 3, wording (BB-081): CLI-017 names the fault it found. A
  directory at `AGENTS.md` or `CLAUDE.md` answers `AGENTS.md is a directory,
  not a regular file; forma writes only a plain file there`, next `Move or
  remove the AGENTS.md directory, then re-run`. A file where a folder is
  needed (`.claude` for `--client claude --skill`, `target` for `forma
  verify`) answers `.claude is not a directory; forma needs a folder there`.
  Before, both said `forma writes no file through a link` and `replace the
  link with a plain file or directory`, where there was no link. A symlink or
  a second hard link keeps its sentence; its next line now says `plain file`
  for a file and `plain folder` for a folder. `forma explain CLI-017` lists
  every fault the code is used for.

- Bug bash round 3, wording (BB-080): `forma agents` and `forma agents
  --check` give an END marker above the BEGIN marker its own CLI-004 sentence
  (`AGENTS.md has its END forma-agent-rules marker above its BEGIN marker`)
  and next line (`Move the END line below the BEGIN line in AGENTS.md (or
  remove both lines), then re-run`). Before, the refusal reported the counts,
  1 and 1, and asked for the pair the file already held. A wrong marker count
  keeps its words. `forma explain CLI-004` now says what the code means for
  `forma agents`, its one emitter in 3.2.1, and how to clear it.

- Bug bash round 3 (BB-079): when the reader of stdout or stderr has gone (a
  pager closed early, a harness that dropped the pipe, `forma docs core-api |
  true`), forma writes nothing more and exits with the status the command
  reached: 0 for an answer, 2 for a refusal. Before, it died with Node's
  `Unhandled 'error' event ... write EPIPE` stack and exit 1. For `forma mcp`
  a client that stops reading stdout ends the session at once, since no reply
  can reach it (exit 0, nothing on stderr); before, the server died with the
  same stack and a `MaxListenersExceededWarning`. Any other failure to write
  the answer (a disk that is full or fills mid-answer, a descriptor that takes
  no writes) is `forma: the answer could not be written to stdout (ENOSPC)` on
  stderr and exit 1, with no stack; a refusal keeps its own status. Before, a
  file that took only the start of an answer ended in exit 0.

- Bug bash round 3 (BB-078): `forma mcp` writes nothing but JSON-RPC frames to
  stdout, and answers every call it accepted, when the client closes stdin
  while a call is still running. The calls in flight finish, each within the
  bounds it has anyway, their replies are written, and then the session
  closes, so a client that pipes its requests in gets its `check` answer as
  it gets its `docs` answer. The console stays routed to stderr until the
  process exits. Before, the session closed at once and the console was given
  back to stdout while the build still ran: the compiler's next line
  (`   IR emitted (real): home.ir (758 bytes, 1 islands)`) was written to
  stdout, raw, and the call got no reply. The same line could reach stdout
  when the session ended on a transport error during a build.

- Bug bash round 3 (BB-077): `forma check --log link/../file` resolves the
  link before the `..`, as the system does, and reads that file or refuses
  it. With `logs` a link to a
  folder outside the app root, `logs/../server.log` names a file outside the
  root, and the check now says so (CLI-002, `the log file logs/../server.log
  is outside the app root`); with a link that stays inside the root, the file
  the path names is read. Before, `..` was folded as text before any link was
  resolved, so the check read the root's own `server.log` for a path that
  names another file, or said `no log file` for a file that exists. The MCP
  check tool's `log` takes the same path. A path with no link reads the file
  it read before; that includes `missing/../server.log` and
  `server.log/../server.log`, which still read the root's `server.log` where
  the system finds no such file.

- Bug bash round 3 (BB-076): `forma check --log` no longer answers `no
  findings` for a log written in more than one text encoding: UTF-8 with
  UTF-16 lines appended (what Windows PowerShell 5.1's `2>>` does to a UTF-8
  file), or UTF-16 with UTF-8 lines appended (cmd's `2>>`). The log is read
  in one encoding, picked for the whole file from its first bytes, and every
  finding that reading gives is given, as before. When it gives none, and the
  log has a byte order mark or NUL bytes, its bytes are searched for a server
  code in five readings: UTF-8, and UTF-16 LE and BE, each from an even and
  from an odd byte. A code the text does not show where a finding is read (a
  line's start, after a space or a colon, inside a tracing line) is a line
  that was not read, and the check refuses: `the log server.log mixes text
  encodings; save it as UTF-8 and run it again` (usage, exit 2). Before, a
  log that held a BIND-101 line answered `no findings`, exit 0, and whether
  it did depended on whether the part before the line had an odd or an even
  number of bytes. A plain UTF-8 log, with no NUL byte, is never searched and
  is answered as before; a UTF-16 log in one encoding is decoded as before;
  a log that was refused as no text keeps that refusal. A UTF-16 log whose
  every character is U+0001 to U+00FF (plain ASCII or Latin-1 text, with a
  NUL byte in every second place from its first byte to its last) is one
  encoding for certain, so a code its own text spells where no finding is
  read (`code=BIND-101`, `(BIND-101)`, the letters LOAD-202 in
  `DOWNLOAD-2025.zip`) is no mix: the log is answered `no findings`, as the
  same text in UTF-8 is. In any other searched log (a UTF-16 text with a
  character past U+00FF or a replaced one, or a log with a NUL byte) the
  search asks for a code's letters only, and one that gives no finding and
  names a code only inside other text is refused the same way; saved as
  UTF-8 it is answered as before. Of a log longer than 1 MiB only the bytes
  that were read are searched. Three mixes are still answered `no findings`:
  a log with no byte order mark and no NUL byte (UTF-16 text with no
  character below U+0100 and no line break, then UTF-8); a coded line that
  follows a tracing line of a quiet level with only another encoding's
  bytes, and no line break, between the two; and bytes of two encodings
  that are, byte for byte, one UTF-16 text of characters up to U+00FF
  (U+4E00 in one byte order is the letter `N` in the other). The file,
  `--log -` and the MCP check tool share the rule.

- Bug bash round 3 (BB-075): `forma check --log` and `forma verify full` know
  a tracing line whatever settings tracing-subscriber wrote its head with: no
  timer (`without_time()`), a time that holds a space, a thread name or
  `ThreadId(01)`, no target (`with_target(false)`), a file and line after the
  target, or the spans an `#[instrument]` handler adds
  (`request{method=GET uri=/}:`). The finding has its file, both locations,
  its route and prop, and a message without tracing's fields; a WARN line is
  a warning, and an INFO, DEBUG or TRACE line is no finding. Before, only
  `<one word> LEVEL <target>:` was known: any other shape gave the code with
  no location and `; Rust src/main.rs:22:5 code="BIND-201" route=/` left in
  the message, and an INFO line in those shapes that quoted a refusal was an
  error finding, exit 2. One recognizer reads the head in one pass, so the
  same line gives the same finding behind a capture prefix too. A level word
  is the head's only where a head can stand: as the line's first word, after
  a timer, or after a capture prefix that ends in `|`, `:` or `]`. A timer's
  words are digits with a time's punctuation and the names a time holds (the
  months, the days, AM, PM, UTC, GMT). A line that holds a level word
  anywhere else (`Error: failed with INFO while reading: MANIFEST-101 ...`,
  `Got INFO from server: MANIFEST-101 ...`, env_logger's `[<time> ERROR app]
  BIND-101 ...`) is no tracing line and gives the finding it gave before. A
  thread name may hold spaces. A load line inside a tracing head (`ERROR
  forma_server::ir: route /about: IR file about.ir: LOAD-102 ...`) keeps its
  route under every head, the default one included. On stderr, `forma verify full` still leaves a line that starts
  as the default head does to the stdout pass; a WARN or ERROR line in any
  other shape is read there by its level, never dropped.

- Bug bash round 3 (BB-073): when the esbuild service gives no answer about a
  browser page file that forma's parser could not read (it did not answer by
  the deadline, or it is dead), `forma check` does not ask it about the files
  after that one: each gets its `was not checked` line unasked. Up to 20 files
  are asked in turn, each with its own deadline, so before, a broken service
  cost one deadline for every file.

- Bug bash round 3 (BB-073): `forma check` no longer says `no findings` for a
  browser page (`ssr: false`) that does not parse. For such an entry and the
  modules it imports that forma's own parser cannot read, the installed
  esbuild's transform is asked. When esbuild rejects the file too, it is
  `CHECK-001` at that file, line and column, exit 2: the app's build fails the
  same way. When esbuild accepts it, an info line says so (`admin/src/widget.ts
  was not checked: forma's parser could not read it at 2:1`). A file another
  layer already reports gets neither. The lint layer also names a module of a
  browser page it could not read (`... was not read: it is larger than the CLI
  reads`) and a page whose imports pass the 5,000 modules it visits. Before, a
  syntax error added to a page with a `CHECK-101` finding turned the check
  green.

- Bug bash round 3 (BB-072): `forma check` answers `CLI-003` with `npm ci`
  when the installed `@getforma/compiler` or `esbuild` cannot be loaded, the
  state an interrupted install leaves (a dependency missing, a file cut
  short): `the installed @getforma/compiler failed to load (SyntaxError); run
  npm ci`, exit 3. Only the error's class is named, never its text or a path.
  Before, it was an uncoded internal error with exit 1, no next line and the
  absolute path of the file.

- Bug bash round 3 (BB-071, BB-088; ruling D69(a)): the scan of each Rust file
  works within a counted budget, so no `src/main.rs` under the scan's 1 MiB
  cap makes `forma info` slow or makes it fail. The scan counts one for each
  character it looks at and one for each item it keeps; a file may cost 64
  for each character of its source plus 2 million. A scan that would pass
  that stops and keeps what it found, and `forma info` (and `forma verify`'s
  dist step, which shares the scan) prints one info line, first: `src/main.rs
  was read only in part: it takes more work to scan than forma allows, so
  some routes or props may be missing`. The exit stays 0. A page the scan did
  not reach has its struct and its route `unknown`, never "none", and the
  dist step does not say the server embeds another folder on the strength of
  a file it read only in part. The work is counted, not timed, so the same
  file gives the same answer on every machine. A plain file costs about 10
  for each character: the 3.2 templates' `main.rs` cost 63,000 to 84,000 of a
  budget near 2.5 million.
  The budget stands in for one more special case: a run of struct heads
  before one body was read once for each head (2,000 heads before 6,000
  fields took 4 s; 6,000 before 18,000, 313 KB, ended in a heap abort after
  39 s); both now answer in about half a second, read only in part.
  BB-088: a file with more finds than one call takes arguments (about 115,000
  `.bind("")`, or 173,000 `.nest(`, both under 1 MiB) made `forma info` fail,
  uncoded, with `Maximum call stack size exceeded`, exit 1. The finds are
  copied one by one now; both files are read whole, in 0.2 s and 1.2 s.
  The attributes before a `mod name;` are read in one counted pass back over
  the 400 characters before it; the pattern that read them was tried from
  every place in those 400 characters (86,000 `#[#[#[mod a;` took 8.6 s; the
  file is now read only in part, in under a second). A file with thousands
  of `mod` lines packed together (more than about 1,600 of the shortest) is
  read only in part for the same reason. A field's visibility and name and a
  `#[props(rename = ..)]` are read by hand too, so that their work is
  counted; what each reads is unchanged. A module name declared more than
  once in a file (`#[cfg(unix)] mod sys;` beside `#[cfg(windows)] mod sys;`)
  is looked for once, and a missing one is said once, not once for each line.
  A run over several files has a bound of its own, for all of them: it keeps
  no more than 1,000,000 items and characters of their text, and spends no
  more than two files of the largest size may. The file that would pass
  either is read only in part; the files after it are not read, and an info
  line says so (`rust: the app takes more work to scan than forma allows;
  src/m1.rs and later ones were not read`). Before, each of up to 64 files
  could keep all that its own budget allows: an app of 63 modules of 1 MB,
  each 16,000 struct heads before one body, ended in a heap abort (exit
  134) after 27 s; it now answers in about half a second. A template keeps
  about 300.

- Bug bash round 3 (BB-071): `forma info` (and the Rust scan `forma verify`
  shares) answers in time that grows with the size of `src/main.rs`, not with
  its square, when the file holds many brackets left open: thousands of
  unclosed `.route(`, `.bind::<A>(`, `#[derive(PageProps)] struct A {` or
  `#[folder = "`, or thousands of `mod a;` lines. 32,000 unclosed `.route(`
  (232 KB, under the scan's 1 MiB cap) took about 50 s and now take a few
  milliseconds. One pass over the file gives every bracket's closer and the
  brace depth at every offset; before, each match walked from its bracket to
  the end of the file, and each `mod` counted braces from the start. What the
  scan reads is unchanged, with one exception below.
  Two more shapes are linear too. A run of attributes before a struct is
  stepped over once, not once more from each `#[derive(PageProps)]` in it
  (40,000 derives before one struct: 37 s, now under 0.2 s). And a field whose
  type is longer than 4,096 characters of source is not read: its struct has
  `fields: "unknown"`. Such a field holds other items (a PageProps struct
  inside a struct inside a struct), and each struct kept the text of
  everything inside it: 10,000 levels took 7 s and 1.8 billion characters of
  type text, and 20,000 levels (728 KB) ended `forma info` with a heap abort.
  The same holds for a derive list: one longer than 4,096 characters between
  its parentheses is not read, and the scan says so (`a #[derive(..)] at
  <file>:<line> is too long for the scan to read`), so a struct under it is
  not listed and a page bound to it has `fields: "unknown"`. Derive lists
  closed one inside the other were each cut at every comma once per list
  around them: 18,000 levels (260 KB) took 16 s and now take 0.1 s. A shorter
  list is read as before.
  A struct is read once however many `#[derive(PageProps)]` stand before it:
  each derive of the run read the whole body again and kept its own list of
  the fields, so 3,000 derives before a struct of 9,000 fields took 18 s, and
  5,952 before 17,857 (258 KB) ended `forma info` with a heap abort. The
  derives now share the one list read; the scan still lists the struct once
  for each derive.
  And a field attribute is read for `props(rename = "..")` at its two ends,
  not searched quote by quote: an attribute that holds the next struct, with
  its own such attribute, was searched once per level, so 15,000 levels
  (990 KB) took 6 s and now take under 0.1 s. A rename is read as before.

- Bug bash round 3 (BB-070, BB-074): a page or a route named after a member
  every JavaScript object inherits (`constructor`, `toString`, `valueOf`,
  `hasOwnProperty`, `isPrototypeOf`, `__proto__`) is a name like any other.
  `forma check` on an app whose page is `constructor.js` answers as for any
  page (the `CHECK-102` note when it is missing from `ssrEntryPoints`, exit
  0), and `forma check --log` on a line such as `BIND-101 route constructor
  props count: ...; TypeScript app.tsx:3:20` gives the `BIND-101` finding,
  exit 2. Before, both failed with `forma: internal error`, exit 1. The tables
  the CLI builds from `build.ts` (`routes`, `ssrEntryPoints`, every object it
  reads there) and from `dist/manifest.json` (`routes`, `aliases`) now have no
  prototype, so no lookup by project or log text can find an inherited member,
  and a computed or shorthand `__proto__` key is a key. Written plainly in
  `build.ts`, `__proto__: base` names the object's prototype in JavaScript and
  is no key of it: the CLI lists no route or page of that name, sets no
  prototype and follows none, and says the object was not wholly read (the
  `unread` list: `routes`, `ssrEntryPoints` or `build call`), unless the
  prototype is `null`.

- Bug bash round 3 (BB-069): when esbuild's service cannot be started because
  the machine has no file handle left (EMFILE, ENFILE), `forma check` skips
  the pages with the machine-state line (`page home skipped: the machine had
  no file handle left for its bundle (EMFILE); run forma check again`) and
  exits with the answer's code. Before, it printed a false `CLI-003` (`run npm
  ci`, on a healthy install), then Node's `Unhandled 'error' event` stack, and
  exited 1. The errno is read from the error's own code, not from its text; a
  page whose bundle stalls while the process is out of file handles gets the
  same line. `ENOENT` and `EPIPE` keep `CLI-003` with `npm ci`. A run of the
  `forma` command now holds the process's uncaught exceptions: one that
  arrives after the answer is printed no longer changes the exit code, and one
  before it is the tool's failure in the command's own words (exit 1), not a
  Node stack.

- Bug bash round 3 (BB-068): `forma check` answers when the installed
  compiler or esbuild blocks the thread it runs on. With few file handles
  left, the compiler's synchronous esbuild call waits for a service that
  cannot start, and the per-page deadline, a timer on the same thread, never
  fired: `check` gave no answer at all. The compiler layer's bundles now run
  in a worker thread the CLI owns, and the deadline, on the main thread, ends
  the worker: the page is skipped with the same line as before (`page home
  skipped: its bundle did not finish in 6 s; ...`) and the pages after it are
  checked on a new worker. `forma mcp` keeps one worker, and so one esbuild
  service, for the session, and replaces it only after a stall or an error of
  its own. Findings, info lines and exit codes are unchanged.

- Bug bash round 3 (BB-067): the line of a failed `forma verify` build names
  the folder the build writes and speaks of a previous build only when there
  was one. Before it was always `a failed build leaves the previous admin/dist
  in place`, also in a TypeScript-only app, which has no `admin/`, and in an
  app that was never built, beside `dist: absent` in the same answer. Now it
  is `a failed build wrote no dist; nothing after the build ran` when no
  earlier manifest was there (and `wrote dist before it failed` or `removed
  the previous dist` when the failed build did that), and the folder is the configured `outputDir`
  from the app root (`admin/dist` in the templates, where the line is
  unchanged after an earlier build). The other lines that held `admin/` or
  `admin/dist` as constants follow the app too: the next lines `npm run
  build:ssr in admin/` and `npm ci in admin/` say `in the app root` in a
  TypeScript-only app (and name the script verify ran when it wrote no
  manifest), the browser-mode info line and the CLI-007 message name the real
  output folder, and `forma explain VERIFY-001` and `CLI-007` no longer name
  a folder.

- Bug bash round 3 (BB-066): `forma verify full` words a lock wait by the lock
  cargo names. Before, any `Blocking waiting for file lock` was reported as
  `cargo is waiting for the target lock, which another process holds (an
  editor, another build)`, also when another cargo on the machine held the
  package cache, and verify then looked for process groups to stop. Now only
  cargo's `build directory` and `artifact directory` are the target lock;
  any other is `cargo waited for its package cache lock, which another cargo
  process holds`, and nothing is stopped for it. cargo's whole line is
  matched, so the same words inside a warning are no lock wait.

- Bug bash round 3 (BB-065): `forma verify` reports an esbuild error at the
  place `forma check` reports it. Before, `VERIFY-001` named the file relative
  to `admin/`, where the build script ran, with esbuild's 0-based column
  (`src/about/app.tsx:6:26` for `admin/src/about/app.tsx:6:27`), a path that
  does not exist from the app root. Every file the build names relative to
  the npm folder, in its output or its diagnostics JSON, is now shown from the
  app root, and the column of an esbuild error line gets 1 added. A name with
  a namespace, esbuild's name for a module no file holds
  (`forma-virtual:entry`), is no path and stays as the build printed it.

- Bug bash round 3 (BB-064): a SIGTERM or SIGINT sent to `forma verify` while
  a step runs is no longer reported as the app failing. Before, the answer
  held `VERIFY-001` "the build script exited with an error" (or `VERIFY-003`
  "the server exited with a signal before it listened") and the next line
  "Fix each finding at its file:line". Now the step the signal ended is
  `stopped` (a new step state), the step adds no finding and no info line,
  the run says `stopped by SIGTERM; nothing after it ran`, and the one next
  line is `Run forma verify full again`. The answer is `ok: false` and its
  text reads `forma verify full: stopped`. The exit is still the signal's. One
  rule where the levels run covers the build, cargo, bind and pages steps.

- Bug bash round 3 (BB-063): `forma verify` calls an input changed by its
  content, and only when a step reads it. Before, an input was every file
  under the app root, compared by its time, so a generated file the build
  rewrote with the same bytes, or a log or a database the server wrote in the
  app root, made every run `stale: true`, exit 2, and `forma verify full`
  could never say done. The inputs are the files under the npm folder outside
  `node_modules` and the build's output, and for the cargo step `Cargo.toml`,
  `Cargo.lock`, `build.rs`, the cargo config, the sources cargo's dep-info
  names for the app's binary, and every `.rs` file in the tree outside the
  npm folder, with or without a dep-info (wider than the dep-info, to the
  safe side: they stand in until a first build has written it and hold a
  source made while verify ran). A source folder named `dist` or `target` is
  now an input too. A folder link is followed, and what is left out is
  decided by the real path: a link in the npm folder that leads back to an
  ancestor (`admin/up` to the app root) ends at its first turn and brings in
  no file of the output or of `target/`, a link to a folder or a file inside
  the npm folder adds nothing, and a file is an input once, under its own
  name before a link's. What a link out of the npm folder leads to is an
  input under the link (with `admin/up`, a log in the app root is one). A stale answer names the changed files, the first three, in an info
  line and in its next line (`Inputs changed while verify ran
  (admin/src/home/app.tsx): run forma verify full again`). A build that
  writes new bytes into a file under `admin/` on every run stays stale, by
  name. The build's diagnostics JSON is read only when this run wrote it,
  told by its content and time as the manifest is; before, one an earlier
  build wrote within a second of the run was taken for this build's.

- Bug bash round 3 (BB-062): `forma verify full` reads a signal, cargo's lock
  sentence and the network or permission words only where cargo or rustc
  states them: cargo's own stderr lines and a compiler error that points at
  no source (a linker that was killed). Before, a Rust error on a line whose
  text held `(signal: 9, SIGKILL: kill)`, or a failed `build.rs` that printed
  it, was CLI-014 "out of memory or killed", exit 3, with the real error
  dropped, and a `build.rs` that printed cargo's lock sentence was CLI-011.
  Both are VERIFY-002 now, exit 2, with the error cargo reports. What a build
  script printed (the `--- stdout` and `--- stderr` sections and its
  `warning: pkg@version:` lines), a source line rustc quotes and a
  `Cargo.toml` line cargo quotes are the project's text and decide nothing.

- Bug bash round 3 (BB-061, D68a): `forma verify full` runs the bin `cargo
  run` would run, chosen from cargo's own answer (`cargo metadata`): the
  package's `default-run`; else its only bin; else the bin named after the
  package. With several bins and none of these it runs nothing and gives
  VERIFY-002, which names the bin targets cargo names (one behind
  `required-features` is among them, built or not), with the next line `Add default-run =
  "<the server's bin>" to [package] in Cargo.toml`. Before, an app with
  `default-run = "server"` and a tool in `src/bin/` had the tool executed (the
  first bin cargo printed), with the user's environment, and was told the
  server exited before it listened. In a workspace with no root package the
  one `default-run` of the packages cargo builds there is taken, else the
  only bin; the same under a root package with no bin of its own (a lib,
  with `default-members` naming the crate that holds the server), which
  `cargo run` runs and verify ran before. When `cargo metadata` gives no
  answer the choice is the one verify had.

- Bug bash round 3 (BB-060, D68a): `forma verify full` takes the binary
  itself as the evidence of where it was built. After `cargo build`, when
  cargo reused the binary, verify reads its bytes for the path of each
  `#[folder = "..."]` of the workspace's crates (a debug build of rust-embed
  holds it, and reads that folder when it runs). This folder's path: nothing
  is said. The same folder of another checkout of the crate: verify runs
  `cargo clean -p` on the workspace's packages, builds once more and reads
  again, with one info line (`cargo: the binary cargo reused was built in
  another folder (app), so its binary read that folder's dist; ran cargo clean
  -p app to rebuild it here`); if the binary still holds the other folder it
  is VERIFY-002 at the `#[folder]`, naming both folders, and the binary is
  not run. No such path (rust-embed's `debug-embed` feature, a release-style
  build): nothing is said and nothing is cleaned. A crate of this build (a
  package `cargo metadata` names, the app root, and every crate `cargo build`
  names in this run, so also a path dependency outside the app root such as
  `shared = { path = "../shared" }`) is never "another checkout": two crates
  of one build may hold the same `#[folder]` text, and the binary of one
  holds its own path and those of the crates it links. Before, the check read only
  cargo's dep-info file, so three ordinary setups gave done: yes while the
  server read another folder's `admin/dist`: a copy of a built app after a
  plain `cargo build` in it, a copy of an app with `build.dep-info-basedir`,
  and two same-named apps under one `CARGO_TARGET_DIR`. The check before the
  build stays as it was. The workspace's packages come from `cargo metadata
  --no-deps --offline`, which verify now runs after a build that succeeded. A
  clean that fails keeps its answers (CLI-011, CLI-010, CLI-014, else
  VERIFY-002 with cargo's line). Under a shared `CARGO_TARGET_DIR` each app's
  run rebuilds the app crate when the other app ran last. Not found before
  the server starts: a binary built in a folder that no longer exists (an app
  folder renamed, then a plain `cargo build`). It fails at start with
  VERIFY-003 as before; an info line now says why, and the next line is
  `Run cargo clean in the app root, then forma verify full again`.

- `forma info` gives a native-router page one label whether or not
  `admin/dist` exists (FORMA-397). The template's `main.rs` serves its pages
  by explicit routes, with no fallback, so a page `main.rs` does not route is
  `route not in main.rs` before the build as it is after it, and a page it
  routes has no route note in either state. Before, every navigation owner
  `main.rs` did not route was `layout (not a route)` until the build. Before a
  build the layout is the owner whose own entry declares the outlet
  (`data-forma-outlet`), the fact the build writes into the manifest; only
  when no entry of the group shows an outlet is an unrouted owner still taken
  for the layout.

- Bug bash round 2, last fixes (BB-034, never in silence): before the cargo
  step, `forma verify full` names what it could not read while it checks
  whether `target/` was built in another folder, one info line each: a crate
  whose `Cargo.toml` is over the read cap, is not TOML or holds a package name
  cargo's name rule rejects; a `[workspace] members` pattern other than a
  trailing `/*`; the crate folders past the first 64; a `[[bin]]` or `[lib]`
  name cargo's rule rejects (`cargo: the crate in crates/big was not read (its
  Cargo.toml is larger than verify reads, 1 MiB), so verify did not check
  whether it was built in another folder`). The first five are named and the
  rest are counted. The app's own package name, when cargo's rule rejects it,
  is named in the line that skips the check. Before, each was left out
  without a word.

- Bug bash round 2, last fixes (BB-034): when `forma verify full` has to clean
  a `target/` that was built in another folder and `cargo clean` fails for a
  reason other than the lock file, the network or a permission, the
  `VERIFY-002` message carries cargo's own first error line (`cargo clean -p
  app failed (error: failed to parse manifest at ...)`), and the next line is
  `Fix the error cargo reports, then run forma verify full again`. Before, the
  message named no reason and the next line was `cargo clean in the app root,
  ...`, which fails the same way.

- Bug bash round 2, last fixes (BB-043): `forma agents`' `CLI-001` for a
  declared `@getforma/core` range that cannot resolve to this CLI's minor
  echoes the range as `admin/package.json` holds it, the way every other echo
  does: spaces kept, each invisible character and space look-alike named
  (`">=3.3.0<U+00A0><4.0.0"`), capped at 80 characters. Before, a tab read as
  a plain space, a no-break space was printed raw and padding was dropped.

- Bug bash round 2, last fixes (BB-032, BB-050, D67): `forma agents --check`
  mirrors the write door for `CLI-021`. A target that cannot be edited safely,
  not UTF-8 text or over the 4 MiB read cap, is the same `CLI-021` refusal
  (exit 2) under `--check` as without it, and it names the first such file in
  the order agents checks its targets (`AGENTS.md`, `CLAUDE.md`, then a client
  config). A file over the cap is no longer listed as `stale` under
  `--check`. `forma explain CLI-021` says `--check` refuses both.

- Bug bash round 2, last fixes (BB-049, D66(e)): `forma docs --search` applies
  its 2-character floor to the query it searches, the normalized one, in the
  shell and over MCP. `a<U+00A0>` searches "a", so it is refused exactly as
  `a` is (`invalid search: it must be at least 2 characters`, exit 2), and so
  is a query of blanks only; before, each answered `"...": 0 sections`. The
  blank braille pattern U+2800 counts as a blank in the normalization, as it
  does in every echo.

- Bug bash round 2 (BB-049): a flag-value refusal stays true to what was
  passed and is in the CLI's own words. A padded number flag is echoed as one
  JSON string with its spaces kept and gets its own reason (`invalid cursor:
  " 2" has spaces around the number; pass plain digits`); before, the echo was
  trimmed and read `2 is not a whole number`. A value the flag's schema
  refuses is worded by the CLI (`it must be 1 or more`, `it must be at most
  200 characters`, `it must be one of: build, full`), never by the schema
  library. A `--log` path and a docs slug or anchor are echoed with their
  spaces kept, and the doors no longer fold runs of spaces in a refusal
  message. From the review: `forma docs 'core-api #signals'` no longer says
  `no document core-api` while core-api exists (it echoes `"core-api "` and
  adds `a slug holds no space`), and a value that holds an invisible
  character is never echoed as the plain value: every echo of a caller's
  value (a number flag, a `--log` path, a docs slug or anchor, an explain
  code, an unknown command, flag, argument or tool) names each such character
  in its place (`"server.log<U+200B>"`, `"2<U+200B>" is not a whole number`)
  and keeps the value's spaces. From the second review: a blank that is
  not the plain space is named too (the no-break space, the figure, thin,
  narrow no-break and ideographic spaces, every other space separator, the
  blank braille pattern, a tab and a line break), so with `my log.txt` in
  the root `forma check --log 'my<U+00A0>log.txt'` answers `no log file
  "my<U+00A0>log.txt"`, never `no log file "my log.txt"`. Only U+0020 is
  echoed as a space. From the third review: `forma docs --search` tells
  the truth about what it searched. The query is normalized before the
  search (unsafe characters stripped; every space separator, tab and line
  break made a plain space; runs of spaces folded to one; both ends trimmed)
  and the echo, in the text line and in the JSON `query` on both doors, is
  that normalized query, the string that was searched. So `the<U+00A0>app`,
  `the<TAB>app` and a padded ` the  app ` each answer as `the app` does
  (`forma docs --search "the app": 37 sections`; before, `"the app": 0
  sections` with a raw no-break space in the echo), and `the<U+200B>app`
  answers for `"theapp"`. A capped echo is cut before a character's name,
  never inside it.

- Bug bash round 2, output safety (BB-048): every string a refusal's JSON
  detail carries is stripped and capped where the JSON is built, so the
  `CLI-003` "not installed" refusal's `dir` no longer holds raw escape, bidi
  or zero-width characters from the folder the app sits in; that refusal now
  lists `dir` in `untrusted_fields`. A detail adds fields and never replaces
  one of the refusal's own (`schema`, `ok`, `code`, `message`, `next`). A
  detail string is stripped but never folded or trimmed, so the `dir` of an
  app under `my  app` names the folder that exists. From the second review:
  `forma info`'s `root` is rendered the same way, in the JSON and in the
  text line; it was folded, so that app was shown at `my app`. From the
  third review: the exact path is kept in every file field an answer shows
  (a finding's `file`, `chain[].file`, `ts.file` and `rust.file`, and the
  files `forma info` lists); a file under `src/my  page` was shown under
  `src/my page`. A path quoted inside a finding's message or an info line is
  part of that sentence and is folded with it (runs of whitespace become one
  space, D66(c)); the exact path is the one in the `file` field.

- Bug bash round 2, output safety (BB-047): the renderer strips the whole
  Unicode `Default_Ignorable_Code_Point` set, with the bidi controls and the
  tag block, in one pattern. The hand-listed ranges had left U+180B to U+180D
  and U+180F (Mongolian variation selectors), U+17B4, U+17B5, U+2065, U+FFF0
  to U+FFF8 and the unassigned code points of U+E0000 to U+E0FFF in quoted
  text.

- Bug bash round 2, output safety (BB-046): no door prints another library's
  text bare. An MCP argument the schema refuses is told in the CLI's own words
  (`unknown argument "<key>"`, `it must be a whole number`, `it must be 0 or
  more`, `it must not be empty`), with the caller's key quoted; the schema
  library's message is never forwarded. `CLI-015` quotes the path of the bin
  and puts it last, so the sentence that says what to do is never cut; the
  echo holds up to 200 characters, and a path too long for the message loses
  its start, never its end. An
  internal error's message, and the SDK error `forma mcp` writes to stderr,
  are one quoted string each, with `$` and the backtick escaped.

- Bug bash round 2 (BB-045): when an MCP session ends on the SDK's read
  buffer, `forma mcp`'s stderr line no longer says "one message may be at most
  10485760 bytes". It says what the limit is: the server holds at most
  10485760 bytes (10 MiB) of unread input, so one message larger than that,
  or a smaller one with more input right behind it, goes over it. The
  behaviour is the SDK's and is unchanged (D38, D65(e), FORMA-378).

- Bug bash round 2 (BB-044): an app root whose name the output strip changes
  (two spaces in a row, a tab, a zero-width character, a terminal escape) is
  still the root, so a file inside it is shown root-relative in `check`,
  `verify` and `info` messages instead of as `<outside-root>/<basename>`. The
  root is matched as it is written, before the message's spaces are folded
  and its invisible characters stripped, and never in a folded or stripped
  spelling: a sibling folder that differs from the root only in its runs of
  spaces (`my app` beside `my  app`) or by a character the strip removes
  (`myapp` beside `my<U+200B>app`) is never shown as inside it. A message is
  relativized as it is shown, with its terminal escapes removed, so a
  coloured path is still the path. A root that ends in a space is not
  relativized when it ends a log line: the log parsers trim the whole line
  (a review nit, declined).

- Bug bash round 2, output safety (BB-043): every installed version a message
  shows goes through one helper (`versionInText`: stripped, capped at 40 and
  quoted unless it is strict semver), so `forma agents`' `CLI-001` no longer
  prints a hand-edited `@getforma/core` version bare; it names the full
  installed version and carries `untrusted_fields`. Every refusal message is
  capped at 300 characters on both doors. The refusals that named project or
  environment text bare now quote it: a missing ESM entry (`CLI-003`), a
  working folder that does not exist (`CLI-003`), and a path outside the root
  or through a dangling link (`CLI-002`).
  From the review: a version that is not strict semver is unreadable, and the
  sentence says so. It is shown as it is (its spaces kept, an invisible
  character named; quoted unless it is a plain token), followed by `(not a
  version forma can read)`, so ` 3.2.0` and `v3.2.0` no longer read `has
  @getforma/core 3.2.0; this CLI writes the Forma 3.2.x rules`. The
  `versions` fields keep such a version's spaces too.

- `forma agents` writes its files in two phases (BB-035): every changing file
  is first staged as a temp file beside its target, its folders made, and only
  when all are staged is each renamed into place. A target that cannot be
  written (`agents --client claude --skill` with a read-only `.claude/`) now
  refuses with `CLI-019` before any file changed, where it had already written
  `AGENTS.md` and `CLAUDE.md`; the temp files and the folders the run made are
  removed. `forma explain CLI-019`'s "Nothing was half-written" is true of it.
  A rename that still fails after staging names the files already written.
  `forma new --agents`: a refusal of the agent files says the app folder was
  created and that none of them was written.

- `forma verify full` no longer trusts a binary that was built in another
  folder (BB-034). A `target/` copied with its app and its file times (`cp
  -a`, `rsync -a`, Finder Duplicate) or moved with it holds a binary cargo
  calls fresh and that reads the ORIGINAL folder's dist. Before the cargo
  step verify reads, in `target/debug`, the dep-info of the app crate's own
  targets; when it names another folder verify runs `cargo clean -p <crate>`
  (the app crate's own artifacts, under `target/` only), says so in an info
  line, and the cargo step rebuilds the binary here. A copy with a real
  `BIND-101` now reports it; a renamed app is done after the rebuild instead
  of `VERIFY-003`. Any other dep-info file there is not read (D65a): one that
  cargo no longer rewrites (a bin that was removed or renamed) would make
  every later run clean again. A crate inside the app root that holds an
  embed struct (`#[folder = "..."]` in a workspace member or a path
  dependency) is cleaned with the app crate (`-p <crate> -p <member>`), and
  its dep-info is read too; only when cargo says a name matched no package is
  the whole target cleaned. A clean that fails is read as a failed build is:
  `CLI-011` for a `Cargo.lock` that is missing or out of date (exit 3, as
  before BB-034, and `target/` is left alone), `CLI-010` for the network or a
  permission, `CLI-014` for a signal from outside; any other failure of the
  clean is `VERIFY-002`. The crate and bin names are read with a TOML reader
  of the CLI's own (no new dependency): literal strings, a comment after a
  table header, indented headers, an inline `bin = [{ ... }]` and a virtual
  workspace root are read, a `[[bin]]` whose `path` is a file cargo would
  find on its own (`src/bin/foo.rs`) takes that file, and a name goes into a
  path or onto cargo's command line only when it is one cargo accepts
  (letters, digits, `-`, `_`). The dep-info is read where cargo writes it:
  `build.target-dir` and `build.target` of a cargo config (`.cargo/config.toml`
  or `.cargo/config` in the app root, a folder above it or `CARGO_HOME`),
  `CARGO_TARGET_DIR` and `CARGO_BUILD_TARGET`. When the names or that folder
  cannot be worked out the check is skipped with an info line (`cargo: ...,
  so verify did not check whether target/ was built in another folder`),
  never in silence. A member crate's `src/` is walked for an embed struct
  only after a dep-info named another folder.

- `forma verify full` ties the folder the build wrote to the folder the
  binary embeds (BB-033). When `outputDir` in `build.ts` names another folder
  of the frontend than the `#[folder = "..."]` in the Rust sources, the dist
  step fails with `CLI-007` (`build.ts writes admin/out, but src/main.rs
  embeds admin/dist; the server would serve an earlier build`), exit 2, not
  done, before cargo or the server runs. When the sources name no such folder
  verify says so in one info line and goes on. `forma info` reads the built
  modes from the same folder (`outputDir`, no longer always `admin/dist`) and
  names the mismatch; an `outputDir` that is not a literal is named unread.

- `forma agents` and `forma agents --check` read `AGENTS.md`, `CLAUDE.md`, a
  client config and each skill file through one descriptor with a 4 MiB cap
  (BB-032), instead of whole. A file over the cap is refused with `CLI-021`
  (D65b, exit 2) before anything is written, under `--check` too (D67, the
  entry above); a skill copy over the cap is a differing
  copy (`CLI-009`). A folder on the way that cannot be searched refuses with
  `CLI-019` and the root-relative path, where it was an uncoded internal error
  with an absolute path. The Rust scan and the types layer's file stamp use
  the same bounded read.

- `forma check` no longer depends on the folder it was launched in (BB-031).
  The shell command moves into the app's npm folder before it loads the app's
  esbuild, and `forma mcp` does so at startup, so a launch folder that is
  removed meanwhile cannot make esbuild's service fail to start (a false
  `CHECK-001` on every page) or its sync call wait for good. A build service
  that still fails is the environment, not a finding: `CLI-003`, exit 3, next
  `npm ci`, and an MCP session starts a new service on its next call. A bundle
  that runs out of file handles (`EMFILE`, `ENFILE`, also in esbuild's own
  words: `Cannot read file "...": too many open files`, `... in system`), or
  meets a path longer than Node allows (`ENAMETOOLONG`), skips its page with
  an info line. An import too long for the machine that esbuild itself
  refuses stays the page's `CHECK-001`: the app's build fails the same way.
  `CLI-003` also answers the app's own CLI, or create-app under
  `forma new`, that cannot be started because the working folder went.

- `forma check` answers when a file esbuild reads on its own account is a FIFO
  or never ends (BB-030): each page's bundle has a deadline (6 s; 2 s once one
  bundle of the run has passed its own, and after three the pages left are not
  built). A bundle that passes it is abandoned, esbuild's service is stopped
  and started again for the next page, and the page is skipped with an info
  line (`page home skipped: its bundle did not finish in 6 s; ...`), exit 0,
  never a finding. In an MCP session the stop is at once when no other call
  holds the service, and otherwise waits for the last running call to let go;
  the next call starts a new service (D57 as D65d updates it). The walk before the build now
  also names, at once, a Yarn PnP manifest (`.pnp.cjs`, `.pnp.js`,
  `.pnp.data.json`), the `package.json` of a folder an entry imports, and a
  `tsconfig.json` extended from a package.

- `forma check --log <file|->` (plan step 2.4, D59): reads a captured server
  log and adds its BIND, LOAD, RENDER, MANIFEST, HEAD and FRAME lines as
  findings of layer `log`, through `verify full`'s parser, so both give the
  same findings for the same lines (a BIND finding with `route`, `prop_path`,
  `ts` and `rust`). A file must be inside the app root (`CLI-002`); `-` reads
  stdin; at most 1 MiB is read, cut at the last whole line with an info line;
  invalid UTF-8 is replaced. The MCP `check` tool takes the same `log` input,
  a path inside the root. The server parser also reads MANIFEST, HEAD and
  FRAME lines and coded lines outside the BIND/LOAD forms, for `verify full`
  too. With no newline in the first 1 MiB, the cut ends on a whole UTF-8
  character.

- Every log-parsing pattern runs in linear time (D60): the tracing field strip
  (exponential on a crafted line of quoted fields), the tracing message and
  the coded-line fallback (quadratic before a U+2028), and the outside-root
  path rewrite of a message (quadratic on `=/` runs; at most 64 directories
  now).

- `verify full`: a server that stops at start on a MANIFEST code gets a
  rebuild-the-frontend next line, and on a FRAME-1xx code its catalogue fix,
  instead of the one-page props line.

- `forma explain` answers the CLI's own codes (D50): `CLI-001` to `CLI-018`
  (meaning, exit status, next line), `CHECK-101` and `CHECK-102`, and
  `VERIFY-001` to `VERIFY-005`, in the `forma-explain/1` shape, with the
  explain entry itself as the doc pointer (`doc.path` null). A TypeScript code
  stays a usage refusal whose next line says TypeScript owns it.

- `forma explain CLI-019` and `forma explain CHECK-103` answer too, each
  within 1,500 characters: `CLI-019` with D62(c)'s meaning (permission denied
  on a read or a write, exit 3, with the commands that meet it), `CHECK-103`
  as D62(b)'s note (pages not found without running build.ts, exit 0).

- Usage refusals render what they echo (BB-008): an unknown command or flag,
  a stray argument and an unknown `explain` code are stripped, capped at 80
  characters and quoted, and every usage message is stripped and capped at
  300 again where it is printed, on the CLI (text and `--json`) and over MCP.

- Versions read from the project are validated before any use (BB-009): an
  installed `package.json` or `Cargo.lock` version that is not strict semver
  (at most 64 characters) never matches this CLI, is shown stripped, capped at
  40 and quoted in `info` and `CLI-001`, and gives only the compatibility
  table's next lines. Every refusal message is stripped where it is printed,
  so no line break in quoted text can forge a `next:` line. `info` and the
  `CLI-001` refusal list `versions.*` and `message` in `untrusted_fields`.

- `info` renders the app root (BB-010): stripped in the JSON and MCP answer,
  stripped, capped and quoted in the text form, and listed as `root` in
  `untrusted_fields`.

- Stripped project text is quoted in the text form too (BB-011): a
  hand-edited stamp in `agents --check`'s stale detail (unless it is a stamp
  this CLI writes, of strict semver versions) and the tool name in the MCP
  `unknown tool` refusal, so no `$(` or backtick reaches the text bare.

- `forma --json` with no command prints a `forma-refusal/1` usage refusal
  (`code: null`, `kind: "usage"`, next `forma --help`) on stdout with exit 2
  (BB-012); without `--json` the help still goes to stderr with exit 2.

- `forma mcp` no longer lives on with a dead session (BB-013): a message over
  the 10 MiB read buffer (now named as `MAX_FRAME_BYTES` and passed to the
  SDK's stdio transport) or any other transport or server error is one line
  on stderr, never stdout; when the session closes, stdin is destroyed so the
  process exits, with status 1 when the session ended on an error rather than
  on the client's end of stdin.

- BB-001: a working folder that was deleted no longer crashes every command
  with a Node stack. `--version`, `docs` and `explain` answer; commands that
  need an app refuse `CLI-003` (exit 3) naming the missing working folder.

- BB-002: `info`, `check` and `verify` read `admin/build.ts` and `Cargo.lock`
  only when the real path is inside the app root, the file is a regular file
  and it is within a size cap (1 MiB and 16 MiB); otherwise an info line says
  it was not read and why. The lint pass and the compiler layer skip an entry
  that is not a regular file (a FIFO or device) with an info line. A link out
  of the root, `/dev/zero` or a FIFO no longer leaks foreign data, exhausts
  memory or hangs the command.

- BB-003: `forma verify` checks `target/` and `target/forma-cli/` with the
  safe-write controls before it claims its lock: a symlink on the way refuses
  `CLI-017` (exit 2) and nothing is written through it. The pidfile and claim
  temp files are created exclusively, so a link planted at a temp name is not
  followed.

- BB-004: `forma verify` reaps a process group left in its pidfile only when
  the record carries a full identity (command and start time, and on Linux
  both start ticks and boot id). A record without one, which this CLI never
  writes, is ignored, so an unrelated process group named in a hand-written
  pidfile is never signalled.

- BB-005 (D61, D62c): new code `CLI-019`, "Permission denied (cannot read or
  write here)", exit 3, next "Fix the file's permissions, or pick a folder you
  can write to".
  `forma new` in a folder it cannot write to (EACCES, EPERM or EROFS, checked
  before create-app runs, or reported by create-app itself) refuses `CLI-019`
  instead of an uncoded internal error carrying a stray stderr line.

- BB-006 (D61): every safe-write (`forma agents`, and `forma new --agents`)
  that fails with EACCES, EPERM or EROFS refuses `CLI-019` (exit 3), naming
  the target file (`AGENTS.md`) rather than its internal temp file.

- BB-022: `forma check` no longer hangs on a FIFO (or reads a device or an
  oversized file) that is not an entry. Before the app's compiler, esbuild or
  TypeScript can read it, a file that is not a regular file or is over the
  cap is found with `stat`: a page whose imported module, or a
  `tsconfig.json`, `jsconfig.json` or `package.json` on the way to the app
  root, is such a file is skipped with an info line (4 MiB a file); an esbuild
  `onLoad` guard refuses anything else esbuild would load; a `tsconfig.json`
  like that makes the types layer `n/a`, and TypeScript's host sees any other
  such file (over 16 MiB) as missing, with one info line each.

- BB-023 (D62c): `forma verify` on an app root (or a `target/forma-cli/`) it
  cannot write to refuses `CLI-019` (exit 3) naming `target/forma-cli/`,
  instead of an uncoded `EACCES ... mkdir` failure with exit 1.

- BB-024 (D62c): `CLI-019` covers reads too. `forma agents` with an
  `AGENTS.md` (or another file it merges) it cannot read refuses `CLI-019`
  naming the file, instead of an uncoded `internal error: EACCES ... open`.

- BB-026: `check`, `check --no-types` and `info` no longer hang on a FIFO at
  `admin/node_modules/@getforma/core/package.json`. Every JSON or config file
  the CLI reads of its own accord under the app or its `node_modules` now goes
  through the bounded read (`readJsonFile` over `readRegular`: regular files
  only, with a cap): the installed `@getforma/*`, esbuild and
  `@getforma/create-app` `package.json` files, the app's `package.json`,
  `admin/dist/manifest.json` and the build's diagnostics report (64 MiB),
  `Cargo.toml`, and `build.ts` when the lint pass reads it again. (verify's own
  pidfile and lock keep their read in `exec.ts`: BB-003's check refuses
  `CLI-017` before it when either is not a regular file.) A required
  `package.json` that is not a regular file refuses `CLI-003` (exit 3) naming
  it ("was not read: it is not a regular file"); an optional one is an info
  line. A `typescript/package.json` like that, which Node's own resolver would
  read, makes the types layer `n/a` with an info line.

- Round 1 integration, small items: `forma verify` stamps the manifest
  through the bounded read (a FIFO or device at `dist/manifest.json` is "no
  manifest"); `CHECK-103` for a build.ts with no build call is located at
  `build.ts:1:1`, not `0:0`; a page whose build reads more than 5,000 files
  gets an info line saying the files past the first 5,000 were not looked at
  before the compiler runs.

- `forma mcp` binding (plan step 5.2): the app's `@getforma/compiler`, esbuild
  and `typescript` are resolved once per server session under
  `<root>/admin/node_modules` (realpath containment as before) and reused by
  every call, with TypeScript's warm builder program (`src/core/toolchain.ts`);
  a package that was missing is looked up again on the next call. The server
  never re-executes another CLI: a bin whose version is not the installed
  `admin/node_modules/@getforma/cli` refuses at startup with `CLI-001`; its
  install line echoes the installed version only when it is strict semver,
  and otherwise gives the compatibility table's line for this CLI's minor. `forma mcp --docs-only` serves
  `explain` and `docs` only and loads no compiler, TypeScript or app code;
  `check` and `info` stay listed and answer `CLI-005` with the shell line that
  runs them. A session keeps one esbuild service and stops it only when the
  session closes and no call holds it (D57; since BB-030 also when a call
  abandons a bundle at its deadline, D65d), so concurrent `check` calls no
  longer hang; the shell door still stops it after its one run. Tests, in
  memory and as a stdio child in both modes, patch Node's socket, listener and
  request entry points (`net`, `http`, `https`, `http2`, `tls`, `dgram`,
  `fetch`, and `net.Socket.prototype.connect`) to throw, and find no attempt
  and no listening handle; a dist test finds no network import, and the MCP
  chunk bundles only the SDK's stdio server path.

- `forma agents [--client c] [--skill] [--check]` (step 3.2): the managed block
  in `AGENTS.md` between its markers (bytes outside untouched, a second run a
  no-op, `CLI-004` on more than one marker pair), one `@AGENTS.md` line in
  `CLAUDE.md`, and files for a named client only: `--client claude` merges the
  `forma-stack` key into `.mcp.json` at the root and in `admin/` (D39),
  `CLI-009` on a differing entry with nothing written; `codex` and
  `claude-desktop` get a printed opt-in entry with the absolute bin path (D53).
  `--skill` copies the bundled skill to `.claude/skills/forma-stack/`.
  `--check` writes nothing and exits 2 when missing or stale. Every write is a
  temp file plus a rename; a symlink on the way or a target with more than one
  hard link is refused with the new `CLI-017`. The package now ships `skills/`.

- `forma new <name> --template t [--agents c]` (step 3.3): runs the exact
  `@getforma/create-app@3.2.0` (a new exact dependency; shrinkwrap gains it and
  `prompts` 2.4.2, `kleur` 3.0.3, `sisteransi` 1.0.5, all MIT) through
  `process.execPath`, no shell, no prompts, 60 s for it and its git commit
  (`CLI-006`, process group killed); an existing folder is refused with the
  new `CLI-018` and left untouched; with `--agents` the agent files follow,
  uncommitted. The answer is `{dir, files[], next[]}` in loop (a)'s order,
  ending with the `verify full` line and its timing note (D57).

- The MCP door is off in 3.2.1 (`MCP_DOOR = false` in `src/core/release.ts`,
  D56): `agents` and `new` write no `.mcp.json` and print no MCP opt-in entry
  (each client is told MCP arrives in 3.2.2), and `agents --check` does not
  require `.mcp.json`. `forma mcp` still runs when launched by hand. 3.2.2
  sets it to true.

- Eight recipes (plan step 3.4), `knowledge/3.2.0/recipes/<name>.md`: add-page,
  add-island, add-prop-field, add-layout (a page in the native router's
  layout; where `CLI-012` points), form-post, browser-page, testing and deploy,
  each true for apps made by `create-app@3.2.0` and naming only 3.2.1
  commands. `forma docs recipes` lists them, `forma docs recipes/<name>[#anchor]`
  reads one (headings and anchors as for the docs; `CLI-016` on an unknown
  name), `forma docs --search` covers them, and the docs index names
  `forma docs recipes` in its `next`. The bundle generator carries them and
  writes `recipes/index.json`; `scripts/check-recipes.mjs` (and
  tests/recipes.test.ts) holds each to 1,200 tokens (ceil(chars/4)), resolving
  links, the 3.2.1 command set and its target template.

- The `forma-stack` skill is updated for 3.2.1: the install and launch lines,
  the CLI loop (info, check, explain, docs, recipes, verify full) and the
  `verify full` done rule, with the no-CLI done rule kept as the fallback.

- `forma info` shows the app's shape (plan step 1.7): `pages[]` with name,
  route, `mode_declared` (from `admin/build.ts`), `mode_built` (from
  `admin/dist/manifest.json`: `ssr`, `browser` when a route has mode browser or
  no IR, or `missing`), entry, `rust_struct` and `rust_route`, and
  `navigation_groups[]` with owners and outlets. A page declared `ssr` and built
  `browser` is flagged `CLI-007` with the SSR build as its next line (the exit
  status stays 0); the dashboard's declared-browser `/` is never flagged. The
  new fields appear when the app has a `build.ts`; quoted names and paths go
  through the renderer, and the text form starts with the untrusted banner.
  A navigation layout owner is `layout_owner: true` and reads `layout (not a
  route)`, before a build too, never "route not in main.rs". The answer stays
  within the 12,000-character answer cap: `pages_total`, `truncated`, `cursor`
  and `forma info --cursor <n>` page through the pages, navigation groups and
  outlets are capped, and every cut is named in an `info` line. A flag never
  fails `info` (D45).

- `src/core/rust-scan.ts`: a read-only text scan of `src/main.rs` and the files
  it declares with `mod` for `#[derive(PageProps)]` structs and their fields,
  `bind::<T>("page")` calls and `.route(` registrations, with comments and
  literals blanked first. It never runs cargo; a non-literal page name, a
  missing module, `#[path]`, `include!` or a link out of the root makes the
  answer `unknown`, not a guess.

- New package `@getforma/cli` (private until its release wiring): the `forma`
  command with project discovery (stack and TypeScript-only modes, `CLI-003`),
  path containment through real paths (`CLI-002`), the version gate against the
  installed `@getforma/*` packages and `Cargo.lock`'s `forma-server` and
  `forma-ir` (`CLI-001`, exit 3, with the exact `npm i -D -E` line), hand-over
  to an app's own installed CLI of another version, and `forma info`.

- `forma check`'s static compiler layer (`src/commands/check.ts`, not yet in
  the command table): `admin/build.ts` read with `@babel/parser` (exact pin)
  and never run; each SSR entry through the app's own `formaSsrPlugin`
  (navigation owners included) inside the app's `esbuild.build({write:false,
  bundle:true, packages:'external'})`, the compiler loaded through
  `exports['.'].import` after a realpath check; earlier diagnostics kept when a
  refusal throws; the layer `n/a` without a compiler; the `forma-check/1`
  answer with `done` and `next` first, exit 2 on findings and 0 when clean.

- One renderer for every door (`src/core/render.ts`): strips ANSI, control,
  tag, bidi and zero-width characters, relativizes absolute paths inside
  messages, collapses doubled codes, caps messages at 300 characters and
  answers at 12,000, escapes `$` and the backtick in JSON, and takes `next`,
  `fix` and `why` only from catalogue constants. The CLI's JSON output and
  internal-error messages now go through it.

- The managed `AGENTS.md` block for 3.2.1 and its v0 variant, with
  `scripts/check-block.mjs` for their size, markers, docs slugs and URLs.

- The portable `forma-stack` skill v0 (`skills/forma-stack/SKILL.md`) and
  `scripts/check-skill.mjs` for its frontmatter, length, paths and docs slugs.

- The version-matched knowledge bundle `knowledge/3.2.0/` (plan step 1.6,
  D41): the diagnostics JSON of tag v3.2.0, the compiler's 52 BUILD-* fail/pass
  conformance pairs copied whole from the tag, and a manifest with each file's
  SHA-256. `npm run bundle-knowledge -- --tag v3.2.0 [--check]` writes it, or
  regenerates it and fails on any byte difference (CI runs the check).

- `forma explain CODE` (MCP tool `explain`, read-only): title, why, fix, the
  fail/pass excerpts and related codes for every BUILD, Rust and `FORMA_E_*`
  code, at most 1,500 characters, from the bundle of the app's installed core
  version; an unknown code refuses with the nearest known code as the next
  line. The CLI door takes one positional argument for such commands, and a
  missing one refuses plainly (`forma explain needs a CODE argument`). Example
  and bundle paths are relative to the package (`knowledge/3.2.0/...`), so the
  answer does not depend on the install location. A change to
  `docs/diagnostics-rust.json` must regenerate `knowledge/3.2.0` in the same PR
  (D42).

- `forma check` gains the `lint` and `types` layers, run after the compiler
  layer (`--no-types` skips types; the `forma-check/1` shape is unchanged apart
  from `layers`, which now names `compiler`, `lint` and `types`, and the new
  layer value `skipped`). `CHECK-101` ports the 3.3 compiler's `BUILD-304`
  rule (D44) with `@babel/parser` only: a `createSignal` getter whose setter
  is bound, or a memo over one, called with no arguments as an intrinsic child
  or non-event attribute in a component, a `mount()` callback or module scope;
  it runs on SSR and `ssr:false` entries and every module they import through
  relative paths, and is skipped (one info line) when the installed compiler
  exports `analyzeReactiveReadsFrom`. `CHECK-102` notes a page that calls
  `mount()`, is built in SSR mode and is missing from an `ssrEntryPoints`
  table. The types layer loads the app's own `typescript` (realpath under its
  `node_modules`, else `CLI-002`) over its `tsconfig.json` with `noEmit`,
  keeps a compiler host with a SourceFile cache and a semantic-diagnostics
  builder per app, and reports `TS<number>` at file:line:col (3-4 ms warm on
  the 3.2.0 templates, 0.4-0.6 s cold).

- `forma check` exits 2 only when an error-severity finding exists (D45):
  notes and warnings, `CHECK-102` among them, are listed with `ok: true` and
  exit 0. A failure of the types layer other than the `CLI-002` refusal (a
  `typescript` without the JS API, an exception inside TypeScript, an odd
  `tsconfig.json`) makes the layer `n/a` with one info line and keeps the
  compiler and lint findings. A TypeScript diagnostic with no file is located
  at the `tsconfig.json`, and the text form never prints an empty page. The
  types layer's SourceFile cache is keyed on a content hash, so an edit that
  keeps the size and mtime is seen. `CHECK-101` no longer looks through an
  angle-bracket cast (`<any>x`), matching `BUILD-304` exactly.

- The 3.2.0 docs bundle `knowledge/3.2.0/docs/` (step 3.1, D48): the 24 guides
  of getforma-site `content/docs/manifest-3.2.json`, vendored from site commit
  d54aa3378735 with the site's curation (gate 1: MIT inside this package), plus
  `docs/ROUTING.md` (`routing`) and `packages/router/README.md`
  (`router-readme`) from tag v3.2.0; links rewritten to bundled `slug#anchor`,
  to `blob/v3.2.0` for other repo files (never `blob/main`) and to
  `getforma.dev/docs/3.2/` for site pages; `docs/index.json` (slugs, titles,
  sources, headings with GitHub-style anchors and line ranges) and
  `docs/SOURCES.json` (repo, ref, path, sha256, licence note per file).
  `npm run bundle-knowledge -- --tag v3.2.0 --vendor-site <site checkout>
  --commit <sha>` re-vendors the guides; `--check` stays offline, regenerates
  the mono docs from the tag and verifies each vendored guide by its sha256.

- `forma docs [slug[#anchor]] [--search q] [--cursor n]` (MCP tool `docs`,
  read-only, no exec): the index of slugs and titles (at most 1,500
  characters), a document or one section paged at 12,000 characters with a line
  cursor, or at most 10 search hits in 1,500 characters; bundle text goes
  through the renderer's strip and JSON escaping. An unknown slug or anchor
  refuses with the new `CLI-016` (exit 2, next `forma docs`).

- Doc pointers: `forma explain` and `forma check` findings now carry `doc`, the
  shortest bundled section of at most 60 lines whose heading names the code,
  else the shortest such section whose body mentions it, else the code's own
  `diagnostics.json` entry (`{path, lines}`; explain adds
  `see`, the command that reads the same lines).

- `forma mcp` (plan step 5.1): a stdio MCP server named `forma-stack`,
  generated from the command table: one tool per command with an `mcpTool`
  (today `info`, `check` and `explain`), its input schema the command's own zod
  input as JSON Schema, so the tools take exactly the CLI's flags; every tool
  `readOnlyHint:true, openWorldHint:false` and unprefixed. The server refuses to
  start if a served command may write or execute. Results lead with `done` and
  `next` inside `structuredContent` (D40; `explain` answers now carry them
  too, within their 1,500 characters); a refusal is `isError` and its text
  carries the code and every next line. The root comes from the real path of
  the bin at `<root>/admin/node_modules/@getforma/cli/bin/forma.js` (D37) and
  is never an input or the cwd; a bin anywhere else (an npx cache, a global
  install, a checkout) refuses at startup with the new `CLI-015` (exit 3),
  whose next line is the node launch line
  (`node admin/node_modules/@getforma/cli/bin/forma.js mcp`). `forma mcp`
  never hands over to another CLI and has no `--root` flag (D53); a client
  that needs an absolute line uses the absolute path of the app's
  `admin/node_modules/@getforma/cli/bin/forma.js`. Tool arguments are the
  input JSON Schema of the command, so a defaulted field is optional over MCP
  as it is on the CLI.

- `@modelcontextprotocol/sdk` 1.32.2 is an exact-pinned devDependency; tsup
  bundles its stdio server into a chunk that only `forma mcp` loads (D38), and
  `dist/THIRD-PARTY-NOTICES.txt` (written on every build, a fresh one
  included) carries the bundled packages' licences. dist's JavaScript
  grows from 58,038 to about 471,000 bytes; the files every other command loads
  grow by about 3 KB.

- `forma verify build` and `forma verify full` (plan steps 2.1-2.3), the only
  command that executes and the only one with no MCP tool. `build` runs the
  app's `build:ssr` (else `build`) script as `node <npm-cli.js> run <script>`
  (npm_execpath, or the npm beside node; argv arrays, never a shell) and reads
  its formatted diagnostic lines, the doubled `IR:` warnings (deduplicated), the
  thrown `BUILD-8xx` refusals, the diagnostics JSON when build.ts names one, and
  esbuild's errors when no JSON was written (`VERIFY-001`). `full` then checks
  the manifest for browser-mode routes of pages build.ts declares
  server-rendered (`CLI-007`), runs `cargo build --locked
  --message-format=json` (rustc errors as layer `rust`, `VERIFY-002`; `CLI-010`
  network or permission, `CLI-011` an out-of-date `Cargo.lock`), starts the
  binary with `FORMA_PORT=0 FORMA_HOST=127.0.0.1 FORMA_CLI_CHECK=1`, parses BIND
  and LOAD refusals with both locations (the TypeScript basename resolved
  through the route, the manifest and build.ts), BIND-201 as a warning, and
  `CLI-008` off loopback, then GETs each parameterless manifest route (layout
  owners skipped, the navigation Accept only where a route has navigation),
  non-200 as `VERIFY-004` and logged RENDER codes as findings. The answer is
  `forma-verify/1` (`done`, `next`, `ok`, `dist_mode`, `stale`, `steps`,
  `diagnostics[]`); exit 0 done, 2 findings, 3 environment.

- Process handling for verify (`src/core/exec.ts`): each child in its own
  process group (`taskkill /T /F` for the tree on Windows), a pidfile in
  `target/forma-cli/` from which the next run reaps groups an earlier run left
  (only when the leader still runs the recorded command), a stdin-EOF watchdog
  that stops every group when the CLI dies (`kill -9` included), SIGINT,
  SIGTERM and SIGHUP forwarded, and a 540 s bound (`--timeout`) that gives
  `CLI-006`. `FORMA_CLI_NO_EXEC=1` refuses verify with `CLI-005`. A guard test
  proves `check` and `info` start no process and no module they import reaches
  `exec.ts`.

- `build.ts` reading now also keeps a literal `outputDir` and `diagnosticsJson`.

- verify review fixes (PR #242): a second `forma verify` in an app whose
  verify is still running is refused at once with the new `CLI-013` (exit 3,
  the next line naming the running pid), before it reaps, spawns or writes
  anything; the pidfile is claimed with an exclusive create, and a later lock
  wait never stops the groups of a live run. The PID-reuse guard compares each
  recorded process's start time as well as its command (`ps -o lstart=` in the
  C locale and UTC on macOS and Linux, the creation time on Windows), for the
  owner and for every group. cargo ended by a signal is reported as stopped
  (`VERIFY-002`), never as its last stderr line. A manifest route that is not a
  local path (`//host`, `/\host`, a scheme, a control character) gets a
  `VERIFY-004` finding and no request, and every GET is checked to stay on the
  server's origin. A failing build script or crate is never `CLI-010`, whatever
  words its output holds. After a forwarded signal verify runs no further step,
  and on Windows it exits with 128 + the signal number instead of signalling
  itself. The lifecycle tests run on Windows too (timeout, `close()`, the
  kill-parent watchdog through `taskkill`, the pidfile reap and the PID-reuse
  guards); only signal forwarding is POSIX-only.

- verify review fixes, round 2 (PR #242): the owner check fails closed: a
  live owner pid whose command or start time cannot be read (ps or PowerShell
  failed, no ps) counts as alive, so the second run is refused with `CLI-013`
  and no group of a live run is ever stopped; `CLI-013`'s next line adds the
  way out for a reused pid (delete `target/forma-cli/verify.pid`). Reap and
  claim run under a start lock (`target/forma-cli/verify.pid.lock`, exclusive
  create, judged stale by the same identity rule), and a pidfile is deleted
  only when it still holds what was read, so two runs starting together never
  both claim. Linux reads the identity from `/proc` (no ps needed). The
  `FORMA_LISTENING` line is parsed as a URL and must be http with no userinfo
  on 127.0.0.1, localhost or [::1]; the probes go to its origin
  (`http://[::1]@example.com/` is `CLI-008`, with no request). npm or cargo
  ended by a signal verify did not send is the new `CLI-014` (exit 3, D51).
  `spawn()` refuses from the moment a signal arrives, and a busy pidfile
  rename on Windows is retried for at most 200 ms and never throws from a
  child's close handler.

- verify review fixes, round 3 (PR #242): the start lock
  (`target/forma-cli/verify.pid.lock`) is the only mutual exclusion and is
  held for the whole run; its content is the owner's pid and identity. A lock
  whose owner is dead (pid gone, or identity read and different) is broken
  only under a break mutex (`verify.pid.lock.break`, exclusive create, stale
  after 10 s): the lock is re-read and unlinked only when it still holds the
  stale bytes, then the create is retried a bounded number of times. The
  rename-aside and put-back step is gone: only the lock's holder reads, reaps
  and rewrites `verify.pid`, and `close()` unlinks the pidfile, then the lock.
  `CLI-013` now names the lock. On Linux an identity compares the raw start
  ticks of `/proc/<pid>/stat` plus `/proc/sys/kernel/random/boot_id`, so a
  stepped clock cannot change it; the command check compares argv[0]'s
  basename exactly (without `.exe` on Windows). cargo failing because rustc or
  the linker was killed by a signal (`(signal: 9, SIGKILL: kill)`) is `CLI-014`
  naming the signal, not `VERIFY-002`. A listen line on localhost is probed on
  127.0.0.1, then [::1], never through the system resolver. Windows CI: the
  lifecycle tests wait for the fake parent and its watchdog before removing
  their temp dirs (with retries), the deadline test injects the identity
  reader (no PowerShell reads), and the rename-retry test counts attempts
  instead of timing them.

- The bug bash harness (`scripts/e2e.mjs`, FORMA-395, D35): every command, on
  the packed tarball installed with `npm install --save-dev` into fresh apps
  from the published 3.2.0 packages (create-app's minimal, native-router and
  dashboard, and a TypeScript-only package), through both launch lines of plan
  section 7 and both CLI doors, from a data table (`scripts/e2e-table.mjs`) of
  clean runs, planted faults and an adversarial group (paths outside the root,
  hand-edited apps, version mismatch, injected text, bad input). It writes
  `e2e-report.json` and a markdown summary, and a coverage guard fails on a
  command without a scenario or a primary app without a clean run of it.
  Codes and findings come only from where findings and refusals live
  (`scripts/e2e-match.mjs`, D55): the JSON `code` and `diagnostics[].code`,
  and on the text door only finding and refusal lines, never `next` lines or
  paths; planted faults assert their exact `<file>:L:C CODE`. The `cli-e2e`
  workflow runs it on Ubuntu, Windows and macOS. `dist/cli.js` now also
  exports `COMMANDS` for the guard.

- The harness covers the wave 5/6 commands (integration): `forma verify full`
  clean on each primary app and the plan §8 loop (a) `BIND-101` with both
  locations; `forma docs` (index, section, search, `CLI-016`); `forma check`'s
  `TS2322` and `CHECK-101` plants; and the mcp door, a JSON-RPC client over the
  server's stdio that calls every tool and checks that `structuredContent`
  starts with `done` and `next` (D40). `forma mcp` itself is covered by an
  mcp-door row and a `CLI-015` refusal row, which the coverage guard now asks
  for. The Stack apps share one `CARGO_TARGET_DIR` under the work directory,
  and the summary records the `verify full` time per app.

- BB-015: `forma verify` proves that this run's build wrote admin/dist. A
  build script that exits 0 without writing `dist/manifest.json` in this run
  is `CLI-007` (layer build, steps.dist failed), so verify full no longer says
  done on an earlier build's dist. "In this run" means the manifest changed
  since verify looked at it just before the script ran (mtime, size or a hash
  of its bytes; a manifest that was not there counts), never the wall clock
  alone, so 2 s mtimes or a remote file system's clock give no false
  `CLI-007`. Where the file system keeps sub-second mtimes, a dist written a
  moment before the run does not pass for this run's. Where it keeps whole
  seconds only, a rewrite of the same bytes inside one tick leaves the
  manifest's stamp as it was, so an unchanged manifest whose mtime is within
  2 s of the script's start is taken as written: there, a dist written in the
  2 s before the run can still pass. With no manifest at all the message says
  so.

- BB-016: when `forma check` cannot read build.ts's entries without running
  it (a non-literal entry, or a build.ts that does not parse), the compiler
  layer says it could not run and why, instead of claiming build.ts declares
  no server-rendered entry. A build.ts that does not parse is named with
  Babel's line:col and message, in `check` and `info`. New lint code
  `CHECK-103` (D62b), in the lint catalogue: a build.ts that parses but whose
  entries are not a plain literal is a note (exit 0) located where build.ts
  names its entries, saying the check could not find the pages statically
  and pointing to `forma verify build`.

- BB-017: every JSON file the CLI reads goes through one helper
  (`src/core/json.ts`) that drops a leading UTF-8 byte order mark, so a
  package.json saved with a BOM no longer gives a false `CLI-003` in verify,
  discovery, the version gate or agents. A package.json that does not parse
  is named as such instead of "has no build:ssr or build script".

- BB-018: `forma agents` gates on the `@getforma/core` installed in
  admin/node_modules, as every other command does; the declared pin decides
  only before `npm ci`. A `^3.1.0` range with 3.2.0 installed is no longer
  refused with `CLI-001`.

- BB-019: a missing Cargo.lock (cargo's "cannot create the lock file ...
  because --locked was passed") is `CLI-011`, exit 3, saying the lock is
  missing, instead of a `VERIFY-002` Rust finding.

- BB-020: `CHECK-001` for an SSR entry esbuild cannot read (missing,
  unreadable) is located at the entry, page-level, instead of inside
  admin/node_modules/esbuild; a real place in the app's sources is kept.
  Outside Windows a backslash in a message path stays as written, so
  `src\home\app.tsx` is no longer shown as the existing `src/home/app.tsx`.

- BB-021: one cursor rule (`src/core/cursor.ts`, `src/core/number-flag.ts`). A number flag on the
  command line must be a plain decimal: a blank, hex, exponent, signed or
  padded `--cursor` (or `--timeout`) is a usage refusal, exit 2. In `info`
  and `check`, a cursor past the end gives an empty page with an info line
  that says so and names the total, instead of "showing pages 3-2 of 2" or a
  silent empty page; the line ends "run forma info for the first page".
  `forma docs` keeps refusing a line outside the document or section (D62a:
  its cursor is a line in one document, not a place in a list). Digits past
  2^53 - 1 are refused as "too large", not as "not a whole number".

- Bug bash round 2 (BB-029): `forma info` names `admin/dist/manifest.json`
  and the reason when it exists and was not read (not a regular file, larger
  than the CLI reads, could not be read), instead of an empty `info`. A
  missing manifest stays silent. A link there that leads nowhere, or back to
  itself, is named as that ("its path goes through a dangling link", "its
  path goes through a link loop, or too many links in a row"), no longer as
  "is outside the app root", which is kept for a path that does resolve to a
  place outside the root (also `admin/dist` as a link to a folder outside
  that holds no manifest). The same holds wherever forma checks that a path
  is inside the app root before it reads it: `admin/build.ts`, `Cargo.lock`,
  a page's entry in `forma check` (the file that is refused is the one
  named) and `forma check --log`. A folder inside the app root that forma
  may not enter, met through a link or with no link at all, is "permission
  was denied on its path" (it was read as a missing path: `forma info` said
  "it could not be read", and the lint layer of `forma check` dropped a
  page's entry in such a folder with no line). `forma check` keeps its
  `CHECK-001` finding at an entry a permission denies, with exit 2, because
  the app's own build fails on it the same way; the finding's message is now
  that sentence, for a folder on the entry's path and for an entry file that
  may not be opened (it was the errno's own text, "EACCES: permission
  denied, open ..."), and a denied client entry beside its own SSR entry gets
  the finding too (it had none). An entry the check will not read for any
  other reason (outside the root, a dangling link, a link loop, a path that
  could not be resolved) is still skipped with an info line and no finding.
  `forma check --log` refuses a log below such a folder with `CLI-019`
  (exit 3), also when the log file itself may not be opened (that was
  `forma: internal error` with exit 1 for the folder, and a usage refusal
  with exit 2 for the file). Outside wins once it is known: a denial met
  when the path has already left the app root (a log under `/var/root`,
  under a folder beside the app that forma may not enter, or through a link
  inside the app to such a folder) is "is outside the app root", `CLI-002`
  with exit 2 at `--log`, as before. A dangling or looping link at the log
  keeps `CLI-002` with its own reason.
  `forma explain CLI-019` names `forma check --log` among its reads.

- BB-037: a permission error on `forma check --log` is `CLI-019` (D62c),
  exit 3, with the catalogue's next line, whether the log file or a folder on
  the way to it cannot be read, on the CLI and over MCP; it was an uncoded
  usage refusal (exit 2) or an internal error with the absolute path (exit 1).
  The same class: a working folder under a folder without search permission
  is `CLI-019`, not `CLI-003` "does not exist"; an internal error names a
  file-system error's path by its last segment only, never the absolute path;
  `forma explain CLI-019` names the log read.

- BB-038: a log path the file system rejects is a usage refusal (exit 2) with
  the log next line, on the CLI and over MCP: a control character in the path
  (a NUL through the MCP `check` tool) is refused before any file-system
  call, and every other error of the read (a name or path too long, an
  invalid argument) names the path as given and the error's code token. It
  was an internal error with Node's text and the absolute path. A link loop
  inside the root answers `CLI-002` with its own reason ("goes through a link
  loop, or too many links in a row", the containment check's sentence since
  BB-029), not "outside the app root".

- BB-039: `forma check`'s line for the next page carries the flags of the run
  that printed it: `forma check --no-types --log server.log --cursor 40`
  instead of `forma check --cursor 40`, which read no log and answered "no
  findings". A log from stdin, or a path that is not a plain relative token,
  never enters a next line: the line is then "Run the same forma check --log
  command again with --cursor 40". With `--log`, the past-the-end info line
  names the same flags for the first page.

- BB-040: `forma check --log` reads a UTF-16 log (what Windows PowerShell 5.1
  writes for `2> server.log`): a byte order mark (LE or BE), or NUL bytes in
  every second place of the head, makes it UTF-16, with the info line `log:
  read as UTF-16 LE text`; the 1 MiB cut ends on a whole line or character
  there too, and invalid UTF-16 is replaced with U+FFFD. It was decoded as
  UTF-8 and answered "no findings", exit 0. A log that still holds NUL bytes
  and names no Forma code (UTF-32, a binary file) is a usage refusal, exit 2;
  one that names a code keeps its findings, with an info line about the NUL
  bytes.

- BB-041: a relative path that climbs out of the app root is shown as
  `<outside-root>/<basename>` wherever a finding names a file (`file`, `ts`,
  `rust`, a chain link), in `check` and `verify`: a log's `TypeScript
  ../../../../../etc/passwd:4:39` was shown as written. A relative path with
  a `..` segment that stays inside is normalised (`sub/../a.tsx` is
  `a.tsx`). A path that is only `..` segments is `<outside-root>/..`, never
  an empty name, and a drive-relative path with a `..` segment
  (`C:..\..\z.tsx`) is always `<outside-root>/<basename>`, never a bare
  name. A line, column or position past 2^53 - 1 is 0, not
  `1.2345678901234568e+29`.

- BB-042: a server line behind a capture prefix (docker compose's `app-1  | `,
  journald's `Dec 10 04:00:00 host app[123]: `, a wrapper's `Error: `) gives
  the finding its bare line gives, in every family: the prefix is cut before
  any pattern runs, so a prefixed BIND or RENDER props line keeps its route,
  props path and both locations (a prefixed BIND line gave "no findings",
  exit 0), a prefixed LOAD line keeps its route, a prefixed tracing WARN
  with `BIND-201` is a warning, and a prefixed tracing INFO line that names
  a code is no finding. A BIND code in no fixed form is a coded finding like
  the other families' (a `BIND-2xx` a warning). Two kinds of line are never
  cut, so they parse as they did before: a line that already is a tracing
  line, whatever its timer prints (tracing-subscriber's `uptime()`, a time of
  day), and a line whose text before the fixed form names a server code
  (`MANIFEST-101 ... (while handling BIND-101 route / props x: y)` keeps
  `MANIFEST-101`). A `BIND-2xx` is a warning in the props form too, on either
  stream and at any tracing level (D45): `BIND-201 route / props extra: ...`
  on stderr was an error, exit 2. Every new pattern runs in linear time
  (D60), with a timing test each.

- Bug bash round 2 (BB-050): `forma agents` edits `AGENTS.md` and `CLAUDE.md`
  as bytes, so every byte outside its marker region (or before the added
  `@AGENTS.md` line) stays as it was, also in a file that is not valid UTF-8
  (Latin-1 text kept its accents as `EF BF BD` before). A file that starts
  with a UTF-16 or UTF-32 byte order mark, or holds NUL bytes, is refused with
  `CLI-021` before any write (next: save it as UTF-8), also under `--check`.
  A `.mcp.json` that is not valid UTF-8 is `CLI-009` (merge by hand), and a
  skill copy is compared byte for byte. The region is the two markers and
  what lies between them: white space that shares a marker's line (a UTF-8
  byte order mark or an indent before BEGIN, spaces after END) stays, and such
  a file with a current block is "current" under `--check` (it was "stale
  (text differs)", and a run then dropped the byte order mark).

- Bug bash round 2 (BB-051): a `build.ts` option the reader cannot read is no
  longer dropped without a word. An unknown spread (an import, a call,
  `a || b`, `a ?? b`, `cond ? imported : {}`), a computed key it cannot name
  or a computed method in the `build({...})` options leaves the keys before it
  unknown: without `entryPoints` written after it, check gives the `CHECK-103`
  note (exit 0) and info its "build call is not a literal" line, instead of
  "declares no server-rendered entry" and "pages: 0". A literal written after
  the spread still wins. A method named like an option makes that option
  unread. Inside `ssrEntryPoints`, `routes`, `navigationGroups` and an entry
  object, a dropped member or a value that is not a literal names its key.

- New code `CLI-021` (D65b): "Cannot edit this file safely (not UTF-8 text,
  or larger than forma reads)", exit 2, next "Save <file> as UTF-8 text under
  4 MiB, then re-run". `forma agents` refuses an `AGENTS.md` or `CLAUDE.md`
  that is UTF-16 or UTF-32 text, or holds NUL bytes, with it (BB-050), in
  place of `CLI-004`, whose meaning is "Anchor not unique". `forma explain
  CLI-021` answers, and the README table lists it.

- Bug bash round 2 (BB-052): a `tsconfig.json` the types layer could not read
  (permission denied) makes the layer n/a with one info line ("tsconfig.json
  was not read: it could not be read"), as `tsc` stops there, instead of a
  run on TypeScript's default options that reported about 22 errors on
  healthy files. The same when the CLI itself withheld a config in the
  `extends` chain (not a regular file, or over the cap): the layer is n/a and
  names the file. A `tsconfig.json` that does not parse, and an extended
  config TypeScript itself cannot read, still report what `tsc` reports.
  On Windows too: there a `tsconfig.json` with a syntax error made the types
  layer n/a ("the app's typescript threw an error"), because TypeScript was
  given the path with backslashes; it now gets `/` separators and the syntax
  error is the first finding, as on macOS and Linux.

- Bug bash round 2 (BB-053): `forma new` refuses a name create-app refuses (a
  Rust keyword such as `fn` or `self`, `test`, one of cargo's build directory
  names, a Windows device name) as a usage refusal, exit 2, that names the
  rule, with one next line, before create-app runs. It was "internal error:
  create-app exited with status 1", exit 1, next []. A name refusal from
  create-app itself by a rule this CLI does not mirror is the same usage
  refusal; a create-app crash stays exit 1.

- Bug bash round 2 (BB-054): `forma explain CHECK-001` answers (an SSR entry
  that could not be compiled; forma check lists it as an error, exit 2). It
  was "unknown code" with the next line `forma explain BUILD-101`. An unknown
  code that starts with `CLI-`, `CHECK-` or `VERIFY-` is now sent to the
  nearest code of that family.

- Bug bash round 2 (BB-055): the `Cargo.lock` reader takes names and versions
  only from `[[package]]` tables. A `[[patch.unused]]` table (cargo writes one
  for an unused `[patch]` entry) or a `[metadata]` table naming forma-server
  or forma-ir at another minor no longer gives a false `CLI-001`.

- Bug bash round 2 (BB-056): before `npm ci` (no `@getforma/core` installed),
  `forma agents` reads the range `admin/package.json` declares by one rule: a
  range admits this CLI's minor only if it can resolve to a version of it.
  `~3.1`, `3.1.x`, `3.1`, `>=3.1.0 <3.2.0` and `3.1.0 - 3.1.9` now refuse
  with `CLI-001` (they passed, and the 3.2 block was written into a 3.1 app);
  `^3.1.0`, which npm may resolve to 3.2.x, now passes (it refused). A spec
  that is not a semver range (a tag, a git or file spec) passes as before, and
  an installed core still decides first. An `npm:` alias of `@getforma/core`
  itself (`npm:@getforma/core@3.1.0`) is read by its own range.

- Bug bash round 2 (BB-057): `forma agents` in a TypeScript-only package still
  refuses with `CLI-003`, and its next line now fits: cd to a Forma Stack app
  root, or create one with the create-app line (it was `npm ci`, the code's
  default, which cannot clear it). The same for `forma mcp` started in a
  folder that is not the app root, and `forma verify` without npm gets a next
  line where it had none.

- Bug bash round 2 (BB-058): `forma docs recipes#<anchor>` and `forma docs
  recipes --cursor <n>` refuse with `CLI-016` as "the recipes list has no
  sections" (or pages) and the next line `forma docs recipes`, instead of "no
  document recipes" and `forma docs`. `recipes.md` and `recipes#` are the
  list, like `recipes` and `recipes/`.

- Bug bash round 2 (BB-059): with a broken `admin/package.json` (`null`, a
  truncated file, no read permission) `forma check` no longer says "types
  layer n/a: typescript in the app's node_modules cannot be resolved". The
  types layer finds typescript through typescript's own `package.json`, so it
  runs as `tsc` would, and check, info and verify carry one info line naming
  the app's `package.json` and why it was not read. A typescript whose own
  `package.json` or entry file is broken is named as that, and a compiler
  entry that cannot be resolved for a reason other than being missing names
  the errno.
