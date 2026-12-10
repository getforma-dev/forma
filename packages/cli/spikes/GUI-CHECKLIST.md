# GUI checklist: forma-stack MCP in Cursor and VS Code (macOS, by hand)

Plan step 0.4. Needs an app with the spike stub at `admin/node_modules/@getforma/cli/bin/forma.js` (answers `mcp` over stdio; one tool with `structuredContent`, one that returns `isError`). Write each answer in the "Notes" column of your own copy. Record app version (Cursor: About; VS Code: Code > About).

Launch line (PLAN.md section 7): `node admin/node_modules/@getforma/cli/bin/forma.js mcp`. Files: `.cursor/mcp.json` = `{"mcpServers":{"forma-stack":{"command":"node","args":["admin/node_modules/@getforma/cli/bin/forma.js","mcp"]}}}`; `.vscode/mcp.json` = `{"servers":{"forma-stack":{"type":"stdio","command":"node","args":[same]}}}`.

1. Cursor: put only `.cursor/mcp.json` in the app root, open that folder (File > Open Folder, not a parent). Note: does `forma-stack` appear under Settings > Tools & MCP, and is it on or off by default?
2. Cursor: note whether any approval or trust prompt appeared before the server started (write its exact words), or whether it started silently.
3. Cursor: with no chat opened yet, note whether the server shows running (green) or needs a toggle click. That answers "autostarts".
4. Cursor: open Agent chat, ask "call the forma-stack info tool". Note: is there a per-tool "run" approval prompt, does it show arguments, and does the config have to be edited for it to stop asking (do not change settings; just record).
5. Cursor: read the result card. Note whether you see the text part only, or also the structured JSON (expand the arrow beside the tool name); copy what it shows for a result with `structuredContent`.
6. Cursor: ask the agent to call the refusing tool (`isError`). Note how it is shown (red, "error", plain text), whether the `CLI-0xx` code and `next` line are visible to you, and what the agent says back.
7. Cursor: edit `.cursor/mcp.json` (add `"--docs-only"` to args), save. Note: does the server restart by itself, do you get a prompt, or does it keep the old process until you toggle it off and on? Check the process: `ps aux | grep "forma.js mcp"` (see the flag or not).
8. Cursor: open View > Output, pick the MCP channel in the dropdown (name may be "MCP" or per server). Note the channel name and whether the stub's stderr line shows.
9. Cursor: quit and reopen the app. Note whether the server comes back without a prompt (approval remembered) and whether the toggle state survived.
10. VS Code: remove `.cursor/`, put only `.vscode/mcp.json` in the app root, open the folder in a fresh window. Note: is Workspace Trust shown ("Do you trust the authors")? Write the choice you made.
11. VS Code: with the workspace trusted, open the Command Palette, run `MCP: List Servers`. Note whether `forma-stack` is listed, its state (Running/Stopped), and whether any per-server trust dialog ("Trust and Run") appeared at first start; write its words.
12. VS Code: before opening chat, note whether the server started on its own. Then open Chat (Agent mode) and submit one message; note whether it started only then (setting `chat.mcp.autostart`; docs default `newAndOutdated`; just read its value, do not change it).
13. VS Code: ask "call the forma-stack info tool". Note the per-tool confirmation (Allow / Allow in this session / Always) and whether it can be pre-approved only per session or per workspace.
14. VS Code: expand the tool call in chat. Note whether the `structuredContent` is visible or only the text part, and compare with Cursor (line 5).
15. VS Code: call the refusing (`isError`) tool. Note how the failure is drawn, whether the `CLI-0xx` code and `next` line show, and what the agent says.
16. VS Code: edit `.vscode/mcp.json` (same `--docs-only` change), save. Note whether a CodeLens "Restart" appears above the server, whether you get a trust prompt again, and whether the old process is still alive (`ps aux | grep "forma.js mcp"`).
17. VS Code: submit another chat message after the edit. Note whether it restarted the server itself (outdated server) or stayed stale until you restarted it from `MCP: List Servers`.
18. VS Code: `MCP: List Servers` > `forma-stack` > `Show Output`. Note whether stderr of the stub shows and whether the failed `isError` call is logged.
19. VS Code: restricted-mode check. Run `Workspace Trust: Manage Workspace Trust` and set Restricted, or reopen the folder as untrusted. Note whether the server stops or refuses to start.
20. Both: stop the server through the UI and check no orphan remains: `pgrep -fl "forma.js mcp"` should print nothing. Note any survivor PID (do not kill it; report it).

## Sources
- https://code.visualstudio.com/docs/agents/run/manage-mcp-servers (Workspace Trust gating, `chat.mcp.autostart` values, MCP: List Servers, Show Output, Reset Trust)
- https://code.visualstudio.com/docs/agents/reference/mcp-configuration (`.vscode/mcp.json` shape, autostart, MCP: Reset Trust)
- https://code.visualstudio.com/docs/copilot/customization/mcp-servers (trust requests, expand tool call to see result)
- https://cursor.com/docs/mcp (via web search results: `.cursor/mcp.json`, tool toggles, per-tool approval; the page itself redirected and could not be fetched, so Cursor prompt and restart behaviour above is unconfirmed and is what lines 1-9 measure)
