# forma-a2ui

The server side of A2UI 1.0: it builds a screen from a component catalog, checks it
before it is sent, and sends only what changed.

**Experimental and unpublished.** The browser side is
[`@getforma/a2ui`](../../packages/a2ui/README.md).

Before the first release, depend on a commit you name:

```toml
[dependencies]
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
```

## Build a surface, and send only what changed

```rust
use forma_a2ui::{diff, Difference, Surface};
use serde_json::json;

let mut surface = Surface::new("orders", &catalogs)?;      // the page's catalogs, the surface's own first
surface
    .component("root", "Column", json!({ "children": ["total", "send"] }))?
    .component("total", "Text", json!({ "text": { "@path": "/total" } }))?
    .component("send", "Button", json!({
        "child": "label",
        "action": { "event": { "name": "send_order", "context": { "order": 7, "note": { "@path": "/note" } } } }
    }))?
    .component("label", "Text", json!({ "text": "Send" }))?
    .data("/total", json!("3 orders"))?;
let message = surface.paint()?;                            // one createSurface

match diff(&shown, &surface)? {                            // the page has `shown`
    Difference::Changes(messages) => { /* apply to the surface that is there */ }
    Difference::FullPaint(message) => { /* replaces it */ }
}
```

| | |
|---|---|
| A mistake | Found at the line that makes it. `paint` reports what only the whole can show, such as a child that never came |
| Data | Written where it changed. A member of an object that did not change is not sent again, also in the rows of a list, because a person may have typed into it. It is when a list gets longer or shorter, or when the choice is a full paint, which sends all of the data. Give every path that an input is bound to a first value, such as `""`: the differ cannot know what was typed at a path that the data does not name, and may delete it |
| A row more | With rows as components, the list of ids and the new row. With rows in the data, one write at the end of a list, and in the middle the rows after it too |
| A full paint | When the changes would be more bytes, more than 200 messages, or refused by the page that shows the old surface |

**Rows that move.** Say which field is the key of a row, on the component that holds the template. Then the page keeps what a
person is doing in a row when the list changes its order. Without it rows are matched by their place. The builders below have
no method for it, so write that one component as JSON:

```rust
surface.component("orders", "List", json!({
    "children": { "path": "/orders", "componentId": "order" },
    "@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } }
}))?;
```

### With builders from the catalog

The feature `build` writes a builder for each component and function of a catalog. A misspelled component, setting, choice
or declared event does not compile then, and neither does a required setting that was forgotten.

```toml
[build-dependencies]
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["build"] }
```

```rust
// build.rs
fn main() -> std::io::Result<()> {
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap_or_default());
    forma_a2ui::build::write_builders("catalogs/reports/generated/catalog.json", out.join("reports.rs"))
}
```

```rust
mod reports {
    include!(concat!(env!("OUT_DIR"), "/reports.rs"));
}
use forma_a2ui::typed::path;
use reports::{SummaryTable, SummaryTableRows, SummaryTableSelect};

let rows = totals.iter().map(|it| SummaryTableRows::new().id(&it.id).label(&it.name).total(it.total));
surface.add("root", SummaryTable::new()
    .title("Sales by region")
    .rows(rows.collect::<Vec<_>>())
    .selected(path("/region"))
    .select(SummaryTableSelect::new()))?;                  // the event `select_row`, with what is at /region
```

| | |
|---|---|
| A setting | Takes a value. Where the catalog allows it, also a `path` in the data or a call, such as `call::FormatDate::new().value(path("/at")).format("d MMM")` |
| A list of components | `.children(["total", "send"])`, or `.children(path("/items").each("item"))` for one component for each item |
| An action | `Event::new("send").context("note", path("/note"))`, or a call. When the catalog declares the event, only that one fits. It binds its context to what the settings are bound to |
| `add` | Ends in `component`, so the same check holds what a type cannot say: a range, a format, an id that is there twice |
| Two catalogs, or two versions of one | A module for each. `add` names the catalog of a component that is not of the surface's own |
| A name that Rust has taken | `r#type`, `self_`. A name that cannot stand in Rust, or two that become the same, fail the build with their place in the document |
| Without a build script | Call `write_builders("catalog.json", "src/reports.rs")` from a small binary of your own, and commit the file. In a checkout of this repository there is one: `cargo run -p forma-a2ui --features build --example write_builders -- catalog.json reports.rs` |

[`examples/builders/basic.rs`](examples/builders/basic.rs) is the file for the Basic Catalog.

