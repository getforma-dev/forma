# forma-a2ui

The server side of A2UI 1.0: it builds a screen from the components of a catalog, checks it before it is sent, and
sends only what changed. It draws nothing in a browser and calls no model: a page draws the screen with
[`@getforma/a2ui`](../../packages/a2ui/README.md), and a model is a function of yours whose answers the crate checks.

**Experimental, and not published yet.** It implements A2UI 1.0 from the text of the standard, with no vendor SDK,
and is tested against the suites that the standard publishes. Its names may still change. A screen travels in a run
of AG-UI 1.0, which is [`forma-ag-ui`](../forma-ag-ui/README.md).

**If an agent talks with your page, start with [a conversation](../../docs/agent-ui/conversation.md)**: one trait,
behind the feature `conversation`, which holds the thread, a reload and a second tab.
[The quickstart](../../docs/agent-ui/quickstart.md) runs one in ten minutes.

## The smallest screen

```toml
[dependencies]
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["basic"] }
serde_json = "1"
```

```rust
use std::sync::Arc;

use forma_a2ui::basic::{Button, Column, Text, CATALOG};
use forma_a2ui::typed::Event;
use forma_a2ui::{diff, Catalog, Difference, Problem, Surface};
use serde_json::json;

/// The screen for a number of orders: a line, and a button under it.
fn screen(orders: u32, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let mut surface = Surface::new("orders", catalogs)?;
    surface
        .add("root", Column::new().children(["total", "send"]))?
        .add("total", Text::new().text(format!("{orders} orders")))?
        .add("send", Button::new().child("label").action(Event::new("send_orders")))?
        .add("label", Text::new().text("Send"))?;
    Ok(surface)
}

fn main() -> Result<(), Vec<Problem>> {
    // Once, when the server starts: the catalog that the page draws with.
    let document = serde_json::from_str(CATALOG).expect("the document is JSON");
    let catalogs = [Arc::new(Catalog::from_json(&document).expect("a catalog"))];

    // For a page that shows nothing yet: the whole screen, as one message.
    let shown = screen(3, &catalogs)?;
    println!("{}", json!(shown.paint()?));
    // For a page that shows it: what changed, and nothing else.
    if let Difference::Changes(messages) = diff(&shown, &screen(4, &catalogs)?)? {
        println!("{}", json!(messages));
    }
    Ok(())
}
```

It prints two lines: the message of the standard that paints the screen, and the one that changes its one line.

```text
{"createSurface":{"catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"children":["total","send"],"component":"Column","id":"root"},{"component":"Text","id":"total","text":"3 orders"},{"action":{"event":{"name":"send_orders"}},"child":"label","component":"Button","id":"send"},{"component":"Text","id":"label","text":"Send"}],"surfaceId":"orders"},"version":"1.0"}
[{"updateComponents":{"components":[{"component":"Text","id":"total","text":"4 orders"}],"surfaceId":"orders"},"version":"1.0"}]
```

A setting that the catalog does not have is no method, so `Text::new().colour("red")` does not compile. What only
the whole can show is found by `paint`, before anything is sent: without the line that adds `total` it says
`Dangling reference: component 'root' references non-existent component 'total' in field 'children[0]'.`.

## What it has

