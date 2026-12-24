# @getforma/ag-ui

Reads the event stream an agent sends to a page, by the AG-UI 1.0 standard. The
base entry has no dependencies.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

| Entry | What it is |
|---|---|
| `@getforma/ag-ui` | The stream reader, its checks and the run store |
| `@getforma/ag-ui/forma` | The run store as Forma signals. Needs `@getforma/core` |
| `@getforma/ag-ui/testing` | Helpers for an application's tests |

The Rust side is [`forma-ag-ui`](../../crates/forma-ag-ui/README.md).