## Take what a person did

```rust
use forma_a2ui::{decode_action, IssuedActions};

issued.issue(&surface);                                    // kept with the thread, after each surface that is sent

let action = decode_action(&user_action, &issued, &catalogs)?;
if action.name == "send_order" {
    issued.take_once(&action)?;                            // where a retry must not run it twice
    let order: Order = serde_json::from_value(Value::Object(action.context))?;
}
```

`IssuedActions` is plain data. Only what a surface of this thread offers now is taken, with the context it was offered
with. What the server wrote out comes back as the server wrote it. **What it bound is user input**, and whether this
person may do it is for the application to decide. `read_data_model` reads the data a page returns, for surfaces built with
`send_data_model` and no others.

## In the runs of forma-ag-ui

The feature `agui` carries surfaces in the runs of [`forma-ag-ui`](../forma-ag-ui/README.md). The page's half is
`@getforma/a2ui/ag-ui`. [`examples/surface_server.rs`](examples/surface_server.rs) is a whole server: a shopping list with
a field and a button, which these lines are from. It needs the feature `agent` too, for the plan that its recorded model
draws.

```rust
let policy = allow_surfaces(DefaultTrustPolicy::new().allow_state(reads_as::<Shopping>));
```

A handler reads what the page says before the run starts. The thread keeps the `PageSurfaces`, so they go when it is
deleted or expires.

```rust
// What this visitor's thread has kept. A thread id alone says nothing: anyone can send it.
let surfaces = PageSurfaces::of(request.input());
// An HTTP 422 when the page has none of these catalogs.
let page = PageRequest::read(request.input(), &app.served, &surfaces, SystemTime::now())?;
```

The run finds out what the request is for, and what the page shows:

```rust
// What the page shows, when it asks for changes only. It can say anything, so this may find nothing.
let shown = page.shown("shopping").and_then(read);
let old = shown.and_then(|shown| screen(&page.catalogs, &shown, draft).ok());

// What was taken away in a run that the page lost. This server takes nothing away, and yours may.
for gone in surfaces.remove_again(page) {
    gone.send(&mut run).await?;
}
```

```rust
match &page.asks {
    Asks::Action(action) if action.name == "add" => {
        bought = action.context.get("name").and_then(Value::as_str);
        draft = "";
    }
    Asks::Question => bought = input.question().and_then(words),
    // `Paint`, and `Refused`: the page gets the surface as it is.
    _ => {}
}
```

Then it takes the page to the next surface. That is a change if the page asked for one, and a full paint if not:

```rust
let new = screen(&page.catalogs, &shopping, draft).map_err(Failed::Surface)?;
let update = surfaces.show(old.as_ref(), &new).map_err(Failed::Surface)?;
surfaces.keep(&mut run); // before the page can press anything on it
update.send(&mut run).await?;
```

| | |
|---|---|
| `screen` | One function from a state to a surface. The state of the request makes the new one, and the state that the page names makes the old one, so the server needs no copy of what it sent |
| Keep before you send | A page that loses the connection still shows the old surface. When the new one is kept first, a button that it does not have any more cannot be used twice |
| `Asks::Refused` | Someone used what this thread does not offer now, as on an old page or after a restart. Do nothing of it, and draw the surface. After a restart the next press is taken. If the page shows a button of an earlier release, the next press is refused too and brings the whole new surface, and the one after it is taken |
| `surfaces.remove`, `remove_again` | `remove` takes a surface off the page. A full paint of the others does not, so a removal that a lost connection swallowed has to be sent again. `remove_again` gives those at the start of each run, until the page says that it has everything |
| A surface that a run of another tab took away | Stays on this one until its next run, which brings it the thread. What is pressed on it is refused. What a run without words took away can stay longer, so say something in a run that takes a surface away |
| Another layout in a new release | An open page gets the changes of the data and keeps the earlier layout, unless a press on it is refused. To bring it the new one, put a number into the state that you raise with the layout, and pass no `old` for a state with another number |
| A surface that is too large | `show` refuses one whose full paint is over 1,048,576 bytes, also when little of it changed: a page reads no larger event, and one that lost the connection needs all of it. Nothing is recorded then. Show fewer rows |
| What a person typed | `page.data`, for a surface built with `send_data_model`. Build both surfaces with it, and the text stays, also through a full paint |
| A page that was loaded again | Asks with `bridge.input({ replay: true })`. The endpoint gives it the conversation, the state and the surfaces from the thread, and your code does not run. The next change is a small one |
| A page that missed a run, or a second tab | Gets the same at the head of its next run, and the state of the thread instead of its own. `page.shown` is `None`, so it is painted in full |
| A long life | After 256 messages with changes, or changes of more than 50,000 JSON values in one run, a surface is painted in full. So a page always takes the next change, and what a thread keeps of a surface has a bound |
| `page.errors`, `page.ignored` | For your log: what the page could not draw, and what of the request was not taken. Neither fails the run |
| Every other client | Gets full paints that are right on their own. Nothing is said only in Forma's additions |

