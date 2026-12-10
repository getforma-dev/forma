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
