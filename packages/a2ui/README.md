# @getforma/a2ui

Draws a screen an agent composed, by the A2UI 1.0 standard. A page draws only from
the component catalogs it was built with, and writes what an agent sends as text.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

| Entry | What it is |
|---|---|
| `@getforma/a2ui` | The engine and the renderer |
| `@getforma/a2ui/engine` | The engine alone, without a DOM |
| `@getforma/a2ui/basic` | The standard's 18 basic components |
| `@getforma/a2ui/ag-ui` | A2UI carried by an AG-UI run |
| `@getforma/a2ui/inspector` | A development panel. Not for production pages |
| `@getforma/a2ui/testing` | Helpers for an application's tests |

The Rust side is [`forma-a2ui`](../../crates/forma-a2ui/README.md).