## Test a handler that draws

With the feature `testing`, `SurfacePage` puts surfaces on the [`TestPage`](../forma-ag-ui/README.md#test-your-handler) of
`forma-ag-ui`. It draws nothing and needs no browser. It holds what a page would show, and says with each request what the bridge
of `@getforma/a2ui` says.

```rust
#[tokio::test]
async fn what_a_person_types_and_presses_is_on_the_list() {
    let page = TestPage::new(app(), "/agent").header("cookie", "visitor=ada").with_state(json!({}));
    let mut page = SurfacePage::new(page, vec![basic()]);

    page.run(page.saying("milk")).await.unwrap();
    page.write("shopping", "/draft", "bread");
    page.run(page.pressing("shopping", "add")).await.unwrap();
    assert_eq!(page.surface("shopping").data()["items"], json!([{"name": "milk"}, {"name": "bread"}]));
    assert_eq!(page.last_words(), "bread is on the list.");
}
```

| | |
|---|---|
| `page.write(surface, path, value)` | The data at a path changes, as when the person types or chooses. The server hears of it with an action, and with each request if the surface sends its data. It does not look for a field that is bound there, so test in the page that yours writes where the action reads |
| `page.pressing(surface, component)` | The request of a press, with the context worked out from the data. `raising(surface, component, setting, row)` is for a component with several actions, and for one in a list, whose row is a path such as `/items/0` |
| `page.surface(id)` | The components and the data, for your assertions |
| A message that a page would refuse | Fails the test with the component, the place and the reason. So does a surface that is not whole when its run has finished, and a press that no person could make, because a check rule stands against it |
| What is not there | The functions that only a browser computes, such as `formatDate`. A press whose context needs one fails and says so. How a component looks, and which data its field changes, is tested in the page: [`@getforma/a2ui/testing`](../../packages/a2ui/README.md#test-your-components) |

## Agree on a catalog with a page

```rust
use forma_a2ui::ServedCatalogs;

// Version 2 is new. Pages built with version 1 are served for another month.
let served = ServedCatalogs::new(vec![v2]).older(v1, end_of_the_month);

// `capabilities` is the page's `a2uiRendererCapabilities`, or `None` when it sent none.
let catalogs = served.agree(capabilities, SystemTime::now())?;   // Err: CATALOG_NOT_FOUND
let scope = Scope::new(&catalogs, Some(catalogs[0].id()));       // the page's preferred one
```

An older version goes only to a page that names it. A catalog that a page describes itself is never read.
`catalogs` is empty only when the server has none and the page stated no preference.

## Check a message before it is sent

```rust
use std::sync::Arc;
use forma_a2ui::{check_message, Catalog, Scope};

let catalogs = [Arc::new(Catalog::from_json(&document)?)];   // once, when the server starts
let scope = Scope::new(&catalogs, Some(catalogs[0].id()));   // the surface's catalogId
for problem in check_message(&message, &scope) {
    eprintln!("{} (component {:?})", problem, problem.component_id);
}
```

| | |
|---|---|
| A catalog | The JSON Schema document of A2UI 1.0. A `$ref` leads to a leaf definition in the document or to the standard's common types. Nothing is fetched |
| Keywords | `type`, `const`, `enum`, `properties`, `required`, `additionalProperties`, `unevaluatedProperties`, `items`, `$ref`, `allOf`, `anyOf`, `oneOf`, `not`, `if`/`then`/`else`, the bounds on numbers, lengths and items, `pattern`, and the formats `uri`, `date`, `time`, `date-time`. A document with any other is refused |
| A problem | The standard's error code, a JSON Pointer such as `/components/0/text`, the component's id, and a sentence without any data value |
| What it does not see | Rules that need the state of the surface: missing and duplicate ids, cycles, and who may sit in whom. A `Validator` sees them |

## Hold the surfaces of a page

```rust
use forma_a2ui::{ValidationConfig, Validator};

let mut validator = Validator::new(catalogs, ValidationConfig::outgoing());   // one for each page
for message in &messages {
    validator.check(message)?;    // send it only after this
}
validator.complete("main")?;      // the run ends: everything that was named must be there
```

| | |
|---|---|
| A refused message | Changes nothing. The error is a list of problems, and `refusal_of` makes the one report of it that a page would send |
| While a run is open | A child, the root, or the way to a component may still be missing. `complete` reports what is |
| Left behind | A component that a later message took out of the tree is no problem: no message can delete one |
| Another agent's messages | `ValidationConfig::forma()` also lets through what a newer 1.x peer adds, as a Forma page does |
| Caps | Those of a page: 50 levels, 10,000 components and 10,000 drawn nodes in a surface, 32 surfaces |
| Cost | It follows the message, not the surface: a few microseconds for one changed component. Two kinds cost more, up to the caps: taking a branch out costs the size of the branch, and where the longest list could pass the node cap, the nodes are counted one by one |
| To undo a run | Keep a clone from before it |

## Work out what a page would show

With the feature `eval`. A setting may be bound to the data or be a call. `resolve_dynamic` says what it stands for, with the answer of a page.

```rust
use forma_a2ui::eval::{resolve_dynamic, Budget, Evaluation};

let budget = Budget::new();       // one for each drawing
let evaluation = Evaluation { data: &data, catalogs, path: "/", index: None, budget: &budget };
let greeting = json!({ "@call": "formatString", "args": { "value": "Hello, ${/user/name}!" } });
let title = resolve_dynamic(&greeting, &evaluation);   // it borrows from the greeting and from the data
assert_eq!(title.to_text(), "Hello, Ada!");
```

| | |
|---|---|
| Computed | `required`, `regex`, `length`, `numeric`, `email`, `formatString`, `and`, `or`, `not` |
| Late: `null` here, and the page works it out | `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, which need the browser's language data, and every function of your own catalogs |
| A failure | `null`, as in the page. `try_resolve_dynamic` says why |
| Check rules | `evaluate_checks` |
| The types and the rules of a view | `fit` and `derive` |
| Caps | When `budget.is_spent()`, do not use the drawing. [SSR.md](../../docs/design/agent-ui/SSR.md), section 3, has the numbers |

## A table and a figure from your records

The catalog "Forma Data" of [`@getforma/a2ui-data`](../../packages/a2ui-data/README.md) has a `Table` and a `Figure`, which the Basic Catalog lacks. Each is bound to one object in the data that says what it is: headings and units beside the numbers. `dataset` makes that object from what a query returned.

```rust
use forma_a2ui::dataset::{Column, Dataset, Figure, Good, Order};
use serde_json::json;

let records = [
    json!({ "depot": "Northgate", "parcels": 12840, "revenue": 51360.5 }),
    json!({ "depot": "Harbour", "parcels": 9870, "revenue": null }),
];
let columns = [Column::text("depot", "Depot"), Column::number("parcels", "Parcels"), Column::number("revenue", "Revenue").unit("EUR")];
let table = Dataset::from_records(columns, &records)?
    .share_of("parcels", "Share")?
    .sorted_by("parcels", Order::Descending)?
    .as_of("2026-12-14T06:00:00Z")?
    .source("dispatch log");
// For `surface.data("/app/depots", table.placed())`, with a Table whose `data` is `{"@path": "/app/depots"}`.
assert_eq!(table.placed()["rows"][0]["cells"], json!([{ "value": 56.5 }, { "value": 12840 }, { "value": 51360.5 }]));
assert_eq!(table.placed()["rows"][1]["cells"][2], json!({}));

let figure = Figure::new(48210)?.previous(45310)?.period("week 49").good(Good::Up);
assert_eq!(figure.placed(), json!({ "value": 48210, "previous": 45310, "period": "week 49", "good": "up" }));
# Ok::<(), forma_a2ui::dataset::DatasetError>(())
```

| | |
|---|---|
| A record | Anything that `serde` writes as an object: a `serde_json::Value`, a map, a struct that derives `Serialize`. A column reads the member of its key. What is null or not there is an empty cell, never 0 |
| The first column | Names each row, and is the row's key. Where two records share a name, `from_keyed_records` takes the member that tells them apart |
| `sorted_by`, `share_of` | Over all the records, before the cut. The column says how the rows stand, and a share is of the whole, to one decimal |
| `first`, `total` | A table is cut to its first 200 rows when it is placed, and says how many there are. `first` sets another number, up to what a surface holds: 10,000 rows of lists, of which a column, a row and a cell are one each. `total` is for records that are a part already, as a query with a limit returns them |
| A refusal | A `DatasetError`, which says what was wrong and in which record: `record 3: its "parcels" is the text "many", and the column takes a number` |
| What it holds | A row for each record until it is placed, about 200 bytes for six short columns. With a million records, ask your database for the first 200 and the count |

The page writes each number and day in the person's language. The first HTML of a server has them as the data holds them, with the unit in the heading. The document of the catalog is in your build's output when `catalogs` names the package: `a2ui/catalogs/data/v1/catalog.json`.

## Write a surface into the first response

With the feature `ssr`. `render` writes a surface as HTML, so a page shows it before any script runs, and takes it over with `hydrateWhenReady` of `@getforma/a2ui/adopt` without making a node. The walker of `forma-ir` writes each component from its compiled view, as it writes a page.

```rust
use forma_a2ui::ssr::{render, Page, Views};

// Before the server listens: the views that the build compiled for the catalog, with its notes for the server.
let views = [Views::new(Arc::clone(&catalog), &server, modules).map_err(|errors| errors[0].to_string())?];

// For a request: what the page will draw with, and the surface.
let page = Page {
    locale: "en".to_owned(),
    time_zone: None,
    media_origins: vec!["https://shop.example".to_owned()],
    label: "Assistant".to_owned(),
    address: Some("https://shop.example/orders".to_owned()),
};
let html = render(&surface, &views, &page)?;
document.push_str(html.as_str());   // into the element that the page gives `hydrateWhenReady` as the host
```

A Forma build with `ssr` writes one compiled module for each view and names them in its manifest, under the id of the catalog, with the notes (`server.json`) beside them. `Views::new` takes both and checks every view against the document of its catalog. A view that a server cannot draw as a page draws it stops the start, and no request.

| | |
|---|---|
| The HTML | The frame with the application's label, the components as the page has them at the moment it takes over, and a block with the one message that paints the surface. Every text of an agent is escaped by the walker, and the block holds no `<` |
| What waits for the page | A function that needs the browser's language data (`formatNumber`, `formatCurrency`, `formatDate`, `pluralize`) and every function of your own catalogs: the text is empty at first. A value that only the page works out, such as the path of an icon. A component without a view, which is an empty hidden box |
| Media | An address is written only if `media_origins` allows it, because a browser loads it before any script of the page has looked. The list has no default. A relative address continues `address`, and is left out without one |
| `@accessibility` | The label and the description go on the element that the view marks with `data-control`, `live` and `hidden` on the component's. A label that is not ASCII, or beside a frame whose label is not, comes when the page has taken over |
| With `agui` | `PageSurfaces::serve` writes the same HTML and records what the surface offers, so a press on a served button is taken. Keep it before you answer |
| Errors | `RenderError`: `Surface` with what a page would refuse, `View` with the id of a component that the views cannot draw, `TooLarge`. Nothing is written then, and the page draws the surface from the stream |
| Caps | 2,097,152 bytes of HTML, 1,048,576 bytes of the block, the budget of one drawing (`eval`), 100,000 places in the data, 12 levels of components, and a DOM id of 1,024 characters. [SSR.md](../../docs/design/agent-ui/SSR.md) has the reasons |
| A page that is stored | The HTML holds one person's data. Send `Cache-Control: no-store` with it |

`Surface::from_messages` makes a surface of what a model wrote: one `createSurface`, and the `updateComponents` and `updateDataModel` that follow for it. Each is checked as a page checks it. Messages with `sendDataModel` or `metadata` on the surface are refused: whether a page returns what a person types is yours to decide, with `send_data_model` on the surface.

### In a page of forma-server

With the feature `server`. Two calls put that HTML into a page that `forma-server` renders, with the headers of
every page: `Cache-Control: no-store`, the nonce and the policy.

```toml
[dependencies]
forma-server = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
forma-ir = { git = "https://github.com/getforma-dev/forma", rev = "<commit>" }
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["axum"] }
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["server", "agui"] }
```

All of them from one commit, also `forma-server` and `forma-ir`, which are on crates.io. To Cargo a crate from there is
another one than the same crate from git, so a `RenderCtx` of the one does not fit the other (`E0308`). The released ones
also lack what this needs. The page is built from the same commit:
[how to pack `@getforma/build` and `@getforma/a2ui`](../../packages/a2ui/README.md#use-it-before-the-first-release).

```rust
use forma_a2ui::server::{views, with_surface};

