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
- `forma mcp` (plan step 5.1): a stdio MCP server named `forma-stack`,
  generated from the command table: one tool per command with an `mcpTool`
  (today `info`, `check` and `explain`), its input schema the command's own zod
  input as JSON Schema, so the tools take exactly the CLI's flags; every tool
  `readOnlyHint:true, openWorldHint:false` and unprefixed. The server refuses to
  start if a served command may write or execute. Results lead with `done` and
  `next` inside `structuredContent` (D40; `explain` answers now carry them
  too, within their 1,500 characters); a refusal is `isError` and its text
  carries the code and every next line. The root comes from the real path of
  the bin at `<root>/admin/node_modules/@getforma/cli/bin/forma.js` (D37) and
  is never an input or the cwd; a bin anywhere else (an npx cache, a global
  install, a checkout) refuses at startup with the new `CLI-015` (exit 3),
  whose next line is the node launch line
  (`node admin/node_modules/@getforma/cli/bin/forma.js mcp`). `forma mcp`
  never hands over to another CLI and has no `--root` flag (D53); a client
  that needs an absolute line uses the absolute path of the app's
  `admin/node_modules/@getforma/cli/bin/forma.js`. Tool arguments are the
  input JSON Schema of the command, so a defaulted field is optional over MCP
  as it is on the CLI.
- `@modelcontextprotocol/sdk` 1.32.2 is an exact-pinned devDependency; tsup
  bundles its stdio server into a chunk that only `forma mcp` loads (D38), and
  `dist/THIRD-PARTY-NOTICES.txt` (written on every build, a fresh one
  included) carries the bundled packages' licences. dist's JavaScript
  grows from 58,038 to about 471,000 bytes; the files every other command loads
  grow by about 3 KB.
