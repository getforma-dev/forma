# Forma Rust workspace

Forma renders compiled TypeScript components as HTML in Rust, without a JavaScript server runtime. The three crates share the coordinated version of the five npm packages in this repository. Start with the [current architecture](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/ARCHITECTURE-3.0.md) and [packages and deployment guidance](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/UPGRADING-3.2.md).

| Crate | Responsibility | API reference |
| --- | --- | --- |
| `forma-ir` | FMIR v3 validation, declared-props conversion and the native HTML walker | [README](ir), [format](fmir-format) |
| `forma-ir-derive` | `#[derive(PageProps)]` for typed page data | [README](derive), [declared props](declared-props) |
| `forma-server` | Startup binding, typed page rendering, explicit Browser shells, assets and response policy | [README](server) |

## Startup and requests

Load the asset manifest, call `load_ir_modules`, bind each SSR page to its Rust props type, and finalize `Pages` before opening the listener. Invalid modules and incompatible schemas refuse startup. A bound `PageHandle<P>` renders `P` with a `RenderCtx` and returns `Result<PageResponse, RenderError>`; the handler chooses its error response. It never falls back to an empty Browser shell after an SSR failure.

`PageResponse` keeps HTML, nonce, enforced CSP and response headers together. Its Axum `IntoResponse` implementation sends the complete response. `render_browser_shell` is the explicit Browser route path. The typed examples and limits are maintained in the [server README](server), rather than duplicated here.

There is no WASM walker, Node renderer or server-function endpoint in the current surface. Applications use their server's own endpoint layer. The [archived A2 overview](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/archive/2026-10-16-current-overviews/crates-README.md) retains the previous slot-injection and deprecated fallback APIs for historical reference.

## Verification and publishing

From the repository root, `npm run check` runs R17 across Rust and TypeScript, including the compiler-to-walker contracts and browser adoption checks. See [testing](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/TESTING.md) for focused commands and [releasing](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/RELEASING.md) for the coordinated eight-package pipeline. A source checkout or passing crate suite alone is not packed-release qualification; P17 verifies the actual package set.
