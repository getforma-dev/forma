# Examples

Whole applications that you can run and read. Each one is small enough to read in one sitting, and each has a test
that uses it in a browser.

| Open | For | It shows |
|---|---|---|
| [`agent-ui/assistant`](agent-ui/assistant/README.md) | An agent that talks with a person | Words and screens side by side, a question before what cannot be undone, a form for a day and a reason, a second screen that is written piece by piece, and an agent that takes long |
| [`agent-ui/board`](agent-ui/board/README.md) | An agent that shows numbers of your own | Figures and a table from records in the application's store, sorting by a press, more rows by a press, and a thread that remembers nothing |

Both draw the first response on the server, work by rules without a key, and take a model in place of the rules the
way the starter does: [`model.rs`](../packages/create-app/unreleased/agent-surface/src/model.rs) is one file, and
they include it. In the board that model draws with both catalogs, from records that the application places. The
smallest application of all is that starter, `agent-surface`, which `create-app` offers with the first release of
the agent UI packages. Start there for an application of your own, and come here for what it leaves out.

To run one, from the root of this repository:

```bash
npm ci --ignore-scripts
npm run build
node examples/agent-ui/assistant/build.mjs
cargo run --manifest-path examples/agent-ui/assistant/server/Cargo.toml
```

Here the build prints warnings of esbuild about imports without an effect (`ignored-bare-import`), because the packages
are links into this repository. Nothing is wrong, and an application that installs them has none.

The server prints the address it listens on, and `FORMA_PORT` picks the port. It answers 403 under any other name than this
machine's own ([`origin.rs`](agent-ui/origin.rs)), so that no site can point its name here and read what is on the page. The second example is the same with
`board` in both lines. [`e2e/agent-ui/examples.test.mjs`](../e2e/agent-ui/examples.test.mjs) holds both in Chromium, Firefox and WebKit.
