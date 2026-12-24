# forma-ag-ui

The server side of AG-UI 1.0 for Axum: it writes an agent's run as a stream of
events, and it reads a run request without trusting what the browser sent.

**Experimental and unpublished.** The browser side is
[`@getforma/ag-ui`](../../packages/ag-ui/README.md).

Before the first release, depend on a commit you name:

```toml
[dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
```
