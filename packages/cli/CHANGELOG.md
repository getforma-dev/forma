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
- The 3.2.0 docs bundle `knowledge/3.2.0/docs/` (step 3.1, D48): the 24 guides
  of getforma-site `content/docs/manifest-3.2.json`, vendored from site commit
  d54aa3378735 with the site's curation (gate 1: MIT inside this package), plus
  `docs/ROUTING.md` (`routing`) and `packages/router/README.md`
  (`router-readme`) from tag v3.2.0; links rewritten to bundled `slug#anchor`,
  to `blob/v3.2.0` for other repo files (never `blob/main`) and to
  `getforma.dev/docs/3.2/` for site pages; `docs/index.json` (slugs, titles,
  sources, headings with GitHub-style anchors and line ranges) and
  `docs/SOURCES.json` (repo, ref, path, sha256, licence note per file).
  `npm run bundle-knowledge -- --tag v3.2.0 --vendor-site <site checkout>
  --commit <sha>` re-vendors the guides; `--check` stays offline, regenerates
  the mono docs from the tag and verifies each vendored guide by its sha256.
- `forma docs [slug[#anchor]] [--search q] [--cursor n]` (MCP tool `docs`,
  read-only, no exec): the index of slugs and titles (at most 1,500
  characters), a document or one section paged at 12,000 characters with a line
  cursor, or at most 10 search hits in 1,500 characters; bundle text goes
  through the renderer's strip and JSON escaping. An unknown slug or anchor
  refuses with the new `CLI-016` (exit 2, next `forma docs`).
- Doc pointers: `forma explain` and `forma check` findings now carry `doc`, the
  shortest bundled section of at most 60 lines whose heading names the code,
  else the shortest such section whose body mentions it, else the code's own
  `diagnostics.json` entry (`{path, lines}`; explain adds
  `see`, the command that reads the same lines).
