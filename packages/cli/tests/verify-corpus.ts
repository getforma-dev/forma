// Recorded output for the verify parsers (plan steps 2.1-2.2, "Stderr corpus per
// code"). The server lines are spike 0.2's exact strings
// (packages/cli/spikes/REPORT-0.2.md, results/drift-minimal*.json); the build
// lines were recorded from @getforma/build 3.2.0 on a scaffolded minimal app,
// with the app's absolute path replaced by ROOT.

export const ROOT_TOKEN = '<ROOT>';

/** BIND-101, a page-only TS field Rust lacks. */
export const BIND_101_LABEL =
  'BIND-101 route / props label: TypeScript declares "label", but Rust has no such field (Rust fields: ["count"]); TypeScript app.tsx:4:39; Rust src/main.rs:20:8';
/** BIND-101, the casing trap: snake_case in TS against the derive's camelCase. */
export const BIND_101_SNAKE =
  'BIND-101 route / props done_count: TypeScript declares "done_count", but Rust has no such field (Rust fields: ["count", "doneCount"]); TypeScript app.tsx:4:39; Rust src/main.rs:20:8';
export const BIND_102_TYPE = 'BIND-102 route / props count: TypeScript declares string, Rust declares number; TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
/** BIND-201 as the server prints it: a tracing WARN on stdout, ANSI codes and fields included. */
export const BIND_201_STDOUT =
  '\x1b[2m2026-12-10T03:45:49.157504Z\x1b[0m \x1b[33m WARN\x1b[0m \x1b[2mforma_server::pages\x1b[0m\x1b[2m:\x1b[0m BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5 \x1b[3mcode\x1b[0m\x1b[2m=\x1b[0m"BIND-201" \x1b[3mroute\x1b[0m\x1b[2m=\x1b[0m/ \x1b[3mpath\x1b[0m\x1b[2m=\x1b[0mextra';
export const SERVER_INFO_STDOUT = [
  '2026-12-10T03:45:49.156957Z  INFO forma_server::ir: Loaded IR module for SSR route=/ ir_file=home.d4acd1ea.ir',
  '2026-12-10T03:45:49.157085Z  INFO forma_server::ir: Phase 2 SSR enabled for 2 route(s) ssr_routes=2',
].join('\n');
/** A RENDER refusal at request time, as the template's handler logs it. */
export const RENDER_404_STDOUT =
  '2026-12-10T04:00:00.000000Z ERROR s02_minimal: RENDER-404 route / props count: Vec needs an array declared type code="RENDER-404" route="/"';
export const LOAD_102_STDERR = 'route /about: IR file about.87b21233.ir: LOAD-102 bad signature: expected FMIR v3 signature';

/** A strict SSR failure: the IR line printed twice with the code doubled, then the formatted line (spike 0.2). */
export const BUILD_610_STDERR = `   IR: BUILD-610 BUILD-610 <ROOT>/admin/src/home/app.tsx:28:8: missing declared island input label
   IR: BUILD-610 BUILD-610 <ROOT>/admin/src/home/app.tsx:28:8: missing declared island input label
<ROOT>/admin/node_modules/@getforma/build/dist/index.js:935
  const error = new Error(
                ^

Error [FormaStrictBuildError]: @getforma/build: 1 SSR diagnostic is an error; 3.0 requires the published server-renderable subset:
<ROOT>/admin/src/home/app.tsx:28:8  BUILD-610  BUILD-610 <ROOT>/admin/src/home/app.tsx:28:8: missing declared island input label
    why: The declared data or expression cannot be represented by the closed native contract; publication is refused.
    fix: Declare supported typed props and pass computed values as their own props from the handler, use a closed literal-default signal, or move the component behind a registered browserOnly() boundary.
Each code, with its fix: https://github.com/getforma-dev/forma/blob/main/packages/compiler/docs/subset.md
    at strictFailure (<ROOT>/admin/node_modules/@getforma/build/dist/index.js:935:17)
    at buildInto (<ROOT>/admin/node_modules/@getforma/build/dist/index.js:2738:34)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5) {
  diagnostics: [
    {
      code: 'BUILD-610',
      severity: 'error',
      page: 'home',
      file: '<ROOT>/admin/src/home/app.tsx',
      line: 28,
      column: 8,
      message: 'BUILD-610 <ROOT>/admin/src/home/app.tsx:28:8: missing declared island input label',
    }
  ]
}

Node.js v24.22.0`;

/** A BUILD-8xx config refusal (app name), thrown from build(). */
export const BUILD_815_STDERR = `<ROOT>/admin/node_modules/@getforma/build/dist/index.js:2245
    throw new Error(
          ^

Error: @getforma/build: invalid config
  - BUILD-815 app is "Bad_Name": use 1 to 63 of a-z, 0-9 and -, starting with a letter or digit (the name forma-server's sw::ServiceWorker::for_app takes)
    at validateConfig (<ROOT>/admin/node_modules/@getforma/build/dist/index.js:2245:11)
    at build4 (<ROOT>/admin/node_modules/@getforma/build/dist/index.js:2313:3)

Node.js v24.22.0`;

/** An esbuild failure: build() writes no diagnostics JSON (REPORT-0.1 D1). */
export const ESBUILD_STDERR = `✘ [ERROR] Could not resolve "fixture-fancy-ui"

    src/fx/BUILD-401/app.tsx:2:22:
      2 │ import { Fancy } from 'fixture-fancy-ui';
        ╵                       ~~~~~~~~~~~~~~~~~~

Error: Build failed with 1 error:
src/fx/BUILD-401/app.tsx:2:22: ERROR: Could not resolve "fixture-fancy-ui"
    at failureErrorWithLog (<ROOT>/admin/node_modules/esbuild/lib/main.js:1467:15)`;

export const CARGO_RUSTC_ERROR_JSON = JSON.stringify({
  reason: 'compiler-message',
  package_id: 'path+file:///app#s02-minimal@0.1.0',
  manifest_path: '<ROOT>/Cargo.toml',
  target: { kind: ['bin'], name: 's02-minimal' },
  message: {
    level: 'error',
    message: 'mismatched types',
    code: { code: 'E0308', explanation: null },
    spans: [{ file_name: 'src/main.rs', line_start: 140, column_start: 50, is_primary: true }],
    rendered: 'error[E0308]: mismatched types',
  },
});
export const CARGO_ABORTING_JSON = JSON.stringify({ reason: 'compiler-message', message: { level: 'error', message: 'aborting due to 1 previous error', code: null, spans: [] } });
export const CARGO_ARTIFACT_JSON = (fresh: boolean) =>
  JSON.stringify({
    reason: 'compiler-artifact',
    manifest_path: '<ROOT>/Cargo.toml',
    target: { kind: ['bin'], name: 's02-minimal' },
    executable: '<ROOT>/target/debug/s02-minimal',
    fresh,
  });
export const CARGO_LOCK_STDERR = `error: the lock file <ROOT>/Cargo.lock needs to be updated but --locked was passed to prevent this
If you want to try to generate the lock file without accessing the network, remove the --locked flag and use --offline instead.`;
export const CARGO_E403_STDERR = `    Updating crates.io index
error: failed to get \`axum\` as a dependency of package \`s02-minimal v0.1.0 (<ROOT>)\`

Caused by:
  download of config.json failed

Caused by:
  failed to get successful HTTP response from \`https://index.crates.io/config.json\` (127.0.0.1), got 403
  body:
  E403 blocked by sandbox`;