| Feature | Names | What it is | Where it is explained |
|---|---|---|---|
| | `Surface`, `diff`, `Difference` | A screen as components and data, and the least to send to a page that shows the one before | [Screens](../../docs/agent-ui/screens.md) |
| | `typed` | What a builder takes: `path`, `Event`, `Check`, `Accessibility` | [Screens](../../docs/agent-ui/screens.md#data-beside-the-components) |
| | `dataset` | A table and a figure made from your records, for the components that show them | [Tables and figures](../../docs/agent-ui/tables.md) |
| | `Catalog`, `check_message`, `Validator`, `ServedCatalogs` | A catalog document, every reason a page would refuse a message, what one page shows, and the catalogs that a page and a server agree on | [By hand](../../docs/agent-ui/by-hand-server.md#what-a-page-holds-and-the-catalogs-that-it-has) |
| | `decode_action`, `IssuedActions`, `read_data_model` | What a person did and typed, taken only when this server offered it | [By hand](../../docs/agent-ui/by-hand-server.md#a-press-returned-data-and-a-function) |
| `basic` | `basic` | The standard's Basic Catalog: its document, a builder for each of its 18 components and its functions, and the text for a model | [The components](../../docs/agent-ui/screens.md#the-components) |
| `data` | `data` | The catalog Forma Data in the same way: a `Table` and a `Figure` | [Tables and figures](../../docs/agent-ui/tables.md) |
| `build` | `build` | Writes the builders of a catalog of your own, from a build script | [Components of your own](../../docs/agent-ui/components.md#on-the-server) |
| `conversation` | `conversation` | A whole conversation: one trait, the route of the agent, and one call for the handler of your page | [A conversation](../../docs/agent-ui/conversation.md) |
| `agent` | `agent` | The model kit: what a model is told, the check of its answer and the repair. It makes no network call | [A model draws the screen](../../docs/agent-ui/models.md) |
| `agui` | `agui` | Surfaces in the runs of `forma-ag-ui`, for a handler of your own | [By hand](../../docs/agent-ui/by-hand-server.md#a-surface-in-the-runs-of-forma-ag-ui) |
| `eval` | `eval` | Works out a binding, a function and a rule as a page does | [By hand](../../docs/agent-ui/by-hand-server.md#a-press-returned-data-and-a-function) |
| `ssr`, `server` | `ssr`, `server` | Writes a surface as HTML, and puts it into the first response of a page of `forma-server` | [The first response](../../docs/agent-ui/first-response.md) |
| `testing` | `testing` | `SurfacePage`: a page with surfaces for the tests of an agent, without a browser | [Testing](../../docs/agent-ui/testing.md#the-agent-against-a-page-that-is-a-struct) |

[The guides](../../docs/agent-ui/README.md) begin at the beginning, and
[An agent without `Conversation`](../../docs/agent-ui/by-hand-server.md) has each part by hand. The examples run in
a checkout:

| | |
|---|---|
| [`examples/surface_server.rs`](examples/surface_server.rs) | A whole server by hand: a list with a field and a button, a question, a tool of the page and a recorded model. `cargo run -p forma-a2ui --features agui,agent --example surface_server` |
| [`examples/write_builders.rs`](examples/write_builders.rs) | Writes the builders of a catalog to a file, for a project that commits them |
| [`examples/builders`](examples/builders) | The files that it writes for the Basic Catalog and for Forma Data |
| [`examples/served_surface.rs`](examples/served_surface.rs), [`served_cost.rs`](examples/served_cost.rs), [`dearest_drawing.rs`](examples/dearest_drawing.rs) | The first HTML of a surface, and what the dearest one costs. The tests and the measurements of the repository call them |
| [`examples/differences.rs`](examples/differences.rs), [`verdicts.rs`](examples/verdicts.rs) | What this side says of pairs of surfaces and of messages, for the tests that ask a browser the same |

## Before the first release

Nothing is on crates.io yet, so depend on a commit that you name, as above, and take `forma-ag-ui`, `forma-server` and
`forma-ir` from the same one. [The quickstart](../../docs/agent-ui/quickstart.md#before-the-first-release) has the
lines for a clone beside your application, which name each crate by its path. Its own application is built a third
way: from crates that were packed out of the clone.

## License, and security

[MIT](LICENSE), as the rest of [the repository](https://github.com/getforma-dev/forma). To report a weakness, write to the
address in [the security policy](../../SECURITY.md), and open no public issue.
[The threat model](../../docs/design/agent-ui/SECURITY.md) says what the crate holds, and what it leaves to you.