// Before the server listens. `manifest` is the text of the build's manifest.json, and `embedded` gives a file's bytes.
let views = [views(&manifest, Arc::clone(&catalog), embedded)?];

// In the handler of the page, whose markup has <div data-forma-place="orders"></div>.
let ctx = with_surface(RenderCtx::new(), "orders", html)?;
let response = orders.render(&Orders {}, &ctx)?;
```

| | |
|---|---|
| `views` | Finds the compiled views of a catalog in the manifest's `catalogs`, holds each file to the SHA-384 digest that the manifest lists, and checks them as `Views::new` does. Call it for each catalog the server draws with, and do not start on an error |
| The build | `ssr: true` and `catalogs`: the path of your `catalog.ts`, or `'@getforma/a2ui/basic'` when the application draws with the Basic Catalog alone |
| An island | The page needs an island, whatever it does. The build gives a page without one no script, and says no more than `no interactive region`: the surface is then shown and never becomes live |
| The size of the page | With an island beside the surface the build stops with `BUILD-819`: the route has about 30,300 bytes gzip of `@getforma/core`, where a page may have 28,420 by default. Allow it for the route: `sizeBudgets: { version: 1, routes: { '/orders': { forma: { error: 31_000 } } } }`. A page that also draws the agent's questions with `@getforma/a2ui/approvals` needs `agentUi: { error: 74_000 }` beside it |
| `with_surface` | Puts a surface into the place, after what is there, and sets `<html lang>` to the language it was drawn with, because the page compares the two. Another language than the page already has is an error, `OtherLanguage`. All pages of a native navigation group have one language. **The direction is yours**: for a language that is written from the right, put `dir="rtl"` on an element of the page around the place |
| The place | One empty `<div data-forma-place="NAME"></div>` of the page, outside every island. The page gives that element to `hydrateWhenReady` as the host. A page without it is not sent: `RENDER-106` |
| When `render` refuses | Send the page without the surface. The page finds its place empty and asks for a paint with its first request |
| Who keeps what was offered | A page handler has the thread and no run. `PageSurfaces::of_thread` reads what the thread kept, `serve` records what the new surface offers, and `keep_in` puts it back. Save the thread before the response leaves. A page that is loaded again offers what it did: then the thread is as it was, and there is nothing to save. Each new visitor is a thread in your store, so serve a surface to a person whom your sign-in knows, or keep such threads where they expire |
| While a run is open | Do not save the thread. The run could not save its end over yours, and what it did would be lost. `thread.is_cut()` says that one may be open. If there is something new to save then, send the page without the surface |
| What the thread has beyond the surface | An open run, one that was cut, and a question that waits for an answer are not in the document. Say so on the page when `thread.is_cut()` or `thread.interrupts()` is not empty, and the page asks for the thread once ([its half](../../packages/a2ui/README.md#a-page-that-arrives-drawn)) |
| A model that changes a served surface | `page()` has what the runs of the thread sent, and not what `serve` wrote. So first send the surface in that run, `show(None, &surface)`, `keep`, `send`, and then take `page()` for the model. In the other order the person sees the surface of the last run come back |
| How long it takes | Up to some 0.3 s of a processor in an optimized build, and 143 MB, for the dearest surface that a page takes. It does not yield. Hold what a page may send as its state to a size of your own, as the example does. Draw what has no such bound in `tokio::task::spawn_blocking`, a few at a time |
| The id of the thread | Give each person one of their own, and refuse a request that names another. A page that stays open while somebody else signs in sends its state under the new cookie, and a constant id would save it as theirs |
| Native navigation | A page that is reached without a full load gets its place empty, and draws the surface from a request. So the one script of the group bundles what draws: `@getforma/a2ui`, the catalog's entry, `@getforma/a2ui/adopt` and `@getforma/a2ui/ag-ui` |

[`e2e/agent-ui/served-page`](../../e2e/agent-ui/served-page) is a whole application: the build, the page, the script that takes the surface over, and the server with a scripted agent.

## Let a model draw

With the feature `agent`. The crate has no network client and knows no provider: the application calls its own model.

```rust
use forma_a2ui::agent::{Drawing, Message, ModelKit, Provider};

