# @getforma/cli

**Take a page from a route idea to a running Rust server.** See how a TSX
entry maps to Rust props, preview all the files a new page needs, and catch a
signal that would leave the UI stuck on its first value. You can do this in
the terminal or ask your editor for the same project map, diagnostics and
diff. Only the CLI can apply the diff or run the app.

**CLI 3.2.6** works with **Forma 3.2.x**, including the **3.2.0** starters.
It adds `forma add` and `scaffold`, the fifth read-only tool in the project's
Model Context Protocol (MCP) server. The CLI and framework share a minor
version and ship on separate schedules. A minor mismatch gives `CLI-001`.

[Hands-on guide](https://getforma.dev/docs/3.2/agents/) ·
[Command reference](#commands) ·
[Release notes](https://github.com/getforma-dev/forma/blob/main/packages/cli/CHANGELOG.md)

## Install

Use Node.js 22 or later. For a Rust server, install Rust 1.85+ with Cargo.

### Existing app

In the app's `admin/` folder, next to `package.json`, pin the CLI and inspect
the project.

```sh
npm i -D -E @getforma/cli@3.2.6
npx --offline --no-install @getforma/cli info
```

Look for `match: yes` and compare each page's declared rendering mode with
the last build. If you expect server rendering and see `built browser`, you
can spot a stale build before debugging a handler.

### New app

Choose an unused directory name. This example also sets up Claude Code.
Omit `--agents claude` to use the CLI on its own, or
[choose another editor](#connect-an-editor).

```sh
npx -y @getforma/cli@3.2.6 new my-app --template minimal --agents claude
cd my-app/admin
npm ci
npm i -D -E @getforma/cli@3.2.6
npx --offline --no-install @getforma/cli info
```

Expect `/` and `/about`. The home page maps `admin/src/home/app.tsx` to a
Rust `HomeProps` with a `count: u32` field. Before the first build,
`built missing` is normal.

Run `npx --offline --no-install @getforma/cli <command>` in `admin/`, written
as `forma <command>` below. From the app root, the equivalent is
`node admin/node_modules/@getforma/cli/bin/forma.js <command>`.
Avoid `npx forma`. The unscoped npm package belongs to a different project.

In a TypeScript-only app, install beside its `package.json`. The Rust
steps, page and island generators, and project MCP setup require the full
stack layout with `Cargo.toml` at the app root and `package.json` in `admin/`.
`forma mcp` serves that layout only. For a TypeScript-only app, even one in a
folder named `admin/`, run `info`, `check` and `catalog diff` from your shell in
the folder that holds its `package.json`.

## Adding a page or an island

A repair shop wants to record walk-ins. Stay in `my-app/admin` for the
terminal examples. If you already added `/repairs`, [skip to the island](#preview-the-island).

### Preview the page

Start by previewing `/repairs` in the minimal app.

```sh
npx --offline --no-install @getforma/cli add page repairs --route /repairs
```

Paths in the diff are relative to the app root. Look for these three changes.

| File | Look for |
| --- | --- |
| `admin/src/repairs/app.tsx` | The new page component |
| `admin/build.ts` | The page entry, server rendering entry and route |
| `src/main.rs` | The props struct, page binding, route and request handler |

When the plan looks right, add `--write` to apply it.

```sh
npx --offline --no-install @getforma/cli add page repairs --route /repairs --write
```

### Preview the island

With the page in place, preview an interactive island from `my-app/admin`.

```sh
npx --offline --no-install @getforma/cli add island ArrivalCount --page repairs
```

This diff stays in `admin/src/repairs/app.tsx`. It adds the component,
its imports, its activation and a place to render it. Apply it and check the
running app.

```sh
npx --offline --no-install @getforma/cli add island ArrivalCount --page repairs --write
npx --offline --no-install @getforma/cli verify full
```

On the minimal starter you should now see `3 GETs` and `done: yes`. The
generated island toggles between **Open** and **Closed**. Follow the
[walk-in counter tutorial](https://getforma.dev/docs/3.2/agents/#turn-the-toggle-into-a-counter) to turn
it into a **Record arrival** button, then click twice and check that the
count reaches 2. This example keeps the count in memory until a reload.

### What the preview covers

Without `--write`, both commands leave the app untouched. The MCP `scaffold`
tool returns the same preview and has no write option. Long diffs can be
truncated and invisible characters escaped. Apply the complete plan by
running the CLI with `--write`. It writes the files, runs `forma check` and
returns the check's status. A finding after the write leaves the edits in
place for you to fix.

Use `--props "theme:String,count:u32"` on `add page` to declare typed data,
or `--island Toggle` to include an island in the same preview. Replace the
handler's placeholder values with real data. A TypeScript `number` maps to
Rust `f64` unless you name a more specific numeric type.

If the generator cannot locate the edit safely, `CLI-004` points to the
problem and gives a snippet where possible. On the `native-router` starter,
new pages stand outside the layout. You can add an island to an existing
server-rendered page such as `home`. For a browser-only page, a new page
inside a layout or an island on the layout itself, follow the recipe in the
`CLI-012` response.

With `forma mcp --docs-only`, `scaffold` returns `CLI-005` and points to
`add --help`. Use the terminal commands above without `--write` for a preview.

### Names and routes

Choose an unused page name and route. If your router uses constants or
computed paths, check those routes before applying the diff. The generator
can flag a matching literal path but cannot resolve every expression.

The generator uses ASCII for page names, routes and island names. For
example, use `soiree`, `/soiree` and `Etape` in the command. You can still
display “Soirée” and “Étape” on the page.

- Page names start with a lowercase letter. Use up to 40 lowercase letters,
  digits and underscores.
- Routes start with `/` and have up to 100 characters including slashes.
  Start each segment with a letter or digit. After that, letters, digits,
  `.`, `_`, `~` and `-` are allowed. Leave off the trailing slash.
- Island names start with an uppercase letter. Use up to 41 letters and
  digits in PascalCase.

For each prop name, the page generator requires 1 to 64 ASCII letters,
digits, `_` or `$`. A digit cannot come first. For example, use `prenom`
as the prop name and display the label `Prénom` on the page.

## Diagnose a counter that never changes

Suppose clicking **Record arrival** changes the signal but the number on
screen stays at 0. Check the app and look up the finding locally.

```sh
npx --offline --no-install @getforma/cli check
npx --offline --no-install @getforma/cli explain CHECK-101
```

`CHECK-101` points to a signal or memo read once where the view needs to
update. The component runs once. Passing a function lets Forma read the
signal again when it changes.

```tsx
// Reads the initial value once
<span>{count()}</span>

// Tracks changes to count
<span>{() => count()}</span>
```

After the edit, run `check` again. It uses the installed compiler, lint
checks and TypeScript without starting the app. Read any `n/a` lines to see
which layers were skipped. `explain` gives the cause and fix for a known
code, with examples when available. `forma docs recipes/add-island` opens
the bundled recipe even when you're offline.

## Connect an editor

If you used `--agents claude` above, open `my-app` in Claude Code and start
a new session. To connect an existing app or refresh its rules after a CLI
upgrade, run this from `admin/` with your choice of client.

```sh
npx --offline --no-install @getforma/cli agents --client claude
```

`agents` manages a Forma rules block in `AGENTS.md` and a reference to it
in `CLAUDE.md`. It also configures or prints the `forma-stack` MCP server
entry for the client you choose.

| `--client` | How to connect |
| --- | --- |
| `claude` | Claude Code reads `.mcp.json` at the app root or in `admin/`. Both entries are written. |
| `cursor` | Open the app root so Cursor can use `.cursor/mcp.json`. |
| `vscode` | Open the app root and enable `chat.mcp.workspaceRootConfig.enabled` to read the root `.mcp.json`. |
| `codex` or `claude-desktop` | Review and add the printed entry to your user configuration. It points to this app's installed CLI. |

Review changes before accepting a server in the client. Forma leaves
approval, trust and autostart settings to you. Start a new session after
changing the config. If the client disabled the entry, re-enable it first.
`agents --client claude --check` reports missing or stale files without
writing them. Add `--skill` during setup to copy the optional `forma-stack`
skill for any client in the table except Claude Desktop. A copy that another
CLI release wrote counts as stale. Forma overwrites no skill copy, and the
printed next step says how to refresh it.

### Five things to ask your agent

Before adding the repairs page, try this prompt.

> Use Forma’s `info` to find the registered pages and their Rust props.
> If `/repairs` is free, use `scaffold` to preview a page named `repairs`
> there. Show me the diff and explain where the handler supplies the data.
> Stop before editing files or running shell commands.

| Task | MCP tool | Example arguments |
| --- | --- | --- |
| Find the TSX entry and Rust type behind a page | `info` | `{}` |
| Locate static findings after an edit | `check` | `{}` |
| Understand a signal that stopped updating | `explain` | `{"code":"CHECK-101"}` |
| Read the project's bundled island recipe | `docs` | `{"target":"recipes/add-island"}` |
| Preview an island once the page exists | `scaffold` | `{"kind":"island","name":"ArrivalCount","page":"repairs"}` |

In an app with an A2UI catalog, `catalog_diff` says what changed since its last
release.

The client starts a local process and communicates over standard input and
output. From the app root the command is
`node admin/node_modules/@getforma/cli/bin/forma.js mcp`. Clients can also
use the absolute path. The installed CLI path selects the project. A global
or cached copy gives
`CLI-015`. The server can load the project's toolchain. It offers no tool
for writing files, running builds or starting the app. Your agent may have
its own editor or shell permissions.

For reference work, append `--docs-only` after `mcp` in the client arguments
and start a fresh session. `docs` and `explain` work without loading the
compiler or app code. The other tools stay listed and return `CLI-005`.

## Verify the change

A clean `forma check` is not done. For a full stack app, the CLI's
verification is complete when
`npx --offline --no-install @getforma/cli verify full` exits 0 in `admin/`.
Run it in a trusted project without production credentials. It executes the
frontend build and the app's `main()`.

| Command | What it checks |
| --- | --- |
| `forma check` | Static findings and, with TypeScript 5 or 6, your app's type errors, useful after each edit |
| `forma verify build` | The real frontend build, including its generated output |
| `forma verify full` | The frontend build, `cargo build --locked`, server startup and one GET per route without a parameter in build.ts |

Neither `verify` command runs TypeScript. An app with a type error can still
build and start, so `forma verify full` can exit 0 for it. Keep `forma check`
clean too, or run `npx tsc --noEmit` next to your `tsconfig.json`.

Allow time for the first Rust build. TypeScript-only apps stop after the
frontend checks. Test parameterized paths such as `/blog/:slug` with real
values, cover API and form routes separately, and exercise the UI in a
browser. Keep running your own test suite.

## Commands

```sh
forma info                              # project versions, pages, rendering modes and Rust props
forma check                             # static findings with source locations
forma verify build                      # run the frontend build
forma verify full                       # build and exercise the app
forma explain <CODE>                    # cause, fix and examples where available
forma docs [<slug>[#<anchor>]]          # bundled index, document or section
forma add page <name> --route <path>    # preview a server-rendered page
forma add island <Name> --page <page>   # preview an interactive island
forma agents [--client <client>]        # write rules and configure a client
forma new <name> --template minimal|native-router|dashboard [--agents <client>]
forma catalog build                     # write the files of the app's A2UI catalogs
forma catalog check                     # find what is out of date, or changed after its release
forma catalog diff [<old> [<new>]]      # what changed for a page and for a model
forma mcp                               # start the read-only server over stdio
```

Use `--help` for a command's flags, `--json` for structured output and
`forma --version` for the installed version.

- `forma check --no-types` skips TypeScript. `forma check --log <file|->`
  adds diagnostics from a captured server log. MCP accepts a file path only.
- `forma verify full --timeout <seconds>` changes the 540-second default.
- `forma docs --search <words>` searches the bundled guides. `forma docs recipes`
  lists the eight recipes.
- `forma catalog` is for an app that declares [A2UI catalogs](#a2ui-catalogs).
- `info`, `check` and `docs` accept `--cursor <n>` to continue a long response.

### A2UI catalogs

An A2UI catalog lists the components an agent may draw with. The app declares it
in a `catalog.ts`, and names that file in the `catalogs` list of `build.ts`. It
needs `@getforma/a2ui`, which is experimental. An app without a catalog gets one
sentence that says so. With `@getforma/build` 3.3 the list may also name the
standard catalog, `'@getforma/a2ui/basic'`, for a server that draws surfaces. It has
no files in the app, so these commands pass over it.

| Command | What it does |
| --- | --- |
| `forma catalog build` | Writes `generated/` beside each `catalog.ts`, as the frontend build does. |
| `forma catalog check` | Writes nothing. It finds a declaration that is refused, files that are out of date, a published catalog that changed without a new id, and a released document that was edited or deleted. |
| `forma catalog diff` | Compares two documents, and says whether a page built with the older one can draw what a newer server may send. |

`build` and `check` run the app's `catalog.ts`. `FORMA_CLI_NO_EXEC=1` turns both
off. `forma check` reads the list and runs nothing. They run that file in their own
process, so it must only declare. One that calls `process.exit(0)` ends the command
with status 0 and no answer, a timer that it leaves open keeps the command running,
and what it writes with `process.stdout.write` stands before the answer.

A released document is kept in `published/v1.json` beside `catalog.ts`. If someone
edits or deletes that file, only git can tell. So `forma catalog check` compares the
folder with the last commit, and says so when there is none. In CI the files are the
last commit, so name the branch that the change goes to, and fetch it first:

```sh
git fetch --depth=1 origin main
npx --offline --no-install @getforma/cli catalog check --since FETCH_HEAD
```

The files must hold that branch too, as the merge commit of a GitHub pull request does.
Otherwise a version released there in the meantime reads as gone.

`forma catalog diff` compares the newest released version with
`generated/catalog.json`. Name one or two documents to compare others, each by its
version (`v1`), its id or its path. An agent has the same as the MCP tool
`catalog_diff`. It reads only the two documents. So it knows the key of a list by the
sentence that `rows` adds to it, "No two rows share it.", and knows nothing of `keys`,
`state` and `derive`, which are not in a document.

## Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Successful command |
| 1 | The tool itself failed |
| 2 | Error findings or a refusal, including an unknown flag or code |
| 3 | An environment problem, such as a version mismatch, missing install, permission error, timeout or another verification in progress |

Notes and warnings never change the exit status.

## Codes

When the CLI suggests a next command, use it in the directory where you saw
the error. The table below gives general guidance. `forma explain <CODE>`
can explain CLI, CHECK and VERIFY codes even before you install app
dependencies or while fixing a version mismatch. For these codes, check and
verify findings also include a `doc.see` command such as
`forma explain CHECK-102`.

When Forma dependencies are missing, run `npm ci` if the install directory
contains a `package-lock.json` or `npm-shrinkwrap.json` that agrees with
`package.json`. Otherwise run `npm install`. In an app that pnpm or yarn
installed, use the command that the CLI prints: it is theirs. No install brings
a Forma package that `package.json` does not declare: `CLI-003` then prints the
line that adds it. A shared package or a monorepo root is no app of its own, so
run `forma` in the app's folder.

The printed command changes to the install directory when needed so npm can
resolve workspace packages. For example, a stack app with an admin lockfile
prints `cd admin && npm ci` at the app root. Forma's build packages and the
CLI are dev dependencies. Where npm leaves those out, for example with
`NODE_ENV=production` or with `omit=dev` in `.npmrc`, each npm install command
that the CLI suggests ends with `--include=dev`. The program of esbuild is an
optional dependency. Where npm's variables or the app's `.npmrc` leave those out,
for example with `omit=optional`, the command ends with `--include=optional`.

| Code | Exit | Meaning | Next |
| --- | --- | --- | --- |
| `CLI-001` | 3 | Version mismatch | `npm i -D -E @getforma/cli@<version> --include=dev` |
| `CLI-002` | 2 | Path outside the root or not resolvable | Check the path and use a file in the app |
| `CLI-003` | 3 | No app, a TypeScript-only app where a full stack one is needed, or missing dependencies | Check the working directory and restore the app dependencies |
| `CLI-004` | 2 | Ambiguous edit target | Check the named file and place the snippet by hand if supplied |
| `CLI-005` | 2 | Command disabled by `FORMA_CLI_NO_EXEC=1` or `--docs-only` | Review the allowed commands for this session |
| `CLI-006` | 3 | Timeout (`verify` defaults to 540 s, `new` allows 60 s) | Inspect the stalled step or adjust `verify full --timeout <seconds>` |
| `CLI-007` | 2 | Stale or browser-mode dist for an SSR page | Run the SSR build, or name the page in its route's `js` in `build.ts` |
| `CLI-008` | 2 | Server listened off loopback | Fix the bind in `src/main.rs` |
| `CLI-009` | 2 | Differing forma-stack entry in a client config, or a differing skill copy | Merge the forma-stack entry by hand |
| `CLI-010` | 3 | The network, a permission or a full disk stopped cargo or npm | `cargo fetch --locked` (with network approval) |
| `CLI-011` | 3 | `Cargo.lock` out of date | `cargo build` once, then re-run |
| `CLI-012` | 2 | Unsupported browser page or layout operation | `forma docs recipes/browser-page` or `forma docs recipes/add-layout` |
| `CLI-013` | 3 | Another verification may be using the app or its Cargo target directory | Check the reported process and wait for it to finish |
| `CLI-014` | 3 | A build step was stopped by a signal verify did not send (out of memory or killed) | Free memory or stop other builds, then run forma verify full again |
| `CLI-015` | 3 | The client launched a CLI outside a full stack app’s `admin/node_modules` | `node admin/node_modules/@getforma/cli/bin/forma.js mcp`, or your shell in a TypeScript-only app |
| `CLI-016` | 2 | Unknown docs slug or anchor | `forma docs` |
| `CLI-017` | 2 | Unsafe write target (symlink or hard link) | Check the named file: replace the link with a plain file, then re-run |
| `CLI-018` | 2 | Target directory already exists | Pick another name |
| `CLI-019` | 3 | Permission denied (cannot read or write here) | Fix the permissions on that path, or pick another path |
| `CLI-021` | 2 | Cannot edit this file safely (not UTF-8 text, or larger than forma reads) | Save `<file>` as UTF-8 text under 4 MiB (1 MiB for `forma add`), then re-run |

`forma catalog` reports what is wrong with a catalog as an error, and exits 2.
`forma explain` and [DIAGNOSTICS.md](https://github.com/getforma-dev/forma/blob/main/docs/DIAGNOSTICS.md#catalog-diagnostics)
explain each code.

| Code | Meaning |
| --- | --- |
| `FORMA_E_CATALOG_DECLARATION` | The declaration of a catalog is refused |
| `FORMA_E_CATALOG_PUBLISHED` | A published catalog changed without a new id |
| `FORMA_E_CATALOG_OUTDATED` | The generated files of a catalog are out of date |
| `FORMA_E_CATALOG_RELEASE_EDITED` | A released catalog document was edited |
| `FORMA_E_CATALOG_RELEASE_GONE` | A released catalog document is gone |

When a build, server or route check fails without a more specific Forma
code, `forma verify` reports a `VERIFY` finding and exits 2.

| Code | Meaning |
| --- | --- |
| `VERIFY-001` | The build script failed, for example on an esbuild error or a missing Tailwind input, or `package.json` does not parse |
| `VERIFY-002` | `cargo build` failed (rustc's own code, such as `E0308`, starts the message) |
| `VERIFY-003` | The app's server exited before verify finished its requests |
| `VERIFY-004` | A route answered with a non-200 status, or is not on the server's loopback origin |
| `VERIFY-005` | The server printed no `FORMA_LISTENING` line on stdout (30 s) |

## Development

Run these commands in `packages/cli` in the
[Forma repository](https://github.com/getforma-dev/forma/tree/main/packages/cli).
This package has its own `npm-shrinkwrap.json`, CI job and test suites
outside the root npm workspaces. Use npm 11 or older here, because npm 12
does not read `npm-shrinkwrap.json`. The committed lock includes the
development tools and the published one leaves them out. To make the
package as it is published, run
`node scripts/qualify-bridge.mjs --skip-e2e --out <folder>`, not `npm pack`.

```sh
npm ci --ignore-scripts
npm test                        # build, then run the default suites
npm run test:slow               # fresh apps and tarball size, needs the registry and Cargo
```

<details>
<summary>Focused tests and checks</summary>

```sh
npm test -- project versions             # project discovery and version matching
npm test -- check-fast entries render    # compiler, build.ts reader and renderer
npm test -- lint types                   # lint and TypeScript
npm test -- info rust-scan               # page discovery and Rust scan
npm test -- docs-bundle                  # bundled docs and references
npm test -- recipes skill                # eight recipes and the forma-stack skill
npm test -- mcp parity mcp-budget        # MCP results and CLI parity
npm test -- mcp-flags mcp-nonet          # binding, docs-only mode and network checks
npm test -- verify lifecycle exec-guard  # parsers and process lifecycle
npm test -- agents new                   # agent configuration and new apps
npm test -- catalog                      # A2UI catalogs, with the generator bundled from its source
npm test -- scaffold-                    # page and island diffs by template
node scripts/e2e.mjs                     # packed CLI and MCP tools in fresh 3.2.0 apps
node scripts/agent-e2e.mjs               # scripted terminal and MCP sessions
node scripts/check-block.mjs
node scripts/check-block.mjs --v0
node scripts/check-recipes.mjs
node scripts/check-skill.mjs
```

</details>

<details>
<summary>Implementation notes for contributors</summary>

### How each command is built

#### Project MCP server

The `forma-stack` server exposes `info`, `check`, `explain`, `docs`,
`scaffold` and `catalog_diff`. The path of the installed CLI selects the app, independently
of the client's working directory. A client launched at the app root can
use `node admin/node_modules/@getforma/cli/bin/forma.js mcp`. Other clients
can supply the absolute path to the same file. There is no `--root` option.
A global install or npx cache fails with `CLI-015`. If a worktree's
`admin/node_modules` links to another checkout, the named worktree still
selects the app. The server reports the dependency location on stderr at
startup.

The server speaks stdio only: it opens no socket and no listener, and never
re-executes another CLI (if the bin's version is not the one installed in
`admin/node_modules/@getforma/cli`, it refuses at startup with `CLI-001`). It
resolves the app's compiler, esbuild and typescript once per session and every
call reuses them, with TypeScript's warm program. One esbuild service serves
the session's calls and is never stopped under another call's build: it stops
when the session closes and no call holds it, and earlier only when a `check`
call abandons a bundle at its deadline or meets a service that died (at once
when no other call holds the service, otherwise when the last one lets go);
the next call starts a new one (D57, D65d). `forma mcp --docs-only`
serves `explain` and `docs` only and loads no compiler, TypeScript or app code;
`check`, `info`, `scaffold` and `catalog_diff` stay listed and answer `CLI-005`. The
first two give shell instructions. For the others, the command opens help. Follow the
working directory in the message. For a check with
a server log, run the local CLI from the app root so the relative log path
still points to the same file. If the message asks for the original path,
join `--log=` directly to the quoted path. This also works for names that
start with a dash. For example, run
`node admin/node_modules/@getforma/cli/bin/forma.js check --log="--opening shift.log"`
from the app root.

#### Editor configuration and app creation

`forma agents [--client claude|cursor|vscode|codex|claude-desktop] [--skill] [--check]`
(step 3.2) writes the Forma rules block into `AGENTS.md` at the app root,
between `<!-- BEGIN:forma-agent-rules 3.2.0 cli=<version> -->` and
`<!-- END:forma-agent-rules -->`, rendered from `templates/agents-block.md`;
every byte outside the markers stays as it was, and a second run writes
nothing. `CLAUDE.md` gains one `@AGENTS.md` line when it has none. Only a
named client gets files: `--client claude` merges the `forma-stack` server
into `.mcp.json` at the root (`node admin/node_modules/@getforma/cli/bin/forma.js mcp`)
and in `admin/` (`node node_modules/@getforma/cli/bin/forma.js mcp`), keeping
every other server, and prints the approve-and-restart step. `--client vscode`
merges it into the same root `.mcp.json`, with `"type": "stdio"`, for VS Code's
setting `chat.mcp.workspaceRootConfig.enabled`; an entry that claude wrote
gains the type and nothing else changes, and claude takes either for its own.
`--client cursor` merges it into `.cursor/mcp.json`, its path through
`${workspaceFolder}`. A file that is there without a `forma-stack` entry is
written again with the entry in it: its other servers and keys stay, laid out
anew, and a byte order mark goes. Keys that look like integers come first, and
a number may be written another way: -0 becomes 0, and one JavaScript cannot
hold exactly changes (one past its range becomes null). Of a key written twice
only the last stays. String escapes may also use an equivalent spelling.
`codex` and `claude-desktop` keep their MCP config at user
level, so forma prints an opt-in entry with the absolute path of this app's bin
and writes none. No approval, trust or autostart setting is ever written.
`--skill` copies the bundled `forma-stack` skill to where the client reads
project skills: `.claude/skills/forma-stack/` for claude,
`.agents/skills/forma-stack/` for codex and cursor, `.github/skills/forma-stack/` for vscode; claude-desktop has none. `--check` writes
nothing and exits 2 when a file is missing or stale. With or without `--skill`,
a named client's skill copy whose install lines name another CLI version is
stale too. One that differs from the shipped skill in another way is an `info` line, and
`CLI-009` with `--skill`. It runs nothing.

`forma new <name> --template minimal|native-router|dashboard [--agents <client>]`
(step 3.3) runs the exact `@getforma/create-app@3.2.0` this package depends on,
as `process.execPath` with an argv array, no shell and no prompts; create-app
copies the template and attempts the app's initial Git commit. The command
has a 60-second timeout (`CLI-006`). With `--agents` it then writes the agent files, left
for your next commit. The answer includes `dir`, `files[]`, `steps[]` and
`next[]`. The last item in `next[]` is the command you can paste in `admin/`,
`npx --offline --no-install @getforma/cli verify full`. The timing note in
`steps[]` explains that the first run compiles Rust. Allow 10 minutes or run
it in the background.

Their refusals: `CLI-004` when `AGENTS.md` does not hold exactly one BEGIN
and one END marker (keep one pair, then re-run) or has its END marker above
its BEGIN marker (move it below, then re-run); `CLI-009` when a different
`forma-stack` entry (or skill copy) is already there (merge by hand);
`CLI-017` when a target is a symlink, sits under one, or has more than one
hard link, and also when a target is a directory or a folder on the way to it
is a file (the refusal says which, and its next line is for that fault);
`CLI-018` when `forma new`'s folder already exists (it is left
untouched); and `CLI-019` (exit 3) when a file cannot be read (an `AGENTS.md`
with no read permission) or the folder or file cannot be written (permission
denied or a read-only file system); and `CLI-021` when `AGENTS.md` or
`CLAUDE.md` is not UTF-8 text (a UTF-16 or UTF-32 file, or one that holds NUL
bytes), or when a file `forma agents` would merge into is larger than forma
reads (4 MiB): save it as UTF-8 text under 4 MiB, then re-run. See the [code reference](#codes).

#### Page and island generation

`forma add page <name> --route /x [--props "a:String,n:u32"] [--island Name] [--write]`
and `forma add island <Name> --page <page> [--write]` share the planner
in `src/gen/plan.ts` with the MCP tool `scaffold`. It checks the app's
versions and dependencies. `src/gen/door.ts` formats each change for the
calling interface.

A page (`src/gen/page.ts`) is put in by anchors: each edit site in
`src/main.rs` and `admin/build.ts` is one line of the 3.2.0 templates, and a
missing or repeated one is `CLI-004`, whose snippet is the whole page, part by
part. A name that the code of the page uses and `src/main.rs` does not import
is `CLI-004` too, with the same snippet. So is an `Arc::new(AppState {` literal
that is not below `pages.finalize()` in its block, since the bind put in before
that line declares what the literal reads. Where `Cargo.toml` has no
`forma-ir`, which the code of the page uses, the snippet has a part for it: the
`cargo add` line that adds it. The page takes minimal's shape,
which reads its route's mode from the manifest, where the code of `src/main.rs`
(without its comments and strings) has all of minimal's marks of it
(`Option<PageHandle<`, `manifest.route(`, `RouteMode::`, `PageConfig {`,
`render_browser_shell(`, `state.manifest`; a path counts). `manifest.route(`
counts only in the fn that holds `pages.finalize()`, where the bind goes. Where
all the marks are there, this shape wins. Where they are not, the page takes
native-router's shape, every page bound, if `build.ts` plainly turns `ssr` on.
Anything else may leave a page to the browser in a form forma does not know:
`CLI-004`, with minimal's shape as the snippet. A refusal's routes line repeats
the last route's css where it is a list of plain names; else it takes the first
such list in `build.ts`, or `[]`, and a note says which. An app whose
`build.ts` turns no `ssr` on is `CLI-012`. The struct comes from the compiler's
`pagePropsRust`, vendored in `src/gen/props-rust.ts` and held byte-equal by a
test; a TS `number` is `f64` unless `--props` names a narrower Rust numeric
type (D31). On native-router the page is a standalone page outside the
navigation layout. An existing page folder is `CLI-018`; a name or route
already in use (routes compared as `forma info` compares them), a name
`src/main.rs` imports, binds or uses for a value (the route would serve that
local), a Rust keyword or an item it declares is a usage refusal. An import
local to an unrelated function remains available inside that function and
leaves the generated page name available at the edit sites.

An island (`src/gen/island.ts`) is put in by the page's syntax tree
(`src/gen/page-file.ts`): one `mount` of a function, whose page is one element.
Another shape is `CLI-004`, and so is a page that is no `.tsx`, since the
compiler reads an island's props from their types; a name that is taken in the
file, or registered by another page of the same navigation group (the build's
`BUILD-827`), is a usage refusal. A file that is not UTF-8 text, or is over
1 MiB, is `CLI-021`, and a link `CLI-017`.

Without `--write` the same app and arguments give the same bytes. The diff
shows each character that a terminal acts on or a reader cannot see as
`<U+XXXX>`, with one `info` line; `--write` keeps the true bytes, and inserted
lines end as the file's own do. `--write` stages every file before it renames
one (`writeAllSafe`), then runs the fast check, types layer included: the
answer's `check` is its `forma-check/1` object, or its refusal, and the exit
status is the check's. The answer stays within 12,000 characters: fewer
findings first, then a diff that says it is cut. So does a refusal with a long
snippet, except in the shell's text form, which prints all of it.

#### Static checks

`forma check [--no-types] [--cursor N] [--log <file|->]` (steps 1.2-1.5, 2.4) is built in
`src/commands/check.ts`: a static check that never runs app code. It reads
`admin/build.ts` without running it and reports three layers, in this order:

- `compiler`: each server-rendered entry through the app's own compiler and
  esbuild (`write:false`);
- `lint` (`src/core/lint.ts`): `CHECK-101`, a signal or memo that can change
  read once as a JSX child or non-event attribute (the rule of the 3.3
  compiler's `BUILD-304`, skipped when the installed compiler has it), on every
  entry and the modules it imports, by a relative path, an alias of
  `tsconfig.json` or the name of a package that npm links from inside the app
  (`src/core/app-imports.ts`; an import that the build drops, such as one whose
  names are used only as types, is not followed; a module, a folder or a linked
  package outside the app root is named in an info line, not read, and so is an
  import that leads to no file); `CHECK-102` (a note), a mounted SSR page
  missing from `ssrEntryPoints`; `CHECK-103` at the parser location when `build.ts` has a syntax error (exit 2), or a note for a valid `build.ts` whose
  entries are not a plain literal, or that has no `entryPoints`, so the check
  could not find the pages without running it and points to `forma verify build`;
  `CHECK-001` when a declared page entry is a directory or its path goes through a dangling link or link loop. An entry outside the app root keeps the containment skip. The same code reports a file that the build will open and that is not there: a browser
  page's entry, a relative import in its modules, or (a note) a navigation
  group's client; and an import that the build keeps of a file that esbuild has no
  loader for (`.svg`), wherever the file is and however the import is written, in
  esbuild's words; and a file of the app that a browser page's build loads and
  that the installed esbuild refuses by the loader of its extension: a syntax
  error, JSX or types in a `.js` file, or JSON with a comment or a trailing
  comma, which a `package.json` that the build of any page reads may not hold
  either;
- `types` (`src/core/types.ts`): the app's own TypeScript over its
  `tsconfig.json` with `noEmit`, each error as `TS<number>` at file:line:col,
  warm on a second call in the same process; `--no-types` skips it. It uses
  TypeScript's JavaScript API, which TypeScript 5 and 6 have and 7 has not:
  with `typescript` 7 the layer is `n/a`.

Everything prints through the one renderer (`src/core/render.ts`), which strips
and escapes all quoted project text. A layer the app has nothing for (no
compiler, no `build.ts`, no `typescript`) is `n/a`, with one info line; so is
a types layer that fails (a `typescript` without the JS API, an exception
inside TypeScript, or its worker out of time or memory), and the compiler and
lint findings are kept.

`forma check --log <file|->` (step 2.4, D59) adds a fourth layer, `log`: a
server startup log the agent captured (the app binary's stderr, or both streams
as `2>&1` writes them). Its BIND, LOAD, RENDER, MANIFEST, HEAD and FRAME lines
become findings from tracing on either stdout or stderr through verify's parser (`src/core/bind-parse.ts`), so
`forma verify full` and `forma check --log` give the same findings for the same
lines, a BIND finding with its route, props path and both locations (`ts` and
`rust`). The log is untrusted data (`src/core/log-input.ts`): a file must be
inside the app root (`CLI-002` otherwise; `CLI-019`, exit 3, when a permission
denies the file or a folder on its path), `-` reads stdin (the MCP `check`
tool takes a path only), at most 1 MiB is read (a longer log is cut at its last
whole line, with an info line), invalid UTF-8 becomes U+FFFD, lines without a
code are never echoed, and nothing in it runs.

No layer opens a file that is not a regular file (a FIFO, a device) or is
over its size cap, so `check` always answers (`src/core/source-guard.ts`). A
page whose entry, a module it imports, or a `tsconfig.json`, `jsconfig.json`
or `package.json` between it and the app root is such a file is skipped with
one info line (the cap is 4 MiB a file); anything else esbuild would load is
refused the same way. A `tsconfig.json` like that makes the types layer `n/a`,
and TypeScript sees any other such file (over 16 MiB there) as missing, named
in one info line.

`forma check` exits 2 only when an error-severity finding exists (D45). Notes
and warnings (`CHECK-102`, `CHECK-103`, `CHECK-001` of a navigation group's
client, a non-strict compiler note, a TypeScript warning) are listed, but the
check exits 0 with `ok: true` (`done` stays false).

#### A2UI catalogs

`forma catalog` is built in `src/commands/catalog.ts`. `build` and `check` call
`runCatalogs` of the app's own `@getforma/build/catalogs`, which bundles and runs each
`catalog.ts` and calls `writeCatalog` of the app's own `@getforma/a2ui`, so the CLI
holds no copy of either. This is the app's own code, in this process. `check` then asks
git for the released documents of a commit (`src/core/catalog-history.ts`): `rev-parse`,
`ls-tree` and `cat-file` only, which run no hook and no filter. For both reasons the
command is in `EXEC_ALLOWED`, and has no MCP tool.

`diff` (`src/core/catalog-diff.ts`) reads two documents inside the app root and runs
nothing, so the MCP tool `catalog_diff` is the same code. It says that an older page draws
a change only where everything the newer document allows was allowed before. Its test
holds that against the check that a page runs on a message.

The five codes and their words are in `src/core/catalog-codes.ts`. A test holds them equal
to `docs/DIAGNOSTICS.md`.

#### Project inspection

`forma info` lists each page `admin/build.ts` declares: its routes, the mode
build.ts declares (`ssr` or `browser`), the mode the last build left in
`admin/dist/manifest.json` (`ssr`, `browser` or `missing`), its entry and the
`#[derive(PageProps)]` struct it binds in the app's crate or in one inside the app
that `Cargo.toml` names by path (a read-only text scan, `src/core/rust-scan.ts`;
never cargo). Navigation groups show their owners and,
from the manifest, their outlets. A page declared `ssr` that the last build left
in browser mode is flagged `CLI-007` with the SSR build as the next line,
written for the folder the command ran in (`npm run build:ssr` in `admin/`,
`npm --prefix admin run build:ssr` at the app root). What
cannot be read is `unknown` or `missing`, never a guess. A navigation layout
owner (the native-router shell at `/_layout`) is never an HTTP route: it carries
`layout_owner: true` and reads `layout (not a route)` even before the first
build, never "route not in main.rs".

A flag never fails `forma info` (decision D45): a `CLI-007` page keeps exit 0
and adds its next line. Only a version mismatch (`CLI-001`) or a refusal
changes the exit status.

The whole answer stays within the renderer's 12,000-character cap, text and
JSON alike, as `forma check` does: at most 200 pages from `--cursor`, at most
32 navigation groups, 64 owners and 64 outlets per group, 64 routes per page
and 64 fields per struct, then fewer until it fits. Any cut sets `truncated: true` and says what
was left out in an `info` line; `pages_total` counts every page, and when more
pages follow, `cursor` and a `forma info --cursor <n>` next line name the rest.

#### Build and server verification

`forma verify build|full [--timeout s] [--json]` in `src/commands/verify.ts`
runs the app's `build:ssr` script if available or falls back to `build`.
For a full stack app, `verify full` continues with `cargo build --locked`,
the app binary on a free loopback port and one GET per route without a parameter in build.ts. BUILD, BIND (with the TypeScript and Rust locations), LOAD,
RENDER and rustc findings come back in `forma-verify/1`, with the count of errors as
`errors`, the `dist` mode it leaves, `stale:true` when an input changed mid-run,
and, where a failed step has a finding with no place, the last lines its tool
printed as `output` (its `step` and `lines`). Every child runs in its
own process group, recorded in `target/forma-cli/verify.pid` and watched by a
stdin-EOF watchdog, so killing the CLI leaves no process behind. One verify
runs per app: it holds `target/forma-cli/verify.pid.lock` (an exclusive
create) for the whole run, and a second one while the first is alive (or may
be: its identity cannot be read) is refused with `CLI-013` (exit 3) and
touches nothing of the first; a lock whose owner is dead is broken and taken.
Its lock and pidfile go under the safe-write controls: a `target/` or
`target/forma-cli/` that is a symlink is refused with `CLI-017` (exit 2)
before anything is written, even when the link points inside the app root.
An app whose `target/` is a link (to another disk, say) cannot run
`forma verify` until `target/` is a real folder. Where verify cannot create
its files (a read-only app root) it refuses `CLI-019` (exit 3).
It requests only paths on the server's own loopback origin, taken from a
`FORMA_LISTENING` URL that must be plain http on 127.0.0.1, localhost or
[::1] (localhost is probed as 127.0.0.1, then [::1], never resolved).
`FORMA_CLI_NO_EXEC=1` refuses it (`CLI-005`); never run it with production
credentials in the environment: the app's `main()` runs.

### The bundled knowledge, skill and block

`knowledge/3.2.0/docs/` holds the bundled docs (`forma docs`). The mono docs
regenerate from tag v3.2.0 with `npm run bundle-knowledge -- --tag v3.2.0`; the
getforma-site guides change only by an explicit re-vendor from a site commit:

```sh
npm run bundle-knowledge -- --tag v3.2.0 --vendor-site <site checkout> --commit <sha>
```

`knowledge/3.2.0/recipes/` holds the eight recipes (`forma docs recipes`,
`forma docs recipes/<name>`), written by hand for apps made by
`create-app@3.2.0`. They are the source: edit a recipe, then rerun
`npm run bundle-knowledge -- --tag v3.2.0`, which carries them, writes
`recipes/index.json` and rehashes the manifest (`--check` fails until you do).
Each recipe stays within 1,200 tokens, estimated as ceil(characters / 4).

`skills/forma-stack/SKILL.md` is the portable skill for 3.2.6: the install
lines, the CLI loop and the done rule.

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.

</details>
