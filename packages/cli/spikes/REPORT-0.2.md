# Spike 0.2: verify on unchanged published 3.2.0 apps

_Saved verbatim by the coordinator from the spike agent's final report (2026-12-10); the harness refused report-file writes from subagents._

Spike 0.2 ran on unchanged published 3.2.0 apps (minimal, native-router, dashboard), macOS only. All three clean apps build, reach FORMA_LISTENING on 127.0.0.1 with FORMA_PORT=0, return 200 on every real manifest route, and stop on SIGTERM to the process group.

Main numbers: a cold verify takes about 14-15.5 s, almost all of it a 12.3-12.8 s cold cargo build. A warm verify takes about 1.1-1.5 s, mostly the frontend build; a no-op cargo build is 69-76 ms. A TS-only edit needs no cargo rebuild in debug: rust-embed reads admin/dist from disk.

BIND drift exits 1 on stderr before FORMA_LISTENING, in the props Display format. The TypeScript location is a basename only (app.tsx:L:C); the Rust location is crate-relative.

Casing: the PageProps derive camelCases Rust field names, so TS doneCount against Rust done_count matches. The trap is snake_case in TS, which gives BIND-101 and lists the Rust fields as ["count","doneCount"]. An extra Rust field is BIND-201, a WARN tracing line on stdout with ANSI codes; the server still starts.

A minimal app after npm run build starts silently and serves 200 browser shells. Only the manifest shows it: routes have mode "browser" and no ir. That is the CLI-007 signal.

Orphans: a kill -9 of a naive parent leaves cargo and the server running, and the orphan cargo holds the target-dir lock. Giving each child its own group plus a pidfile and reaping the stale group on the next run fixes this (285 ms, no lock wait). Adding a stdin-EOF watchdog leaves no survivors at all.

The brief asked for packages/cli/spikes/REPORT-0.2.md, but the harness refused the Write ('Subagents should return findings as text'). I did not get around that. The full report content is below, ready for the coordinator to save.

REPORT-0.2 CONTENT (for the coordinator to save as packages/cli/spikes/REPORT-0.2.md):

# Spike 0.2: verify full on unchanged published 3.2.0 apps
Host: macOS 26.1 (Darwin 25.1.0), MacBookPro18,1, 10 cores, Node 24.22.0, npm 11.19.1, cargo 1.93.1, CARGO_BUILD_JOBS=4. Other agents' cargo builds ran at the same time. Ubuntu and Windows were not available, so their numbers are still open.
Commands: node packages/cli/spikes/verify.mjs all --work <work>/spikes-work/0.2 --only smoke | ts-edit,drift,browser-mode | drift [--case snake-in-ts] | browser-mode | orphans. Every run exited 0.

## 1 Clean apps (cold/warm)
| App | Script | Frontend | Cargo | To listen | GETs |
|---|---|---|---|---|---|
| minimal | build:ssr | 872/755 ms | 12,446 ms (106 units) / 69 ms | 619/331 ms | / 200, /about 200 |
| native-router | build:ssr | 1,994/1,027 ms | 12,837/76 ms | 354/341 ms | / 200, /about 200, /_layout 404 |
| dashboard | build | 2,060/655 ms | 12,272/71 ms | 343/328 ms | / 200 |
- SIGTERM to the group stops the server in 6-43 ms.
- The navigation Accept header (application/vnd.forma.navigation+json) gets a JSON 200 from native-router. minimal and dashboard ignore it and send HTML.
- /_layout is the navigation owner with outlet "main", not an HTTP route; skip routes whose navigation.outlet is non-null.
- The dashboard manifest lists only "/", though main.rs serves more routes.
- Server logs (tracing) go to stdout, with ANSI codes even when piped.

## 2 TS-only edit
No cargo rebuild is needed in debug. After build:ssr the old binary serves the new markup, and cargo then reports every unit fresh in 100 ms. Reason: rust-embed 8.13.0 embeds only under cfg(not(debug_assertions)) unless debug-embed is on, and nothing enables it. Release builds embed, and a moved app directory breaks a debug binary.

## 3 Drift
Every refusal is stderr, exit 1, before FORMA_LISTENING, 330-385 ms after spawn. Format: CODE route R props P: msg[; TypeScript f:l:c][; Rust f:l:c].
- BIND-101 (TS label): exact line in the checks.
- BIND-201 (Rust extra): a stdout WARN; the server starts.
- doneCount vs done_count: OK.
- TS done_count: BIND-101.
- Type mismatch: BIND-102.
- A field on the type the island shares is refused by the strict build (BUILD-610), and the stale dist then serves 200.
- The template exits on the first failing page.
- The strict-build stderr prints the IR: line twice and doubles the code inside the message. Its fix link points at main.

