# @getforma/cli

The `forma` command for Forma Stack applications and the coding agents that
work in them: it finds the app, checks that its installed Forma packages and
crates match the CLI's own minor, and (in later steps) checks, verifies and
explains Forma code, and writes the managed `AGENTS.md` block.

**Unreleased.** The package is marked `private` until its release wiring lands
(plan step 4.1); nothing here is on npm yet. It stays outside the repository's
npm workspaces until 3.3.0, with its own `npm-shrinkwrap.json` and CI job.

For coding agents today, read the agents page:
<https://getforma.dev/docs/3.2/agents/>.

## What works now

```sh
forma info [--json]     # app root, mode (stack or TypeScript-only), versions, match
forma --version
```

`forma check` (steps 1.2 and 1.3) is built in `src/commands/check.ts`: a static
check that never runs app code. It reads `admin/build.ts` without running it,
runs each server-rendered entry through the app's own compiler and esbuild
(`write:false`), and prints through the one renderer (`src/core/render.ts`),
which strips and escapes all quoted project text. It joins the command table
in a follow-up change.

`forma verify build|full [--timeout s] [--json]` (steps 2.1-2.3,
`src/commands/verify.ts`) is the one command that executes, and `verify full`
is the done command: the app's `build:ssr` (else `build`) script through npm,
then `cargo build --locked`, then the app binary on a free loopback port and
one GET per route. BUILD, BIND (with the TypeScript and Rust locations), LOAD,
RENDER and rustc findings come back in `forma-verify/1`, with the `dist` mode it
leaves and `stale:true` when an input changed mid-run. Every child runs in its
own process group, recorded in `target/forma-cli/verify.pid` and watched by a
stdin-EOF watchdog, so killing the CLI leaves no process behind. One verify
runs per app: it holds `target/forma-cli/verify.pid.lock` (an exclusive
create) for the whole run, and a second one while the first is alive (or may
be: its identity cannot be read) is refused with `CLI-013` (exit 3) and
touches nothing of the first; a lock whose owner is dead is broken and taken.
It requests only paths on the server's own loopback origin, taken from a
`FORMA_LISTENING` URL that must be plain http on 127.0.0.1, localhost or
[::1] (localhost is probed as 127.0.0.1, then [::1], never resolved).
`FORMA_CLI_NO_EXEC=1` refuses it (`CLI-005`); never run it with production
credentials in the environment: the app's `main()` runs.

Exit status: 0 clean, 1 tool failure, 2 diagnostics or refusal (an unknown
flag included), 3 environment (version mismatch `CLI-001`, no app or no
install `CLI-003`). Every refusal names its code and the next line to run.

| Code | Exit | Meaning | Next |
| --- | --- | --- | --- |
| `CLI-001` | 3 | Version mismatch | `npm i -D -E @getforma/cli@<version>` |
| `CLI-002` | 2 | Path outside the root | |
| `CLI-003` | 3 | No app, or no install | `npm ci` |
| `CLI-004` | 2 | Anchor not unique | Place the printed snippet by hand |
| `CLI-005` | 2 | Execution disabled (`FORMA_CLI_NO_EXEC=1`, `--docs-only`) | |
| `CLI-006` | 3 | Timeout (default 540 s) | Re-run the command in the background |
| `CLI-007` | 2 | Stale or browser-mode dist for an SSR page | Run the SSR build |
| `CLI-008` | 2 | Server listened off loopback | Fix the bind in `src/main.rs` |
| `CLI-009` | 2 | Differing forma-stack entry in a client config | Merge the forma-stack entry by hand |
| `CLI-010` | 3 | cargo or npm network or permission failure | `cargo fetch --locked` (with network approval) |
| `CLI-011` | 3 | `Cargo.lock` out of date | `cargo build` once, then re-run |
| `CLI-012` | 2 | Shape the generator does not cover (router layouts) | `forma docs recipes/add-layout` |
| `CLI-013` | 3 | Another forma verify is running in this app | Wait for it (the next line names its pid); if none is running, delete the file the next line names (`target/forma-cli/verify.pid.lock`) |
| `CLI-014` | 3 | A build step was stopped by a signal verify did not send (out of memory or killed) | Free memory or stop other builds, then run forma verify full again |

## Development

```sh
npm ci --ignore-scripts
npm run build
npm test                               # builds, then runs every suite
npm test -- project versions           # step 1.1's suites
npm test -- check-fast entries render  # steps 1.2 and 1.3: compiler layer, build.ts reader, renderer
npm test -- verify lifecycle exec-guard  # steps 2.1-2.3: parsers, process lifecycle, the exec guard
npm run test:slow                      # check and verify on scaffolded 3.2.0 templates (needs the registry and cargo)
node scripts/check-block.mjs           # the 3.2.1 agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
```

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
