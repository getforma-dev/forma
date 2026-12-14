# @getforma/cli

The `forma` command for Forma Stack 3.2 applications and the coding agents that
work in them. In an app made by `@getforma/create-app` it:

- shows the app's pages, routes, rendering modes and Rust props structs;
- checks the app in seconds without running it (compiler, lint, TypeScript);
- builds and runs the app for real, and says when the work is done;
- explains every diagnostic code, with a failing and a passing example;
- reads the Forma docs and recipes of the app's version from its own files,
  with no network;
- adds a page, or an island in one, as a diff or written to the files;
- writes the Forma rules for coding agents into the app's `AGENTS.md`.

The CLI is installed in the app at an exact version. Its minor is the app's
Forma minor: `@getforma/cli` 3.2.x works on an app that pins Forma 3.2.x and
refuses any other with `CLI-001`.

For coding agents, see also <https://getforma.dev/docs/3.2/agents/>.

## Install

In an existing app, in its `admin/` folder (the one that holds `package.json`):

```sh
npm i -D -E @getforma/cli@3.2.3
npx --offline --no-install @getforma/cli agents --client claude
```

The second line writes the Forma rules into `AGENTS.md`, an `@AGENTS.md` line
into `CLAUDE.md`, and the client's MCP config, so that its next session has
forma's read-only tools. `--client` takes `claude`, `cursor`, `vscode`, `codex`
and `claude-desktop`; the last two keep that config at user level, so forma
prints the entry to add.

Run the tool in `admin/` as `npx --offline --no-install @getforma/cli <command>`,
written `forma <command>` below. At the app root the same command is
`node admin/node_modules/@getforma/cli/bin/forma.js <command>`. Never run
`npx forma` or install `forma`: that unscoped npm package is not Forma.

A new app, from an empty folder:

```sh
npx -y @getforma/cli@3.2.3 new my-app --template minimal --agents claude
```

It needs Node.js 22 or later; `forma verify full` also needs cargo.

## Commands

```sh
forma info                       # the app: root, versions, pages, routes, modes, Rust props structs, navigation groups
forma check                      # static check, runs nothing: compiler, lint and TypeScript findings at file:line
forma verify build               # the frontend build, with its findings
forma verify full                # the done command: frontend build, cargo build --locked, the server, one GET per route without a parameter in build.ts
forma explain <CODE>             # why, the fix, and a failing and a passing example
forma docs [<slug>[#<anchor>]]   # the bundled docs: the index, a document or a section; --search <words>
forma add page <name> --route <path>   # a page that Rust renders: the diff; --write writes it and checks the app
forma add island <Name> --page <page>  # an island in such a page: the diff; --write writes it and checks the app
forma agents [--client <client>] # AGENTS.md rules and the @AGENTS.md line; --check reports and writes nothing
forma new <name> --template minimal|native-router|dashboard [--agents <client>]
forma mcp                        # the read-only tools (info, check, explain, docs, scaffold); the client starts it, from the config forma agents writes
```

forma reads a Rust server only where `Cargo.toml` stands beside
`admin/package.json`.

`--json` gives machine output and `--help` lists a command's flags;
`forma --version` prints the version. More flags: `forma check --no-types`
skips the TypeScript layer and `forma check --log <file|->` reads a captured
server log; `forma verify full --timeout <seconds>` (default 540);
`forma add page --props "theme:String,count:u32" --island Toggle`;
`forma agents --client claude --skill` also copies the `forma-stack` skill;
`forma info --cursor <n>`, `forma check --cursor <n>` and
`forma docs --cursor <n>` continue a cut answer. The recipes are
`forma docs recipes` and `forma docs recipes/<name>`.

## Adding a page or an island

```sh
forma add page settings --route /settings --props "theme:String,count:u32" --island Toggle --write
forma add island Clock --page settings --write
```

Without `--write`, each prints the diff and writes nothing; its paths start at
the app root, so that is where `git apply` takes it. With `--write`, all the
files are written or none, and the answer holds `forma check`'s, with its exit
status. Neither runs anything of the app. A coding agent with the MCP tools
gets the same diff from `scaffold`, which never writes. If the diff exceeds the
answer cap, `next` gives the app-local `npx --offline --no-install @getforma/cli`
command to apply the complete edit from the app root.