## 4 Browser dist
The manifest per route has mode "browser" and no ir. There is no top-level flag and the server says nothing.

## 5 Orphans
Naive: 5 cargo-tree survivors plus the server, and the next cargo prints 'Blocking waiting for file lock on artifact directory'. Group + pidfile: the next run reaps all of them with SIGTERM in 285 ms. Watchdog: 0 survivors.

## 6 Conclusions for steps 2.1-2.3
- 2.1: Parse '<file>:<l>:<c>  <CODE>  ' lines plus why/fix, and de-duplicate. Stop on a build failure, because the old dist remains. Use npm_execpath.
- 2.2: Drop the mtime skip and always run cargo build --locked --message-format=json (about 70 ms when nothing changed). The BIND regex is in findings_for_design. Map the TS basename through manifest route, then build.ts entry. Read stdout too, ANSI stripped, for BIND-201 and RENDER. Skip outlet routes. Send the navigation Accept only to routes that have navigation. CLI-007 means mode browser or no ir on a route with an SSR entry.
- 2.3: Give each child its own group, write a pidfile with an identity check (command plus start time), reap stale groups, add the stdin-EOF watchdog, and forward signals. Detect the cargo file-lock line.

## Findings for the design

- The BIND parser regex, applied to stderr: ^(BIND-\d{3}) route (\S+) props (\S+): (.*?)(?:; TypeScript ([^;]+):(\d+):(\d+))?(?:; Rust ([^;]+):(\d+):(\d+))?$ . The TS file is a basename only (app.tsx), so verify has to resolve it as route, then manifest routes[route], then build.ts entry. Rust paths are crate-relative.
- The PageProps derive camelCases Rust fields by default (forma-ir-derive-3.2.0 src/lib.rs:52,163) and supports only #[props(rename="...")]. TS doneCount against Rust done_count matches. The real casing trap is snake_case in TS, which gives BIND-101 listing the Rust fields as ["count","doneCount"]. The BIND-101 explain text should say this.
- BIND-201 (extra Rust field) is a warning, not a refusal: a tracing WARN line on stdout with ANSI codes and fields code="BIND-201" route=/ path=extra. The server still listens. verify must read stdout, strip ANSI, and report it as a warning.
- The templates exit on the first page whose bind fails, so one verify run reports only one page's BIND errors. Warnings appear only after a successful bind.
- A failed strict frontend build leaves the previous admin/dist in place, and the old binary serves it with 200. verify full must stop at the build level, not bind against the stale dist.
- CLI-007 detection: the manifest has no top-level mode. Use per-route mode:"browser" with no ir key, while build.ts declares an SSR entry (minimal's conditional spread). The server is silent in Browser mode: there is no 'Phase 2 SSR enabled for N route(s)' INFO line, which is a secondary signal. dashboard's browser '/' is by design and must not trip the rule.
- Manifest routes with navigation.outlet non-null (native-router /_layout) are layout owners, not HTTP routes (GET 404). Exclude them from the GETs. Send the navigation Accept only to routes that have a navigation entry.
- The plan's §5 step (2) mtime skip rule is unnecessary: a no-op cargo build --locked takes 69-100 ms, and the compiler-artifact fresh flags report what rebuilt.
- A TS-only edit needs no cargo rebuild for debug binaries (rust-embed reads dist from disk; no debug-embed feature in templates or forma-server 3.2.0). verify only restarts the binary.
- Without a process group and pidfile, an orphaned cargo holds the target-dir lock and the next verify stalls on '    Blocking waiting for file lock on artifact directory'. Detect that line, and reap the stale group from the pidfile first.
- A stdin-EOF watchdog (a node child holding the CLI's stdin pipe; the real child runs in its own group) gave 0 survivors after kill -9 of the CLI. Children in their own group no longer get terminal Ctrl-C, so the CLI must forward signals.
- Strict-build stderr prints the 'IR: BUILD-610 BUILD-610 <file>:…' line twice and doubles the code in the message ('<file>:28:8  BUILD-610  BUILD-610 <file>:28:8: …'). Its 'Each code, with its fix' link points at github main, not the 3.2.0 docs.
- FORMA_CLI_CHECK is not read by anything in v3.2.0. FORMA_HOST is read only by dashboard; minimal and native-router hard-code Ipv4Addr::LOCALHOST.