// Once, when the server starts: the document, and the `instructions.md` generated with it.
let kit = ModelKit::new(&document, include_str!("../catalogs/reports/generated/instructions.md"))?
    .with("You help people read their reports.");

// For each request. `page` is the Validator that holds what this page shows.
let drawing = Drawing::new("main", vec![Message::User(question)]).with_data(report);
let mut attempts = Vec::new();
let drawn = kit.draw(&my_model, &mut page, &drawing, &mut attempts).await;
for attempt in &attempts {
    log::info!("{attempt}");                 // refused ["VALIDATION_FAILED"], 8434 tokens in, 4480 out
}
for message in drawn? { /* send it */ }
```

`my_model` implements `Provider`: it sends `request.system`, `request.tool` and `request.messages`, and gives back the tool calls as text, whether the answer was cut off, and the tokens.

| | |
|---|---|
| What the model is told | The rules that hold for every catalog, the catalog's `instructions.md`, and what the application adds in its code. All three are `&'static str`: text that arrives while the server runs does not fit into the system role |
| What is checked | The whole answer, against the surfaces of the page and as if it were already sent. The finished surface must have a root, and everything it names |
| A wrong answer | Goes back with the code, the place and what the instructions say of that setting, at most twice. An answer that was cut off gets a short message of its own. So does one that is no JSON: the message says what stands where the text broke and which brackets are open there, and the answer itself is not sent back, because a model that has it in front of it writes it again with its mistake |
| Messages before the wrong one | Undone with it. An answer is drawn whole or not at all, so nothing has to be taken back from a page |
| The application's data | `with_data` puts it under `/app` in the surface's data. The model gets names, types and lengths, and no value. It can bind to it, cannot write there, and a binding to a place that is not there is refused. Names are told, up to 100 in one object, so do not use a person's data as names. The text has at most 16 KB: data that needs more, also without its names, is told as `any` |
| What a person types over it | An input may be bound under `/app`. The page then has what was typed, and `page` on the server has your value. Each `with_data` sends the data again, also when it is the same, and so takes back what was typed. Leave `with_data` out to keep it. What comes back from under `/app` is the person's: check it like any input |
| Size | Each message fits into one event, with the application's data in it. Data that does not fit alone is a `DrawError::Application`, before any call |
| Refused from a model | `sendDataModel`, `metadata`, a catalog the page does not have, another surface than the one asked for, `deleteSurface`, and calls of functions as messages. The application asks for `sendDataModel` itself, with `with_send_data_model` |
| The record | `Attempt`: tokens counted as AG-UI counts them, and codes. No `Debug` or `Display` of the kit shows what was said: `DrawError` prints its kind and the codes. The sentences and the provider's error are in the variant |

