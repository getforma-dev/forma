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
