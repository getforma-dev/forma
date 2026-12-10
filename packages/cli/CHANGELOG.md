# Changelog

## [Unreleased]

- `forma info` shows the app's shape (plan step 1.7): `pages[]` with name,
  route, `mode_declared` (from `admin/build.ts`), `mode_built` (from
  `admin/dist/manifest.json`: `ssr`, `browser` when a route has mode browser or
  no IR, or `missing`), entry, `rust_struct` and `rust_route`, and
  `navigation_groups[]` with owners and outlets. A page declared `ssr` and built
  `browser` is flagged `CLI-007` with the SSR build as its next line (the exit
  status stays 0); the dashboard's declared-browser `/` is never flagged. The
  new fields appear when the app has a `build.ts`; quoted names and paths go
  through the renderer, and the text form starts with the untrusted banner.
  A navigation layout owner is `layout_owner: true` and reads `layout (not a
  route)`, before a build too, never "route not in main.rs". The answer stays
  within the 12,000-character answer cap: `pages_total`, `truncated`, `cursor`
  and `forma info --cursor <n>` page through the pages, navigation groups and
  outlets are capped, and every cut is named in an `info` line. A flag never
  fails `info` (D45).
- `src/core/rust-scan.ts`: a read-only text scan of `src/main.rs` and the files
  it declares with `mod` for `#[derive(PageProps)]` structs and their fields,
  `bind::<T>("page")` calls and `.route(` registrations, with comments and
  literals blanked first. It never runs cargo; a non-literal page name, a
  missing module, `#[path]`, `include!` or a link out of the root makes the
  answer `unknown`, not a guess.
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