**What it does not see.** A valid screen can mislead: a wrong word, a figure the model wrote itself, or a button that says "Cancel" and raises `delete_all`. An event may have any name. So decide on the name and the context of an action when it arrives, never on what the button said, and place the figures yourself.

### While the model writes

A model takes seconds to write a screen. `stream` gives the messages for the page while the answer still arrives, so
the first component is there long before the last.

```rust
// Once. A kit whose drawings arrive in parts tells its model the order that shows something early.
let kit = ModelKit::new(&document, include_str!("../catalogs/reports/generated/instructions.md"))?.streaming();

// For each request.
let mut parts = kit.stream(&my_model, &mut page, &drawing, &mut attempts);
while let Some(messages) = parts.next().await? {
    // send them: the page shows them at once
}
```

`my_model` implements `StreamingProvider` beside `Provider`: it says which tool is called, gives the next bytes of its
arguments, and at the end the tokens. The documentation of the trait says how Anthropic's and OpenAI's streams fit,
with a whole example. A model that has only whole answers needs none of this, and `draw` is as it was.

| | |
|---|---|
| What goes out early | A model writes a screen as one long `createSurface`. The standard gives the same surface to one that is followed by `updateComponents` and `updateDataModel`, so that is what the page gets: the surface when its own settings are written, then each component, then each member of its data. What became complete in one piece of the answer is one message |
| Half a message | Never goes out, wherever a piece ends: inside a character, an escape, a number or a name. Each message has passed the checks of `draw` on `page` before it is given |
| The whole answer | Is judged when it is over, by the code of `draw`. The page has it already. If the parts did not add up to it, as for an answer that is written in an unusual order, the page gets the difference |
| A wrong answer | What the page shows stays while the model writes again. A repair is drawn whole, and the page gets the difference to it: the components that changed, or the surface anew when the repaired screen leaves out a component that is shown |
| No valid answer, or the provider fails | The page is taken back to where it was before the drawing, a new surface is deleted, and then the error is returned. So nobody is left with half a screen that looks finished |
| A person leaves, or stops the run | Drop the drawing. The request to the model ends with it, `page` holds exactly what was given, and `attempts` has the open call as `unfinished` with what was known of its cost |
| What is read | 1,048,576 bytes of an answer, as for a whole one. A longer one is let go of there, also when it never ends. Each byte is looked at once, so an answer that comes one byte at a time costs no more |
| A button on the screen | May not be used while the screen is drawn, nor after a drawing that was dropped: its label may be the new one while its action is still the old one. With the feature `agui` the lines below see to that |
| `with_send_data_model` | Counts when the drawing creates the surface. One that is there keeps what it was created with, also when it is painted anew |
| `next` that is dropped while it waits | Ends the request to the model, and the drawing. The call after it takes the page back to where it was, and the one after that returns `DrawError::Unfinished`, so a half screen never passes for a whole one. Do not race `next` against a timer: to do something else meanwhile, pin the future of one call and go on with the same one |