With `forma mcp --docs-only`, a `scaffold` request points to `add --help`.
That command shows the available options. To preview the diff, run
`forma add page` or `forma add island` with the arguments above and omit
`--write`.

`forma add page` makes `admin/src/<name>/app.tsx`, its three lines in
`admin/build.ts`, and in `src/main.rs` the props struct, the bind, the route
and the handler. The handler passes empty values: give it the real ones. A
number is `f64` in Rust unless `--props` names another numeric type.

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

`forma add island` edits the page's own file: the component, its name in
`activateIslands`, what it needs from `@getforma/core`, and `<Clock />` at the
end of the page's root element. The component is a button that opens a line of
text, to make into yours.

Both know the shapes of the 3.2 templates. In a file of another shape they
refuse with `CLI-004`, write nothing, and print the code to place by hand: all
of the page or the island, each part with its place. A `CLI-004` that prints no
code says in its next line what to put right first: a `build.ts` that does not
parse or has two entries for the page, or a page that is no `.tsx`. A page
inside a native router's layout, that layout itself, and a page that the
browser renders are `CLI-012`, with the recipe to read.

## The loop, and done

1. `forma info`, once: the pages, their modes and their Rust structs.
2. Edit, then `forma check`. Fix each finding at its file:line;
   `forma explain <CODE>` and `forma docs <slug>` say how. Repeat until clean.
3. The work is done only when
   `npx --offline --no-install @getforma/cli verify full` exits 0 in `admin/`.
   The first run compiles Rust: allow 10 minutes, or run it in the background.

A clean `forma check` is not done: only `verify full` builds the app, starts
its server and requests each route without a parameter in build.ts (open one
like `/blog/:slug`, and the other routes of `src/main.rs`, yourself). It runs
the app's `main()`, so never run it with production credentials in the
environment.

## Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Clean |
| 1 | The tool itself failed |
| 2 | Error findings, or a refusal (an unknown flag or code included) |
| 3 | The environment is wrong: a version mismatch (`CLI-001`), no app or no install (`CLI-003`), a permission, a timeout, another verify running |

Notes and warnings never change the exit status.

## Codes

Every refusal names its code and the next line to run, and
`forma explain <CODE>` explains each one. The next line a command prints is
written for the fault and the folder at hand; the table gives each code's
general one. Explanations for CLI, CHECK and VERIFY codes are available before
installing app dependencies and while fixing a version mismatch.
Check and verify findings for CHECK, VERIFY and CLI codes also include a
`doc.see` command, such as `forma explain CHECK-102`.

When Forma dependencies are missing, run `npm ci` if the install directory
contains `package-lock.json` or `npm-shrinkwrap.json`. Otherwise run `npm install`.
The printed command changes to the install directory when needed so npm can
resolve workspace packages. For example, a stack app with an admin lockfile
prints `cd admin && npm ci` at the app root.

| Code | Exit | Meaning | Next |
| --- | --- | --- | --- |
| `CLI-001` | 3 | Version mismatch | `npm i -D -E @getforma/cli@<version>` |
| `CLI-002` | 2 | Path outside the root or not resolvable | |
| `CLI-003` | 3 | No app, or no install | `npm ci` |
| `CLI-004` | 2 | Cannot place the edit for certain | Place the printed snippet by hand |
| `CLI-005` | 2 | Execution disabled (`FORMA_CLI_NO_EXEC=1`, `--docs-only`) | |
| `CLI-006` | 3 | Timeout (default 540 s) | Re-run the command in the background |
| `CLI-007` | 2 | Stale or browser-mode dist for an SSR page | Run the SSR build, or name the page in its route's `js` in `build.ts` |
| `CLI-008` | 2 | Server listened off loopback | Fix the bind in `src/main.rs` |
| `CLI-009` | 2 | Differing forma-stack entry in a client config, or a differing skill copy | Merge the forma-stack entry by hand |
| `CLI-010` | 3 | The network, a permission or a full disk stopped cargo or npm | `cargo fetch --locked` (with network approval) |
| `CLI-011` | 3 | `Cargo.lock` out of date | `cargo build` once, then re-run |
| `CLI-012` | 2 | Shape the generator does not cover (router layouts) | `forma docs recipes/add-layout` |
| `CLI-013` | 3 | Another forma verify is using this app or its Cargo target directory | Wait for it (the next line names its pid); if none is running, delete the file the next line names (`target/forma-cli/verify.pid.lock`) |
| `CLI-014` | 3 | A build step was stopped by a signal verify did not send (out of memory or killed) | Free memory or stop other builds, then run forma verify full again |
| `CLI-015` | 3 | `forma mcp` started outside `<root>/admin/node_modules` | `node admin/node_modules/@getforma/cli/bin/forma.js mcp` |
| `CLI-016` | 2 | Unknown docs slug or anchor | `forma docs` |
| `CLI-017` | 2 | Unsafe write target (symlink or hard link) | Check the named file: replace the link with a plain file, then re-run |
| `CLI-018` | 2 | Target directory already exists | Pick another name |
| `CLI-019` | 3 | Permission denied (cannot read or write here) | Fix the permissions on that path, or pick another path |
| `CLI-021` | 2 | Cannot edit this file safely (not UTF-8 text, or larger than forma reads) | Save `<file>` as UTF-8 text under 4 MiB (1 MiB for `forma add`), then re-run |

