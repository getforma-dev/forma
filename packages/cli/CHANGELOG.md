# Changelog

[Install the current CLI](https://github.com/getforma-dev/forma/tree/main/packages/cli#install)
or [try the repairs page tutorial](https://getforma.dev/docs/3.2/agents/).
The 3.2.x CLI releases work with the Forma 3.2.0 framework packages.

## [Unreleased]

- `forma check` and `forma catalog` pass over the name of a package that brings
  an A2UI catalog in the `catalogs` list of build.ts (experimental), such as
  `@getforma/a2ui-data`, where the app's `@getforma/build` knows such a name.
  With an older build it is a finding that says what it needs.
- `forma catalog build`, `check` and `diff`, for an app that declares A2UI
  catalogs (experimental). `check` writes nothing. It finds files that are out
  of date and a published catalog that changed without a new id, and it
  compares the released documents with the last commit, or with the one that
  `--since` names. `diff` says what changed for a page and for a model, and
  whether an older page can draw what a newer server may send. Agents have it
  as the sixth read-only MCP tool, `catalog_diff`. `forma check` knows the
  `catalogs` list of build.ts. There are five new `FORMA_E_CATALOG_*` codes.
  The list may name the standard catalog, `'@getforma/a2ui/basic'`, where the
  app has `@getforma/build` 3.3. With an older one that name is a finding.

- `forma check` reads `isolated: true` on an entry of build.ts. Such an entry
  names its own source, so check passes on a clean clone with no build. On an
  owner of a navigation group it is `BUILD-827`, as the build refuses it.

## [3.2.8]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.8) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.8/packages/cli)

- `npm install` works in a new app. In `minimal` and `native-router` apps it took
  away packages that the build needs, also after `npm ci`, and the build stopped:
  "Cannot find package '@babel/parser'". The cause is the lockfile that create-app
  3.2.0 brings. `forma new` now puts one that npm wrote itself in its place, with
  `@getforma/compiler` 3.2.1. The build tools in it are one step newer than those
  that the starter gave to the build: esbuild 0.28.2, @babel/parser 7.29.9 and
  @babel/traverse 7.29.10.
- An app that `npm install` has broken already needs one command, in `admin/`:
  `npm i -D -E @getforma/compiler@3.2.1`. `forma check` and `forma verify` give it
  now. The check named `npm install`, which brings a Babel that compiler 3.2.0
  misreads, and verify only repeated the build's error.
- `forma new` makes `native-router` and `dashboard` apps with `@getforma/router`
  3.2.1. The starters ask for 3.2.0, and with that release a page that Rust
  renders can go blank when its reader comes back to the tab, Back after a reload
  can show the wrong page, and a link to an address outside the router's routes
  works once in a tab. The newer release is in `admin/package.json` and
  `admin/package-lock.json`, left for your next commit as the agent files are.
- `CHECK-105`, a note of `forma check`: an app that has router 3.2.0, or a release
  candidate of it, is told what its visitors see, and gets the one command that
  updates the router and leaves every other package as it is. `forma verify` and
  `forma info` say it in one line. The exit status and "done" do not depend on it.
- The package is about 29 KB smaller: its program files have no spaces to spare.
- `CHECK-104` finds the style sheets that come by a pattern, such as
  ``import(`./themes/${name}.css`)``, or in a file that a pattern loads. The build
  puts them into `<page>.css` like any other, and they took the place of the app's
  own without a word from `forma check` and `forma verify`.
  `./home.css` in `cssEntries` is the page's `home.css` too, and so is `Home.css`
  on macOS and Windows: where it is replaced, that is an error, and was a note.
- An import with a query, such as `./page.css?inline` in Vite, is an import of
  `page.css`. `CHECK-104` took the app's own sheet, imported that way, for another
  one that replaces it.
- Where `build.ts` computes `cssEntries`, `forma check` does not know which style
  sheets it makes. For one that a page imports, `CHECK-104` is now a note that
  says so: it takes the place of `<page>.css` if `cssEntries` makes one by that
  name. `forma verify` has the same in an info line. Both said nothing, also
  where the app's own style sheet was gone. Where only an `input` is computed, the
  names say whether one is replaced. Where the entries are computed,
  `CHECK-103` says that `forma verify build` does not check the style sheets of
  those pages either.
- A page that imports the app's own style sheet, as in Vite, where `cssEntries`
  makes that sheet already: the finding is at the import now, and says to take it
  out. For the dashboard's Tailwind sheet it was "Could not resolve tailwindcss" at
  the sheet's first line, which is right there. Any other sheet that begins with
  Tailwind gets advice on `cssEntries` of its own.
- The note of `CHECK-104` stays until a route of that page lists the style sheet.
  It ended as soon as `cssEntries` had it, and the page was still without it.
- `CHECK-104` says nothing of a widget's style sheet that the app's own Tailwind
  sheet takes by an `@import`, or by way of other sheets: its rules are on the
  page. It said that no route links it.
- Where a package's own script imports its style sheet, and the page is in a
  navigation group, `CHECK-104` says to put the widget on a page outside the
  group. An entry in `cssEntries`, which it named, does not help there.
- For a page in a navigation group, the advice on style sheets says that every route
  of the group needs the same `css` list. With the name in the lists of that page
  alone, the build stopped (`BUILD-827`).
- A name in the `js` or `css` list of a route that no entry of `build.ts` makes is
  `CHECK-001` at that name, in the build's own words. The build stops there, and
  the check said "no findings".
- A name in `build.ts` is read where it stands. Where a function that calls
  `build()` has a parameter with the name of a list at the top of the file, or a
  loop or a block has such a name, forma took the list at the top, and checked
  other pages and style sheets than the build makes. It says now that it cannot
  read that one without running `build.ts`.
- The advice on style sheets says what an `@apply` needs in an entry with
  `tailwind: true`: an `@reference` to the app's own Tailwind sheet.
- For an imported `.scss`, `.sass`, `.less` or `.styl` file, `CHECK-001` says to
  compile it to `.css` first. It named `cssEntries`, which copies a file as it is,
  so that none of its rules worked.
- In an app without a Rust server, the advice on a picture that a page imports
  speaks of the app's own server. It named `src/main.rs`.
- `forma check` finds what the build refuses in code for production alone, such as
  `if (process.env.NODE_ENV === 'production') import('./gone')`: it is
  `CHECK-001` like any other import that leads nowhere. The build stopped there in
  its second step, and the check said "no findings".
- A style sheet that only the `mount()` of a server-rendered page loads is no
  `CHECK-104` any more. The compiler takes that call out, so the build writes no
  such style sheet and replaces none.
- `CHECK-104` finds a style sheet that an installed package brings in code for
  production alone. Where it may take the place of the app's own, and on a page in
  a navigation group, it is always found; else where the package loads it there,
  or in the next file, and the packages of the app's pages have up to 1,000 script
  files.
- `'use server'` inside an installed package is `BUILD-808` at the app's import of
  the package, up to the same number of files. The build stops at it, and the
  check said "no findings".
- The words `use server` are read as the build reads them. A server function in a
  file with decorators is `BUILD-808`. A file that holds the words, in a comment
  too, and syntax that the build's reader does not know, such as `accessor`, is
  `CHECK-001`, with what to take out: the build stops there.
- An app that yarn installed with Plug'n'Play, the default of yarn 4, gets the step
  that switches yarn to `node_modules` beside a starter's `package-lock.json` too.
  forma said that nothing was installed and gave `npm ci`, which rewrites
  `yarn.lock` so that yarn no longer runs in the app. In an app that has gone back to
  npm or pnpm, an `info` line says to delete the `.pnp.cjs` that yarn left: the
  build fails while it is there.
- Where there is no app, and where a command needs a Forma Stack app, the CLI gives
  its own line to start one:
  `npx -y @getforma/cli@3.2.8 new <name> --template minimal`. It named create-app
  3.2.0, and `npm install` breaks the apps that come from there. `forma mcp` gives
  it too: its line ran a file that is not there. In an open session whose app was
  deleted or renamed, `explain` and `docs` say so, and no longer "internal error".
- Smaller repairs of what the CLI says. The command for a Babel that compiler 3.2.0
  misreads, and those for a version mismatch, go to `admin/` by themselves. In an app
  without a CLI of its own, `forma verify` and `forma agents --check` give the
  `npx -y` line, which runs there. `forma new` says when the app stands inside
  another Git repository, and why it cannot run through `yarn dlx`. The advice on
  style sheets names no package: with uPlot, its example, a server-rendered page does
  not build. After an update of the CLI, the lines of `forma agents --skill --check`
  work in the order that they stand.

## [3.2.7]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.7) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.7/packages/cli)

- `forma check` finds what the app's build refuses when it bundles a page, on a
  browser page and on a server-rendered one. It now makes the first step of the
  build itself, in memory, with the app's own esbuild and with the installed
  packages. Before, each of these was "no findings" while `npm run build`
  failed: a package's style sheet that names pictures or fonts, such as
  `import 'leaflet/dist/leaflet.css'`; a package that needs Node.js; a style
  sheet of the app that names a font, or a picture that is not there; a name
  that a `.js` file or a package does not export; `'use server'` in a browser
  page (`BUILD-808`); and JSX in an app whose `tsconfig.json` says
  `"jsx": "react-jsx"`. A mistake inside a package is one `CHECK-001` at the
  app's import of it, with the first reason and its place. An alias or a `#name`
  that leads nowhere is `CHECK-001` too; it was an info line. The files that a
  page imports by a pattern, such as ``import(`./${lang}.json`)``, are checked,
  and the line that said they were not is gone. A package that `package.json`
  names and that is not installed is still no finding. Where esbuild is not
  installed, or does not answer, one info line says that the imports were not
  checked.
- Where `node_modules/@getforma`, or another scope folder, is a link to another
  checkout's, each suggested install command first removes the link, and the
  message names it. The `npm install` and `npm i -D -E` that the CLI suggested
  broke the other checkout's packages. Where `admin/` itself is a link to another
  checkout's, the CLI says so and suggests no command that installs there.
- `forma verify full` compiled a crate again in every run where the crate had a
  `build.rs` once, and `target/` was then copied from another checkout. It now
  compiles it once.
- `forma mcp` says in a TypeScript-only app that it needs a Forma Stack app, as
  `forma agents` does. It suggested a command that runs a file in `admin/`, a
  folder that such an app does not have.
- For a TypeScript error inside an installed package, `forma check` says that the
  file is not the app's to edit, and names what helps: `"skipLibCheck": true` in
  `tsconfig.json`, or another version of the package. It said to fix the file in
  `node_modules`.
- Where `package.json` overrides `@babel/traverse` for every package, the line of
  `CLI-001` for a Babel that the compiler misreads is npm's scoped override. npm
  refused the install command that stood there, and the same line came back.
- `forma check` uses the esbuild that the app's build loads, also where the app or
  another package, such as vite 4, brings an older one and npm keeps two copies.
  With a very old one at the top, it reported `CHECK-001` for an app that builds.
- A file of the app in a folder beside `admin/` that imports a package which
  `admin/node_modules` holds is `CHECK-001` at that import. esbuild does not find
  the package from there, so the build stops, and the check said "no findings".
- An import of a package that is not installed, and that `package.json` does not
  name, is `CHECK-001`. TypeScript says nothing of an import without names, of one
  in a `.js` file and of one in a style sheet, so
  `import 'leaflet/dist/leaflet.css'` before `npm i leaflet` was "no findings".
- For a picture that a page imports, `CHECK-001` says how an app shows one: the
  Rust server gives the file, and the page names its address. It spoke of style
  sheets, and no document had the answer.
- A style sheet that a page imports is `CHECK-104`. `@getforma/build` 3.2 links
  only the style sheets of `cssEntries`, and writes an imported one to
  `<page>.css`. In an app from the dashboard template that is the name of the
  app's own style sheet, so `import 'uplot/dist/uPlot.min.css'` replaced it, and
  both `forma check` and `forma verify` said that all was well. It is an error in
  both now, with what to write instead. Elsewhere it is a note: no route links
  the style sheet.
- The published package no longer holds this change log. The README links it.

## [3.2.6]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.6) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.6/packages/cli)

- `forma check` finds JSON that the build of a browser page refuses. An imported
  `.json` file with a trailing comma, with a comment or with nothing in it is
  `CHECK-001` at that file. Before, the answer was "no findings".
- A `package.json` inside the app that holds a comment or a trailing comma is
  `CHECK-001` where the build reads it: in a linked package that a page imports,
  or in a folder above a page's files. `forma check` accepted both, as in
  `tsconfig.json`, but npm and the build do not.
- JSX or TypeScript syntax in a `.js`, `.mjs` or `.cjs` file that a browser page
  imports is `CHECK-001` at that file, and so are types in a `.jsx` file: the
  build takes neither there. With `allowJs` in `tsconfig.json` the answer was
  "no findings".
- `forma mcp` starts in an app whose `admin/` was installed by pnpm, or by npm
  with `install-strategy=linked`. It refused with `CLI-015`, although the CLI
  was inside the app's own `admin/node_modules`.
- `forma add` takes a source file that starts with a UTF-8 byte order mark, and
  keeps the mark. For such a `src/main.rs` it said that imports were missing
  which were there.
- `VERIFY-001` gives the error of a build script that threw. Where the source
  line that Node.js prints above it held `Error:`, it gave that line.
- The entry that `forma agents --client codex` and `--client claude-desktop`
  print has the app's true path when it holds invisible characters, such as
  those in some emoji, or two spaces in a row. It named a folder that was not
  there.
- `forma explain CLI-012` names both next lines that the refusal can print, each
  with its case: a page that the browser renders, and a router layout. The
  heading of `CLI-012` names both as well; it said "router layouts" only.
- The CLI suggests `npm ci` only beside a lockfile that npm accepts, and
  `npm install` elsewhere: where `package-lock.json` is not JSON, for example
  with merge markers left in it, and where it lags an override, a folder of the
  workspace, what a package linked from a folder of the app asks for, or a
  package further down. npm refused the `npm ci` that it suggested there, and
  the same refusal came back.
- Where esbuild or the compiler is installed and does not load, or the install
  is older than its lockfile, the suggested install command works in the folder
  where you ran the CLI: `cd admin && npm ci` at the app root. It was a bare
  `npm ci`, which fails there, or installs another project. In an app without a
  lockfile the command is `npm install`, from `forma verify` too.
- In an app that pnpm or yarn installed, the commands that install its packages
  or pin the CLI are those of pnpm or yarn. They were npm's, which fail over
  pnpm's `node_modules`, or leave a second lockfile beside yarn's.
- For an app that yarn installed with Plug'n'Play, `CLI-003` says that the CLI
  reads `node_modules` only and how to switch yarn to it. It called Forma not
  installed, and the `yarn install` that it suggested changed nothing.
- Where the app's `node_modules` is a link to another folder, as in a git
  worktree that shares another checkout's packages, each suggested install
  command first removes the link, and the message says so. The `npm ci` that it
  suggested emptied the other checkout's `node_modules`.
- Where `package-lock.json` was made on another platform, as npm 10 writes one,
  and has no program of esbuild for this machine, `forma check` and
  `forma verify` say so and give `npx -y npm@11 install`, which completes it.
  They suggested `npm ci`, which changed nothing.
- `npx @getforma/cli agents` in an app that pins another CLI version, and has
  none installed, gives the line that installs the version its rules are for. It
  gave `npm ci`, which installed the pinned one, and the rules did not fit it.
- `forma agents --client claude` accepts its own `forma-stack` entry with
  `--docs-only` after `mcp`, leaves it as it is and refreshes the rules. It
  refused with `CLI-009`, and its next line took the flag away.
- `forma verify full` no longer takes a crate that another checkout built for
  this one's, when `target/` was copied from there. Before the build it cleans
  every crate of the workspace and of the app that was built in another folder,
  also when the app itself was built here since the copy, and names the first
  eight. It said done of crates that do not compile here. The same holds for a
  `CARGO_TARGET_DIR` or a cargo `build-dir` that several checkouts share, also
  where the other checkout's crate made the build fail. There, a crate that does
  not say where it was built, such as one with a build script, is built again in
  each run.
- `VERIFY-001` gives what a build script threw, whatever it threw: a string, an
  object, or an error with a name of its own. The message was
  "Node.js v24.22.0".
- Where esbuild refuses a file outside the app, `forma check` withholds its text
  and says that `forma verify build` shows the reason. It named
  `npx tsc --noEmit`, which accepts such files and prints nothing.
- On macOS, `forma check` finds an import, or an entry in `build.ts`, that spells
  an accented file name in another Unicode form than the disk. The two look the
  same and macOS opens both, but the build cannot resolve it. The answer was
  "no findings".
- On a release candidate of `@getforma/compiler` 3.2.0, `forma check` and
  `forma verify` name the Babel version that it does not work with, as on 3.2.0
  itself. They reported a false `BUILD-611` on pages that are right.
- Where a browser page imports by a pattern, such as
  `` import(`./i18n/${lang}.json`) ``, `forma check` says that it did not check
  the files that match, and that `forma verify build` builds them. It said
  nothing of them.
- `forma verify` no longer counts the files of another git worktree inside the
  app, such as those in `.claude/worktrees/`, or of any cargo target folder. An
  edit or a build there made the run `stale`.
- `forma verify` says `stale` when a file outside `admin/` that the build reads
  changed after the build: one of a linked package, or one that a relative import
  or a path of `tsconfig.json` leads to. It said done. One that changed while the
  build ran may be the build's own work, so an info line names it. Another line
  says where `verify` could not follow an import to such files.

## [3.2.5]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.5) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.5/packages/cli)

- Where npm leaves out dev dependencies, for example with
  `NODE_ENV=production` or `omit=dev`, every npm install command that the CLI
  suggests ends with `--include=dev`, and `CLI-003` says why. Where npm's
  variables or the app's `.npmrc` leave out optional dependencies, as
  `omit=optional` does, it ends with `--include=optional`: the program of esbuild
  is one. Before, `npm ci` left the
  packages out again and the same refusal came back. The `npm ci` in the
  `AGENTS.md` rules and in `forma explain CLI-003` always has `--include=dev`.
- Where the lockfile does not hold what `package.json` declares, for example
  after a package was typed into `package.json` by hand, `CLI-003`, `forma mcp`
  and `forma agents` suggest `npm install`. They suggested `npm ci`, which npm
  refuses there.
- Where `package.json` does not declare a Forma package that is missing, as in a
  shared package that has only `@getforma/core`, `CLI-003` says so and gives the
  line that adds it. Before, it gave an install line that changed nothing, and
  the same refusal came back.
- `forma mcp` started from an `npx` or global copy, in an app without the CLI,
  gives the line that installs it and then the line that starts the server.
  Before, `CLI-015` gave only the second, which ran a file that was not there.
  The line that starts the server is written for the folder where you ran the
  command, also in an app that has the CLI. It was always the app root's.
- `forma new` answers `CLI-003` with a repair command when a package that it
  needs is missing from the CLI's own install. It ended in an internal error.
- After an upgrade, `forma agents --client <client>` names a `forma-stack`
  skill copy that is still for another CLI version and says how to refresh it,
  and `--check` calls it stale and exits 2. Both said nothing of it, while the
  copy told the agent to install the older CLI. Only the install commands in the
  copy count: a note of yours that mentions an older version is no reason.
- `forma agents` refuses a half-upgraded app with `CLI-001`, as `forma info` and
  `forma check` do, for example with `Cargo.lock` still at another Forma minor.
  It wrote that the app is on 3.2.0 and must not change its Forma versions.
- The snippet of `forma add page` and `scaffold` has the `cargo add` line for
  `forma-ir` where the app's `Cargo.toml` lacks that crate, as the dashboard
  template's does. Without it the placed page did not compile. The snippet also
  repeats the route's `css` where `build.ts` is written in double quotes.
- `forma add page` without `--props` no longer writes a comment into
  `src/main.rs` that names a TypeScript type which the new page does not have.
- `forma verify full` reads the address of a redirect as UTF-8, as browsers do.
  It names an address with accents as the app sent it, and a page that
  redirects to itself for ever is `VERIFY-004` there too. A page that sets a
  cookie on the first visit and redirects to itself is no finding any more: an
  info line names it, since `verify` follows no redirect and keeps no cookie.
- The fix line of `RENDER-601` for a router layout whose outlet `div` has a class
  or a child says what that `div` must be, and the `add-layout` recipe says it
  too. The `add-page` recipe says what the server writes in a page's head.
- `forma check` names each package that npm links in from a folder outside the
  app, as `npm i ../../packages/fmt` does, and says that it was not checked.
  Before, it said "no findings" while the app's own `tsc` failed on that package.
  It also names a folder outside the app that is imported by its path or by a
  `tsconfig.json` alias.
- `forma check` also finds a signal that is read once (`CHECK-101`) in a file
  that is imported by a `tsconfig.json` alias such as `@/w/c`, or by the name of
  a package that npm links from inside the app. Before, it followed relative
  imports only, and did not say so. An alias may be in a config that
  `tsconfig.json` extends, and may be written with `${configDir}`.
- `CHECK-001` for an import of a file that the build has no loader for, such as
  an `.svg`, covers every way to write the import: by a `tsconfig.json` alias, a
  `#name` of `package.json` or a package's name too. `forma check` said "no
  findings" of those, on a page that cannot build.
- `forma check` no longer reads a module that the build drops, such as one from
  which a file imports only a type. It gave `CHECK-001` or `CHECK-101` in such a
  module, on an app that builds.

## [3.2.4]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.4) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.4/packages/cli)

- Install only the packages that the CLI needs to run. With npm 11 and
  older, versions 3.2.1 to 3.2.3 also brought the CLI's own build and test
  tools, through both `npm install` and `npx`. That was over 400 MB with
  npm 11, and `npm audit` reported a critical advisory in one of the tools.
  The CLI never used them.
- Document the page and island workflow, five MCP tools, client setup,
  static diagnostics and the scope of full verification.

## [3.2.3]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.3) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.3/packages/cli)

- Preview a server-rendered page with `forma add page repairs --route /repairs`.
  Review the TSX component, build entries, Rust props, binding, route and
  handler in one diff. Use `--props "theme:String,count:u32"` for typed
  fields or `--island Toggle` to add an island at the same time.
- Add an interactive starting point to an existing page with
  `forma add island ArrivalCount --page repairs`.
- Both commands preview by default. Add `--write` to apply the changes
  and run `forma check`. A failed check leaves the written files in place.
  `CLI-004` explains an ambiguous edit and supplies a snippet when possible.
  `CLI-012` directs browser pages and router layouts to a recipe.
- Ask an agent for the same preview with `scaffold`, the fifth read-only
  MCP tool. It has no write option.

## [3.2.2]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.2) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.2/packages/cli)

- Introduce `forma mcp`, a local server with four read-only tools. Use
  `info` to inspect the app, `check` to find issues, `explain` to look up
  diagnostics and `docs` for bundled guides. Use `--docs-only` to limit
  responses to diagnostic explanations and documentation.
- Set up Claude Code, Cursor or VS Code with `forma agents --client`.
  Codex and Claude Desktop get an entry to add to user configuration.
  Approval, trust and autostart settings stay under your control.
- Support `--skill` for Codex, Cursor and VS Code as well as Claude Code.
- Reply to invalid JSON and invalid JSON-RPC requests with a standard error
  and a null ID. The connection can accept the next valid request.

## [3.2.1]

[Package](https://www.npmjs.com/package/@getforma/cli/v/3.2.1) ·
[Source](https://github.com/getforma-dev/forma/tree/cli-v3.2.1/packages/cli)

The first release introduced the `forma` command. The install examples
below reproduce that release. For MCP use 3.2.2 or later, and for page and
island previews use 3.2.3 or later.

- Explain answers the CLI’s own diagnostics before npm install and during a version mismatch. Runtime diagnostics still use the app’s version-matched knowledge.

- Verify identifies redirects it did not follow, the server’s working directory, and the scope of a busy verification resource. When the only build script emits a browser shell for a server-rendered page, its repair step names the required SSR configuration. A dropped trailing URL space is identified at the skipped route.
- Rust and TypeScript availability messages identify usable toolchain repairs. Workspace members explain why their crate versions were not compared even before Cargo writes a lockfile.
- Info reports an overlapping registered Rust route pattern as unknown. Check and verify translate esbuild byte columns to source columns, including a first-line byte order mark. An unknown column is reported as 0.
- A stale Forma install gets the appropriate npm repair when the existing lock or the app’s declared range rules out the installed minor. Before recommending `npm ci`, Forma checks the resolved versions against the current declarations, with `npm-shrinkwrap.json` taking precedence.

- `forma check` reports CHECK-001 when a declared page entry is a directory or its path goes through a dangling link or link loop. It names the entry and exits 2.

- `forma check` reports a syntax error in `build.ts` as CHECK-103 at its line and column and exits 2. A valid dynamic page configuration still gets a CHECK-103 note.

- Verify reads tracing diagnostics from either server stream, including apps that send request errors to stderr.

- Check keeps its flags when returning to the first page. An agents repair command now starts in the app’s npm folder. CLI-002, CLI-019 and CHECK-001 describe unresolved paths, read or write permissions, and both browser and SSR entries.

- Check and verify findings for CLI, CHECK and VERIFY codes now include the matching `forma explain` command.

- After an interrupted npm installation leaves part of the CLI missing, the printed recovery command reinstalls the dependencies in the project that owns the CLI. If that project has no npm lockfile, the command creates one before reinstalling.

- When Forma packages are missing, the CLI recommends `npm install` if the app has no npm lockfile.
  With `package-lock.json` or `npm-shrinkwrap.json` in the install directory it recommends `npm ci`.
  The same rule applies when `forma agents` needs the app's declared CLI (BB-207).

### Reproduce the 3.2.1 setup

In an app made with `@getforma/create-app` 3.2.0, install the CLI in `admin/`.

```sh
npm i -D -E @getforma/cli@3.2.1
npx --offline --no-install @getforma/cli agents --client claude
```

Or start a new app with it:

```sh
npx -y @getforma/cli@3.2.1 new my-app --template minimal --agents claude
```

It needs Node.js 22 or later. `forma verify full` also needs cargo.

The package is published with npm provenance and carries an
`npm-shrinkwrap.json`, so its dependencies install at the versions it was
tested with.

### The commands

- `forma info` shows the app: its root, the Forma versions, the pages with
  their routes and rendering modes, the Rust props structs and the navigation
  groups.
- `forma check` checks the app without running it. It runs the compiler,
  lint checks and TypeScript, and reports each finding's location when available.
- `forma verify build` runs the frontend build and reports its findings.
- `forma verify full` builds the frontend, runs `cargo build --locked`, starts
  the server and requests each route of build.ts that has no parameter. It is
  the done command.
- `forma explain <CODE>` gives the meaning and next step for a diagnostic.
  It includes examples when the catalogue or bundled fixtures supply them.
- `forma docs` reads the Forma 3.2 docs and eight recipes bundled with the
  CLI, with no network.
- `forma agents` writes the Forma rules for coding agents into `AGENTS.md`,
  and an `@AGENTS.md` line into `CLAUDE.md`.
- `forma new` creates an app from a 3.2.0 template.
- MCP support starts in 3.2.2. The 3.2.1 CLI writes no MCP configuration.

### The done rule

The work is done only when
`npx --offline --no-install @getforma/cli verify full` exits 0 in `admin/`.
A clean `forma check` is not done: only `verify full` builds the app, starts
its server and requests the routes of build.ts that have no parameter. Open a
route with a parameter (such as `/blog/:slug`), and the other routes of
`src/main.rs`, yourself.

### What to know

**Every command**

- The CLI's minor is the app's Forma minor. 3.2.x works on an app that pins
  Forma 3.2.x and refuses any other with `CLI-001`, giving the install line
  that matches.
- When the app has another version of the CLI installed, the command hands
  over to that one (except `forma mcp`, which never does).
- Exit statuses: 0 clean, 1 the tool failed, 2 error findings or a refusal,
  3 the environment is wrong. Notes and warnings never change the status.
- Use `forma explain` to look up a refusal code. The README lists the
  CLI codes and their next steps.
- `--json` gives machine output, `--help` lists a command's flags.
- Text read from the app (names, paths, log lines) is cleaned before it is
  printed. JSON replaces unpaired UTF-16 surrogates with U+FFFD. File locations are shown in
  full, and paged results include a cursor to continue.
- Never run `npx forma` or install `forma`: that unscoped npm package is not
  Forma.

**forma info**

- A page declared server-rendered but built in browser mode is flagged
  `CLI-007`, with the build line that fixes it. The exit status stays 0.
- The Rust side is read as text and never built. When it cannot be read for
  sure, the answer says `unknown`. For a page with multiple routes, the
  report checks each route and lists the ones the Rust app does not serve.

**forma check**

- `admin/build.ts` is read, never run. Each page goes through the app's own
  compiler and esbuild.
- When the installed Babel version prevents the Forma 3.2 compiler from
  building a page, the suggested npm command preserves a Babel dependency
  that the app declares itself.
- `--no-types` skips the TypeScript layer.
- `--log <file|->` reads a captured server log and reports its BIND, LOAD,
  RENDER and other coded lines, the same way `verify full` does.
- A page that cannot be built in time, or reads a file that is not a plain
  file, is skipped with an info line, never a false finding.

**forma verify**

- The first run of `verify full` compiles Rust: allow 10 minutes, or run it
  in the background. The default time limit is 540 seconds (`--timeout`).
- It runs the app's `main()`. Never run it with production credentials in the
  environment.
- The server must listen on loopback only (`CLI-008`).
- One verify runs at a time in an app. A second refuses with `CLI-013`, naming
  the running one.
- A `target/` copied from another folder is rebuilt, so the binary never
  serves another folder's build.
- `FORMA_CLI_NO_EXEC=1` turns verify off (`CLI-005`).

**forma explain**

- It covers every BUILD, Rust and `FORMA_E_*` code of Forma 3.2.0, and the
  CLI's own codes, in at most 1,500 characters.
- An unknown code gets the nearest known code as its next line.

**forma docs**

- `forma docs` lists the documents; `forma docs <slug>[#<anchor>]` reads one
  or one section; `--search <words>` searches them.
- `forma docs recipes` lists the recipes: add-page, add-island,
  add-prop-field, add-layout, form-post, browser-page, testing and deploy.

**forma agents**

- It writes only between its markers in `AGENTS.md`, so the rest of the file
  stays as it is. A second run changes nothing.
- `--check` writes nothing and exits 2 when the files are missing or stale.
- If the lockfile calls for a newer CLI than the one running, the command
  reports the stale install and leaves the agent files in place.
- `--skill` installs the `forma-stack` project skill in `.claude/skills/`
  for Claude Code or `.agents/skills/` for Codex.
- All files are written, or none: a file it cannot write refuses before any
  change. It refuses to write through a symlink or a hard link (`CLI-017`).

**forma new**

- `--template` takes `minimal`, `native-router` or `dashboard`.
- An existing folder is refused (`CLI-018`) and left untouched.
- `--agents <client>` writes the agent files too.

The first fourteen bug bash rounds covered the packed CLI on Forma 3.2.0 apps.
