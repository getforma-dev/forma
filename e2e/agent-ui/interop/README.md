# Our screens in the renderers of others, and their streams in ours

"Compatible" is a claim about other people's software, so this tries it: the real thing on both ends, in a browser. What came out is for whoever builds with it, in [`compatibility.md`](../../../docs/agent-ui/compatibility.md).

```bash
npm ci --ignore-scripts
npm run build
(cd e2e/agent-ui && npm ci --ignore-scripts)
npm run interop:agent-ui
```

It needs Cargo, a network for the first install, and Chrome or the browser of `npx playwright install chromium`. It takes about a minute when Cargo has built the example servers before. No job of CI runs it, and no published package names any of what it installs.

| File | What it is |
|---|---|
| `interop.test.mjs` | Every pairing, each with what a person sees on one side held to what they see on the other |
| `build.mjs` | Installs the packages of others, and bundles a page for each renderer |
| `browser.mjs` | Opens a page that reaches one server on this machine and nothing else |
| `pages/agent.ts` | What the author of a page with another renderer writes: the official AG-UI client between the server and the renderer |
| `pages/lit.ts`, `react.tsx`, `copilotkit.tsx` | The three renderers, the first two as their READMEs show them. CopilotKit's has none, so its page is what its types ask for |
| `pages/forma.ts`, `conversation.ts` | Ours, without and with `conversation` |
| `pages/middleware.ts` | CopilotKit's A2UI middleware over an agent of a few lines |

## Whose code runs where

- The official renderers and their lock file are those of [the benchmark](../../../bench/agent-ui/README.md). Only `copilotkit/` is new here: 59 packages, 73 MB installed, exactly as `copilotkit/package-lock.json` has them. npm runs no install script, and none of them has one.
- esbuild reads their code and headless Chrome runs it. No line of it runs in Node. The middleware is made for a server, so `pages/node-crypto.ts` stands in there for the one module of Node that it loads.
- The browser lets a page reach the server of its test. Every other request, beacon and socket is stopped and written down, and the last test but one fails when there is any. CopilotKit's packages have telemetry, and the pages are built with their own switch for it turned off.
- The Rust crates of the community are read and never compiled, so they have no test here.

## What is compared

What a person gets, as the benchmark reads it: the words in their order, the controls with what they hold, and what a press sends. Not how it looks. [The known differences](../../../bench/agent-ui/README.md#the-same-picture-or-no-race) are left out.

## When a test fails

After a new version of theirs, read what the standard says first. A fault of ours is repaired. One of theirs, or a version that speaks another text of the standard, becomes a row of `compatibility.md`, and the test holds what the row says. So a refusal that goes away fails here too, and then the row is out of date.
