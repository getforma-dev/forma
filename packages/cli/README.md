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

Exit status: 0 clean, 1 tool failure, 2 diagnostics or refusal (an unknown
flag included), 3 environment (version mismatch `CLI-001`, no app or no
install `CLI-003`). Every refusal names its code and the next line to run.

## Development

```sh
npm ci --ignore-scripts
npm run build
npm test                               # builds, then runs every suite
npm test -- project versions           # step 1.1's suites
node scripts/check-block.mjs           # the 3.2.1 agents block
node scripts/check-block.mjs --v0      # the v0 block for the agents page
```

`templates/agents-block.md` and `templates/agents-block.v0.md` are the managed
block's two texts; `templates/docs-slugs.json` lists the docs slugs they may
name.
