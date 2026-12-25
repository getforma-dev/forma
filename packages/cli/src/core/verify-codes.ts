// verify's own codes (D46): VERIFY-001 to VERIFY-005 for failures no Forma
// code names, and the catalogue entries (title, why, fix) for them and for the
// CLI codes verify reports as findings. Constants only, so forma explain reads
// them (D50) without reaching the process code (exec.ts).

import { VERIFY_BUILD_FAILED } from './build-report.js';
import { VERIFY_CARGO_FAILED } from './cargo.js';
import { CODES } from './codes.js';
import type { CatalogueEntry } from './render.js';

export const VERIFY_SERVER_EXITED = 'VERIFY-003';
export const VERIFY_PAGE_STATUS = 'VERIFY-004';
export const VERIFY_NEVER_LISTENED = 'VERIFY-005';

/** CLI-001 as a finding of verify (BB-121). Not in the catalogue below, which forma explain reads: to explain, the code is the refusal. */
export const VERSIONS_FINDING: CatalogueEntry = Object.freeze({
  title: CODES['CLI-001'].meaning,
  why: 'Two of the installed npm packages do not work together at the versions the message names, so what the build said of the pages may be false.',
  fix: 'Run the next line where the message says, then run forma verify again.',
});

/** Codes verify reports that no Forma catalogue has: its own failures, and CLI codes reported as findings. */
export const VERIFY_CATALOGUE: Readonly<Record<string, CatalogueEntry>> = Object.freeze({
  [VERIFY_BUILD_FAILED]: {
    title: 'The build failed without a Forma code',
    why: 'The build script exited with an error and its output names no BUILD code: an esbuild error (an import that does not resolve, a syntax error), an error in build.ts, another command of the script that failed (tsc, a missing program), or a crash. Or package.json does not parse, and no script ran. Whatever an earlier build left in the output folder stays in place.',
    fix: 'Fix the error the message names, then run forma verify again; forma check reports compiler findings without building.',
  },
  [VERIFY_CARGO_FAILED]: {
    title: 'The Rust build failed',
    why: 'cargo or rustc refused to build the server crate (the message starts with rustc\'s own code), so there is no binary to start.',
    fix: 'Fix the error the message names, then run forma verify full again.',
  },
  [VERIFY_SERVER_EXITED]: {
    title: 'The server exited before verify finished its requests',
    why: 'The app binary stopped before printing FORMA_LISTENING and named no BIND or LOAD code (a panic, a missing frontend build, a bad FORMA_PORT), or it died while verify requested a page (a stack overflow, an abort).',
    fix: 'Run the binary yourself (cargo run) to read its whole output, fix the cause, then run forma verify full again.',
  },
  [VERIFY_PAGE_STATUS]: {
    title: 'A page did not answer 200',
    why: 'A GET of a route without a parameter was answered with another status, or not within 10 s. A redirect elsewhere, a 401 or a 403 is no error: verify asks as a visitor who is not signed in. A RENDER finding for the same route names the cause when the server logged one; a route that build.ts declares and nobody serves answers 404.',
    fix: "Check the route's handler in src/main.rs and the route in build.ts. For a not-found page: its own route answers 200, and the fallback that shows the same page answers 404. Then run forma verify full again.",
  },
  [VERIFY_NEVER_LISTENED]: {
    title: 'The server printed no ready line on stdout',
    why: 'The app binary ran for 30 s and did not print its ready line, FORMA_LISTENING http://<address> alone on a line of stdout. On stderr or inside a log line it does not count.',
    fix: 'Make main() print it with println! after it binds, as the templates do, not through a logger, and check nothing blocks before the listener.',
  },
  'CLI-003': {
    title: CODES['CLI-003'].meaning,
    why: 'Something the command needs is not there: a Forma Stack app (Cargo.toml beside admin/package.json), its npm packages, a build script in its package.json, or cargo and the Rust toolchain the app asks for.',
    fix: 'Do what the next line says, or install what the message names (npm ci --include=dev for the npm packages, rustup for Rust), then run the command again.',
  },
  'CLI-006': {
    title: CODES['CLI-006'].meaning,
    why: 'A step of verify ran past the bound (540 s unless --timeout says otherwise); its process tree was stopped.',
    fix: 'Run verify in the background, or with a longer --timeout; a cold cargo build is the slow step.',
  },
  'CLI-007': {
    title: CODES['CLI-007'].meaning,
    why: 'build.ts declares this page server-rendered, but the build\'s output folder serves it as a browser shell (mode browser, no IR module): the server starts silently and answers 200 with no server rendering. `npm run build` leaves this dist in templates with a build:ssr script. Or the build script passed without writing manifest.json in its output folder in this run, so the dist is an earlier build\'s and the binary would embed it.',
    fix: 'Where the message says a route\'s js list does not name the page, name it in that route\'s js under routes in build.ts. Else run the app\'s own build script (build:ssr where its package.json has one, else build): it must server-render the pages build.ts declares (--ssr) and write the folder the server embeds. Then run forma verify full again.',
  },
  'CLI-008': {
    title: CODES['CLI-008'].meaning,
    why: 'verify runs the binary with FORMA_HOST=127.0.0.1, and it listened on another address, which other machines may reach.',
    fix: 'Bind the listener to 127.0.0.1 (Ipv4Addr::LOCALHOST) in src/main.rs, or read FORMA_HOST as the dashboard template does.',
  },
  'CLI-010': {
    title: CODES['CLI-010'].meaning,
    why: 'cargo or npm could not start, reach the registry or write a file, or a local connection was refused: a sandbox without network (E403, EPERM), no DNS, a permission error, or a full disk.',
    fix: 'Run cargo fetch --locked once with network approval, leave the sandbox that refused it, or free disk space, as the message says; then run forma verify full again.',
  },
  'CLI-014': {
    title: CODES['CLI-014'].meaning,
    why: 'npm or cargo ended by a signal that verify did not send: the out-of-memory killer, or a kill from another process. Nothing is known about the code yet.',
    fix: 'Free memory or stop other builds (CARGO_BUILD_JOBS lowers cargo\'s peak), then run forma verify full again.',
  },
  'CLI-011': {
    title: CODES['CLI-011'].meaning,
    why: 'Cargo.toml asks for dependencies that Cargo.lock does not record, or there is no Cargo.lock, and verify builds with --locked, which may not write it.',
    fix: 'Run cargo build once to update Cargo.lock, then run forma verify full again.',
  },
});
