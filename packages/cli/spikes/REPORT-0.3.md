# Spike 0.3: launch and client probe

_Saved verbatim by the coordinator from the spike agent's final report (2026-12-10); the harness refused report-file writes from subagents._

REPORT-0.3.md could not be written: the Write tool refused it ("Subagents should return findings as text, not write report files"). I did not work around the block. The full report content follows, for the coordinator to save as packages/cli/spikes/REPORT-0.3.md.

# Spike 0.3: launch and client probe
macOS 26.1 arm64 only; the selftest has no dependencies and calls npm/npx through process.execPath, so it is ready for Ubuntu and Windows. SDK @modelcontextprotocol/sdk@1.32.2 (npm latest on 2026-12-09) with zod@4.6.7. Installed alone, the SDK locks 95 packages (express, hono, jose, cors...), none with an install script.

1. Launch checks (`node packages/cli/spikes/launch-probe.mjs --selftest --work <dir>`): all pass on both Node 24.22.0/npm 11.19.1 and Node 22.21.0/npm 11.6.2.
- Local bin through `npx --offline --no-install` in admin/: about 0.4-0.5 s.
- `node admin/node_modules/@getforma/cli/bin/forma.js` from the root works.
- Missing package: ENOTCACHED for @getforma%2fcli only, in 0.2-0.3 s (empty or default cache). The same with --registry http://127.0.0.1:9: 0.18-0.25 s.
- A local counting registry saw 0 requests with --offline.
- Contrast: without --offline, the 127.0.0.1:9 registry stalls 70 s before ECONNREFUSED, which confirms the plan's 70 s claim on npm 11.19.1 too.
- The case with an unscoped `forma` package already in the npx cache was not run, for security.

2. Stub and stdio client (M1-M8):
- initialize answers in 134-215 ms with 728-char instructions; tools/list returns the 5 tools in 2,836 minified chars.
- check returns structuredContent with done:false, and the verify line comes first in the text.
- Refusals are isError: CLI-002 for a path outside the root; CLI-003 with a `next:` line.
- stdout is clean, and the stub exits on stdin close.
- The root is found from the bin's realpath even when launched from a foreign cwd. The relative line from a foreign cwd fails with MODULE_NOT_FOUND.

3. Headless Claude Code 2.1.335 (haiku, --setting-sources project,local, --permission-mode manual, max 3 turns):
- (a) A project .mcp.json server loads in -p with status connected and no prompt. Calling its tools still needs --allowedTools mcp__forma-stack__*, or the call is denied with "haven't granted it yet". MCP tools are deferred, so the model spends one ToolSearch turn first. On success the model sees structuredContent and never the text block. On isError it sees the text.
- (b) The launch cwd is the session cwd. A session started in admin/ finds the parent's .mcp.json, but the relative line fails (status failed, CONNECTION_CLOSED, no prompt). `${CLAUDE_PROJECT_DIR}` expands but follows the session cwd, so it does not fix this.
- (c) Foreground Bash is capped at 600 s. A 700 s `node -e` command was moved to the background at 600 s, with a further 10-minute limit. The -p process stayed alive, then reported 'finished' (707 s). `sleep 701` hit a separate built-in guard against long foreground sleeps, and the agent then backgrounded it itself. No orphan processes were left. The agent does not background on its own up front.
- (d) CLAUDE.md containing '@AGENTS.md' loads AGENTS.md (canary returned). With AGENTS.md alone, the model answered NONE.
- (e) npm ci has network by default (fetched ms@2.1.3 into an empty cache). With sandbox.enabled the registry is denied ('deny network-outbound registry.npmjs.org:443 (user denied)', E403).

4. Codex CLI and the Cursor agent CLI are not installed. `agent` on PATH is the Grok CLI.

5. Implications:
- 4.1: The dependency budget must count the SDK's 95 packages, or tsup should bundle the stdio server and types and drop the SDK dependency. "Lazy stdio subpaths" saves load time, not install size.
- 5.1: Claude Code shows structuredContent, so done:false and next should come first inside structuredContent, and the token budget applies to the JSON. Refusal text must carry the code and the next line (the stub does). Count one ToolSearch turn per session, and the instructions or block must name the tools.
- 5.2: Derive the root from the bin realpath, not process.cwd().
- 5.3 and §7: the relative launch line needs the session at the app root. The e2e and agents page must say -p needs --allowedTools mcp__forma-stack__*.
- The CLI-006 540 s default fits under Claude's 600 s foreground cap. A cold verify that is auto-backgrounded gets a total of about 20 minutes.
- Bug bash (D35) seed cases: a session started in admin/; the sandbox network E403, which should map to CLI-010; npx without --offline (70 s stall); tools missing from the allow-list in -p; compound commands not matched by allow rules; and running the selftest on Ubuntu and Windows.

Question for Victor (saved here, not blocking): Q-0.3-1, sessions started in admin/ cannot launch the relative MCP line. Choose: (a) `forma agents` writes absolute paths; (b) also write admin/.mcp.json (needs a probe); or (c) the block says "open the agent at the app root". Claude's default: (c), plus a hint from `forma agents --check` when run in admin/, and probe (b) in 5.3.

## Findings for the design

- Claude Code 2.1.335 shows the model structuredContent, not the text content, for successful MCP results. The verify-line-first rule (appendix, 5.1) must therefore hold inside structuredContent, for example done/next before diagnostics, and the token budgets should be measured on the JSON. On isError the model sees the text, so refusal text must carry the code and the next line.
- MCP server launch cwd = the client session cwd, not the folder holding .mcp.json. A session started in admin/ silently fails the relative line `node admin/node_modules/@getforma/cli/bin/forma.js mcp` (status failed, no prompt). ${CLAUDE_PROJECT_DIR} expands but follows the session cwd too.
- Derive the MCP root from the bin's realpath (<root>/admin/node_modules/@getforma/cli/bin/forma.js), not process.cwd(). Proven cwd-independent in M6.
- Project .mcp.json loads unprompted in -p, but tool calls need --allowedTools mcp__forma-stack__* or a permissions.allow entry, or they are denied. Server approval and tool permission are separate, and the agents page and e2e should say so.
- Claude Code defers MCP tool schemas behind ToolSearch: one extra turn per session. The block and instructions should name the tools.
- @modelcontextprotocol/sdk@1.32.2 locks 95 packages (express, hono, jose, ...). 'Lazy stdio subpaths' does not reduce install size, so step 4.1's dependency budget either counts them or the CLI bundles the stdio server with tsup.
- Bash foreground cap is 600 s; past it the command is auto-backgrounded with a further 10-minute limit and the -p session waits for it. The CLI-006 540 s default fits. The agent does not background a long command up front.
- Claude Code does not read AGENTS.md natively; CLAUDE.md '@AGENTS.md' is required (confirmed with a canary).
- Under Claude Code's sandbox (sandbox.enabled) in -p, npm registry access is denied with E403 'user denied'. verify full and npm ci should map this to CLI-010.
- npx --no-install WITHOUT --offline stalls 70 s against a dead registry on npm 11.19.1 as well as 11.6.2. --offline is mandatory in every printed line.