#### In a run of forma-ag-ui

[`examples/surface_server.rs`](examples/surface_server.rs) has a recorded model draw a plan beside the shopping list
when a person says `plan the week`. The model draws on the page as the thread was shown it:

```rust
// What the page was shown, as far as this server knows. The model draws on it.
let mut shown = surfaces.page(&page.catalogs);
```

Each time the model has written something, it goes out: the surface in full the first time, then only what is new.

```rust
let update = surfaces.add(page, parts.page(), "plan", &messages);
let update = update.map_err(Failed::Surface)?;
surfaces.keep(run); // nothing on the plan can be pressed while it is written
update.send(run).await?;
```

When the drawing is over, with its screen or with an error that took the page back, the surface offers something again.
`written` gives what the page still lacks of it, which is nothing for most surfaces:

```rust
let rest = surfaces.written(&shown, "plan");
let rest = rest.map_err(Failed::Surface)?;
surfaces.keep(run);
rest.send(run).await?;
```

A run that was stopped in the middle never gets there. The next one finds what it left:

```rust
let halves = surfaces.unwritten().into_iter();
```

| | |
|---|---|
| `page` | Has what the runs of this thread sent. A surface that `PageSurfaces::serve` wrote into a document is not on it, or is there as the last run left it: send it first, with `show(None, &surface)`, `keep` and `send` |
| `add` | Takes back what the surface offered, so a press on it is `Asks::Refused` until `written`. It sends a full paint in place of a change when the messages create the surface or the page has no room for a change, and a removal when the messages deleted the surface. When the surface does not fit into one event it is an error, and the surface stays among the `unwritten`. The next `add` then tries to paint it in full. If it still does not fit, a later one tries again: after two messages more, after four, and so on, and those between are errors too. After a `show` of a surface that fits, `add` sends changes to that one. Take `page` again first |
| A surface with very much data | A page takes no change of one with about 100,000 JSON values, so it would go out in full for each message. `add` holds the messages in place of that: the surface goes out in full after 256 of them, then after 512 and so on, and `written` gives the rest |
| `unwritten` | The surfaces of a thread whose drawing was dropped. A page may show half a screen of each. The example removes them at the start of the next run; to write them again is as good |
| The record | The thread keeps what was sent, as for every surface. A page that was loaded again gets the part that was sent, and no more |
| A test without a model | `Recorded::new(replies).in_pieces_of(7)` gives each recorded reply seven bytes at a time |

### The tool's schema, and strict modes

`request.tool.parameters` is a JSON Schema made from the document, with every component and setting. For the Basic Catalog it has 12 KB; the document has 28. The sentences are left out, because the instructions have them. It guides the model and is not the judge. Do not turn on a provider's strict mode for it. Such modes take a part of JSON Schema, which differs from one to the next, and these things are usually outside it:

| Rule | In the schema | Held by |
|---|---|---|
| Optional settings, objects with any names (`dataModel`, `context`, `args`) | Yes. Strict modes often want every property required and every object closed | The validator |
| `not`, `if`, `then`, `else`, and exactly one of several forms | Left out, or as "any of them". The format of a date in `DateTimeInput` is such a rule. Where one of them may describe further settings, the object is left open | The validator, with an example in the instructions |
| The arguments of a function | Only the names of the functions | The validator |
| Ids that exist and are used once, a root, no cycle, who may sit in whom | JSON Schema cannot say it | The validator |
| The surface, the data under `/app` | JSON Schema cannot say it | The kit |

`Recorded` answers from a list, so an application tests its own prompts without a key.
