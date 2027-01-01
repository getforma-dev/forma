# Forma documentation

[Forma 3.2.0](https://github.com/getforma-dev/forma/releases/tag/v3.2.0)
coordinates eight framework packages, including the optional router. Use
matching framework versions and commit both npm and Cargo lockfiles for a
native app.

[CLI 3.2.6](../packages/cli/README.md) ships separately. In the
[repair shop tutorial](https://getforma.dev/docs/3.2/agents/), preview a
route across TypeScript and Rust, make an island respond to a click and
check the result in the running app. Follow along in your terminal or ask
an editor for a preview with Forma's read-only MCP tools.

## Build with Forma

| Need | Start here |
|---|---|
| Understand the rendering choices and tradeoffs | [Stack architecture](ARCHITECTURE-3.0.md) |
| Inspect an existing project or start a new one | [CLI setup](../packages/cli/README.md#install) |
| Connect an editor to the app's docs and diagnostics | [MCP clients and prompts](../packages/cli/README.md#connect-an-editor) |
| Add a page and an island | [Preview and apply a diff](../packages/cli/README.md#adding-a-page-or-an-island) |
| Check the build and server | [What verification covers](../packages/cli/README.md#verify-the-change) |
| Start a Rust + TypeScript app | [Scaffolder](../packages/create-app/README.md) and [rendering modes](../packages/create-app/docs/RENDERING-PHASES.md) |
| Build browser UI or a static site | [Core quickstart](../packages/core/README.md) and [API](../packages/core/docs/API.md) |
| Use Rust request data in a page | [Declared props](DECLARED-PROPS.md) and [server API](../crates/forma-server/README.md) |
| Activate server-rendered islands | [Islands and state](../packages/core/docs/ISLANDS.md) |
| Add client navigation and persistent layouts | [Routing guide](ROUTING.md), [router API](../packages/router/README.md) and [native-router starter](../packages/create-app/templates/native-router/README.md) |
| Use the explicit HTML runtime | [HTML runtime](../packages/core/docs/HTML-RUNTIME.md) |
| Let an agent answer with a screen (experimental, not published yet) | [Agent UI guides](agent-ui/README.md) and their [quickstart](agent-ui/quickstart.md) |
| Know what compiles natively | [Admitted subset and build diagnostics](../packages/compiler/docs/subset.md) |
| Configure a build or deployment | [Build package](../packages/build/README.md) |
| Check package and runtime compatibility | [Compatibility contract](compatibility.md) |
| Diagnose a failure | [Diagnostic catalogue](DIAGNOSTICS.md) |

## Contracts and security

- [FMIR v3 format](FMIR-FORMAT.md): binary envelope, sections and reader rules.
- [Native/browser parity](parity-rules.md): names, values, markers and list keys.
- [Response policy and Trusted Types](TRUSTED-TYPES.md): typed responses and raw-HTML trust boundaries.
- [Ownership invariant](INV1.md): isolation and cleanup obligations.
- [Security and support](../SECURITY.md): reporting and supported release lines.

## Design records

- [Client router](design/router/README.md): the decisions behind `@getforma/router`,
  with its [acceptance matrix](design/router/acceptance-matrix-design.md).
- [Agent UI](design/agent-ui/README.md): A2UI 1.0 and AG-UI 1.0 as five optional,
  experimental packages. The charter and decisions, the
  [building contract](design/agent-ui/ARCHITECTURE.md), the
  [profile](design/agent-ui/PROFILE.md) of what Forma adopts, the
  [bridge](design/agent-ui/BRIDGE.md) between the two standards, the
  [threat model](design/agent-ui/SECURITY.md) and the
  [acceptance matrix](design/agent-ui/acceptance-matrix.md).

## Contribute and verify

Start with [contributing](../CONTRIBUTING.md) and the [testing policy](TESTING.md).
The [cross-package tests](../e2e/README.md), [parity harness](../e2e/parity/README.md),
[performance protocol](../e2e/performance/README.md), [native fuzzers](../fuzz/README.md) and
[agent UI fuzzers](../fuzz/agent-ui/README.md)
explain the checks behind the contracts. The [release guide](RELEASING.md) describes
maintainer procedures; it is not required to build an application.

The [canvas composition size reference](evidence/forma-246-composition-canvas-size/README.md)
records the exact named native fixture's measured route size and bounded scope.

## Release status and history

- [CLI releases](../packages/cli/CHANGELOG.md) cover the terminal commands,
  the local MCP server and page and island previews.

- [3.2 publication and router acceptance](release/3.2-PUBLICATION.md): completed
  qualification, actual publication, explicit waivers and website rollout.

- [Release records index](release/README.md): current procedures versus dated evidence.
- [Repository/documentation layout](REPOSITORY-LAYOUT.md): public documentation,
  internal work records and older repository maintenance.
- [Historical architecture](ARCHITECTURE.md) and [archive](archive/README.md):
  earlier designs and preserved evidence, not current API instructions.
- [Deferred governance proposal](governance/ROLLOUT.md): implementation and rollout
  are distinguished; the separate identity and external alerts are not enabled
  by documentation.

Document shipped behavior against code and tests. Attach measured claims to their
actual version, producer and scope; a historical result is not a fresh run.
Retain original evidence and failures. Keep operational handoffs and work boards
outside the source tree; use public guides and reproducible records for users.
