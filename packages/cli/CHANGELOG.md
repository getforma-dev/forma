# Changelog

## [Unreleased]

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