`forma verify` reports a failure that carries no Forma code (BUILD, BIND, LOAD,
RENDER or rustc) as a `VERIFY` finding, exit 2:

| Code | Meaning |
| --- | --- |
| `VERIFY-001` | The build script failed, for example on an esbuild error or a missing Tailwind input, or `package.json` does not parse |
| `VERIFY-002` | `cargo build` failed (rustc's own code, such as `E0308`, starts the message) |
| `VERIFY-003` | The app's server exited before verify finished its requests |
| `VERIFY-004` | A route answered with a non-200 status, or is not on the server's loopback origin |
| `VERIFY-005` | The server printed no `FORMA_LISTENING` line on stdout (30 s) |

## Development

The package stays outside the repository's npm workspaces until 3.3.0, with
its own `npm-shrinkwrap.json` and CI job.

```sh
npm ci --ignore-scripts
npm run build
npm test                               # builds, then runs every suite
npm test -- project versions           # step 1.1's suites
npm test -- check-fast entries render  # steps 1.2 and 1.3: compiler layer, build.ts reader, renderer
npm test -- lint types                 # steps 1.4 and 1.5: CHECK-101/102, the TypeScript layer
npm test -- info rust-scan             # step 1.7: the app's shape and the Rust scan
npm test -- docs-bundle                # step 3.1: forma docs, the docs bundle, doc pointers
npm test -- recipes skill              # step 3.4: the eight recipes, their validator, the forma-stack skill
npm test -- mcp parity mcp-budget      # step 5.1: the MCP door, its parity with the CLI, its budgets
npm test -- mcp-flags mcp-nonet        # step 5.2: binding, one resolution per session, --docs-only, no network
npm test -- verify lifecycle exec-guard  # steps 2.1-2.3: parsers, process lifecycle, the exec guard
npm test -- agents new                 # steps 3.2 and 3.3: forma agents, forma new (templates from the pinned create-app)
npm test -- scaffold-                  # steps 6.1-6.3: forma add and the tool scaffold, golden diffs per template
npm run test:slow                      # check, verify and forma mcp on scaffolded 3.2.0 templates (needs the registry and cargo), tarball size
node scripts/e2e.mjs                   # every command and MCP tool, on the packed CLI in fresh 3.2.0 apps
node scripts/agent-e2e.mjs             # step 5.3: a scripted agent's session, through the shell and through .mcp.json
node scripts/check-block.mjs           # the agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
node scripts/check-recipes.mjs         # the recipes: budget, links, commands, target template
node scripts/check-skill.mjs           # the forma-stack skill
```

### How each command is built

`forma mcp` serves the read-only tools of the command table (`info`, `check`,
`explain`, `docs` and `scaffold`) to an MCP client over stdio, as the server
`forma-stack`. It serves the app it is installed in and nothing else, so a
client launches it from the app root with
`node admin/node_modules/@getforma/cli/bin/forma.js mcp`; run from anywhere
else (an npx cache, a global install, this checkout) it refuses with `CLI-015`.
It has no `--root` flag (D53): a client that needs an absolute line uses the
absolute path of the app's `admin/node_modules/@getforma/cli/bin/forma.js`,
and that path fixes the root. In a worktree whose `admin/node_modules` links to
another checkout's, it still serves the worktree the path names, and prints
one line to stderr at startup that names where its `admin/node_modules` come
from.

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
`check`, `info` and `scaffold` stay listed and answer `CLI-005`. The first two
give shell instructions. For `scaffold`, the command opens help. Follow the
working directory in the message. For a check with
a server log, run the local CLI from the app root so the relative log path
still points to the same file. If the message asks for the original path,
join `--log=` directly to the quoted path. This also works for names that
start with a dash. For example, run
`node admin/node_modules/@getforma/cli/bin/forma.js check --log="--opening shift.log"`
from the app root.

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
nothing and exits 2 when a file is missing or stale. It runs nothing.

`forma new <name> --template minimal|native-router|dashboard [--agents <client>]`
(step 3.3) runs the exact `@getforma/create-app@3.2.0` this package depends on,
as `process.execPath` with an argv array, no shell and no prompts; create-app
copies the template and makes the app's first git commit within 60 s
(`CLI-006`). With `--agents` it then writes that client's agent files, left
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
reads (4 MiB): save it as UTF-8 text under 4 MiB, then re-run. Every code is
in the table below.

`forma add page <name> --route /x [--props "a:String,n:u32"] [--island Name] [--write]`
and `forma add island <Name> --page <page> [--write]` (steps 6.1 and 6.2), and
the MCP tool `scaffold` (6.3), share one planner, `src/gen/plan.ts`: it reads
the nearest app, checks its versions and its install, and gives each file's
change, in the words of the door that asks (`src/gen/door.ts`).

A page (`src/gen/page.ts`) is put in by anchors: each edit site in
`src/main.rs` and `admin/build.ts` is one line of the 3.2.0 templates, and a
missing or repeated one is `CLI-004`, whose snippet is the whole page, part by
part. A name that the code of the page uses and `src/main.rs` does not import
is `CLI-004` too, with the same snippet. So is an `Arc::new(AppState {` literal
that is not below `pages.finalize()` in its block, since the bind put in before
that line declares what the literal reads. The page takes minimal's shape,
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

`forma check [--no-types] [--cursor N] [--log <file|->]` (steps 1.2-1.5, 2.4) is built in
`src/commands/check.ts`: a static check that never runs app code. It reads
`admin/build.ts` without running it and reports three layers, in this order:

- `compiler`: each server-rendered entry through the app's own compiler and
  esbuild (`write:false`);
- `lint` (`src/core/lint.ts`): `CHECK-101`, a signal or memo that can change
  read once as a JSX child or non-event attribute (the rule of the 3.3
  compiler's `BUILD-304`, skipped when the installed compiler has it), on every
  entry and the modules it imports (one outside the app root is named in an info
  line, not read); `CHECK-102` (a note), a mounted SSR page
  missing from `ssrEntryPoints`; `CHECK-103` at the parser location when `build.ts` has a syntax error (exit 2), or a note for a valid `build.ts` whose
  entries are not a plain literal, or that has no `entryPoints`, so the check
  could not find the pages without running it and points to `forma verify build`;
  `CHECK-001` when a declared page entry is a directory or its path goes through a dangling link or link loop. An entry outside the app root keeps the containment skip. The same code reports a file that the build will open and that is not there: a browser
  page's entry, a relative import in its modules, or (a note) a navigation
  group's client; and a relative import the build keeps of a file esbuild has
  no loader for (`.svg`), in esbuild's words;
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

`forma verify build|full [--timeout s] [--json]` (steps 2.1-2.3,
`src/commands/verify.ts`) is the one command that executes, and `verify full`
is the done command: the app's `build:ssr` (else `build`) script through npm,
then `cargo build --locked`, then the app binary on a free loopback port and
one GET per route without a parameter in build.ts. BUILD, BIND (with the TypeScript and Rust locations), LOAD,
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

`skills/forma-stack/SKILL.md` is the portable skill for 3.2.3: the install
lines, the CLI loop and the done rule.

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
