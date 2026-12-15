# P0 spikes (FORMA-373): report index

These are macOS (arm64) measurements on published 3.2.0 apps. The scripts are ready for Ubuntu and Windows; those numbers come later from CI.

| Step | Report | Headline |
|---|---|---|
| 0.1 | [REPORT-0.1.md](REPORT-0.1.md) | The fast check matches build() on 50/52 BUILD fixtures and on all 3 templates. BUILD-610 survives the catch-inside wrapper. Gap: navigation-owner outlets (D36 closes it with formaSsrPlugin). |
| 0.2 | [REPORT-0.2.md](REPORT-0.2.md) | A cold verify takes about 15 s and a warm one about 1.3 s. BIND fails before FORMA_LISTENING. CLI-007 shows as manifest routes with mode "browser" and no ir. A process group plus a pidfile prevents orphans. |
| 0.3 | [REPORT-0.3.md](REPORT-0.3.md) | --offline launches never fetch. The MCP server's cwd is the session's cwd (D37, D39). Claude Code shows structuredContent to the model. The SDK locks 95 packages (D38). |
| 0.4 | [GUI-CHECKLIST.md](GUI-CHECKLIST.md) | 20 steps for Victor in Cursor and VS Code. |

Decisions taken from these findings: PLAN.md D36-D40.
