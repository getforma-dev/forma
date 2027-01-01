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

## A conversation, in one trait

Start here. An agent that draws into a page has to hold more than a surface: a second tab, a reload in the middle of an
answer, a question that waits, a person who signs in on a browser where somebody else left a page open. With the feature
`conversation` the crate holds all of that, and an application writes one trait with what only it knows. The page's
half is one call, [`conversation` of `@getforma/a2ui/conversation`](../../packages/a2ui/README.md#a-conversation-in-one-call).
The whole application that these lines are from is [`e2e/agent-ui/served-page`](../../e2e/agent-ui/served-page). Two larger ones, an assistant that asks
before it acts and a board with tables and figures, are in [`examples/agent-ui`](../../examples/README.md).

```toml
forma-a2ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["conversation"] }
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["axum"] }
```

**The state is the server's.** It is loaded from the thread, `reply` changes it, and `turn.show()` saves it and then sends
its screen. No page sends it: what a request carries as state is not read. So a press in an older tab acts on the list
as it is, and nobody's list is saved for somebody else. **And no page gets it**: a person sees of it what your surfaces show
and what your agent says, and nothing else is in any response.

```rust
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Shopping {
    items: Vec<String>,
}

/// The conversation of this application: who somebody is, what a thread remembers, its screen, and its agent.
#[derive(Default)]
struct Shop {
    /// With `STEP=1`, the clock of the scripted agent.
    steps: OnceLock<Arc<Semaphore>>,
}

impl Conversation for Shop {
    type Owner = Visitor;
    type State = Shopping;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        // `showing.owner` and `showing.thread` say whose list it is, and which: for a list in your database.
        let draft = showing.entered.text("shopping", "draft");
        Ok(agent::screen(showing.catalogs, showing.state, draft)?.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        agent::reply(turn, self.steps.get()).await
    }

    fn failed(&self, failure: &Failure<'_>) {
        log(failure);
    }
}
```

The screen of the list. A surface has an id of its own, and `showing.entered` and `turn.entered` name it by that id. It returns what a
person typed only if it is built with `send_data_model()`:

```rust
    let mut surface = Surface::new("shopping", catalogs)?;
    surface
        .add(
            "root",
            Column::new().children(["basket", "items", "draft", "add"]),
        )?
        // A relative address continues the address of the page: `Setup::path`.
        .add(
            "basket",
            Image::new().url("/basket.svg").description("A basket"),
        )?
        .add("items", List::new().children(path("/items").each("item")))?
        .add("item", Text::new().text(path("name")))?
        .add(
            "draft",
            TextField::new().label("To buy").value(path("/draft")),
        )?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/items", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that a request says what was typed
    Ok(surface)
```

| Member | What the application says with it |
|---|---|
| `type Owner` | Who somebody is: what your sign-in extracts from a request, which also implements `forma_ag_ui::Owner`. Threads are kept by its key |
| `type State` | What a thread remembers, `None` and `null` too. `()` when your database has it all: `screen` then reads the database, each time. It has to read back from the JSON that it is written as |
| `screen` | From a `Showing` to the surfaces: the `owner`, the name of the `thread`, the `state`, what the person typed (`entered`) and the `catalogs` to draw with. One function, for the first response of the page and for every answer. It may wait. [A surface is built](#build-a-surface-and-send-only-what-changed) from the components of a catalog. `Ok(surface.into())` is one surface in the conversation's own place, `Screen::from(a).and(b)` two, `.at("side", c)` one in another place, and `Screen::empty()` none |
| `reply` | What the agent does with one request. It gets a `Turn`. **The run ends when it returns**: with the questions of `turn.ask`, or else as a success, and with an error for an `Err` |
| `failed` | Your log. Whatever the conversation cannot do or refuses, it says here, once, with a code: `STORE_FAILED`, `STATE_UNREADABLE`, `SCREEN_FAILED`, `NOT_DRAWN`, `TOO_LARGE`, `STATE_NOT_KEPT`, `PRESS_REFUSED`, `STATE_NOT_SHOWN`, `NOT_ENTERED`, `REPLY_FAILED`, and `A2UI_CATALOG_MISMATCH` for a page of another release, which was refused before `reply`. What the conversation writes there holds no state and no word of a person. An error of yours that you hand on with `Failed::other` stands there in its own words. A panic is in the output of your process, and a store that never answers needs a timeout of its own |

None of the five has a default: an implementation without one does not compile. With the feature `agent` there is a
sixth, `attempted`, which has one that does nothing: your log of what each request of `turn.draw` to a model cost.

What the agent does, with the `Turn`:

```rust
    // An answer that comes again, as from an older tab, has been acted on or was lost with its run. The state is
    // the server's, so nothing is done for it twice: the page is shown the list, and the person asks again.
    let mut answers = turn.input.answers().iter();
    if answers.any(|answer| answer.entry.status == ResumeEntryStatus::Resolved) {
        turn.state.items.clear();
    }
    // What a person adds with the button, or says in words.
    let pressed = turn.pressed("add");
    let is_press = pressed.is_some();
    let typed = pressed.as_ref().map(|add| add.text("name"));
    let said = turn.said().filter(|words| *words != CLEAR);
    let name = typed
        .or(said)
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let name: Option<String> = name.map(|name| name.chars().take(MAX_NAME).collect());
    let asks = turn.said() == Some(CLEAR);
    if name.is_some() && turn.state.items.len() >= MAX_ITEMS {
        // The page has words for this code, and keeps what the person typed.
        turn.refuse("LIST_FULL");
    } else {
        turn.state.items.extend(name);
        if is_press {
            turn.entered.set("shopping", "draft", json!(""));
        }
    }
    step(steps).await;
    turn.show().await?;
    step(steps).await;
    if asks {
        turn.ask([Interrupt {
            id: format!("{}/clear", turn.input.run_id()),
            reason: "approval".to_owned(),
            message: Some("Clear the list?".to_owned()),
            ..Interrupt::default()
        }]);
    }
    Ok(())
```

| On a `Turn` | |
|---|---|
| `turn.state` | The state of the thread. Change it, and show it. No page gets it |
| `turn.show().await?` | **The one way from the state to the page**: it saves the state with the thread, as a write to your store in the middle of the run, and then sends its screen. So a person never sees what is not kept, also when the process ends while your model still works. If the store fails, nothing is sent and the run ends with `THREAD_NOT_SAVED`. A page that has what the thread sent last gets what changed, and any other page gets all of it. A surface that the screen does not make any more leaves the page. A state or a surface that is larger than one event of 1 MiB is refused (`TOO_LARGE`), and so is a state that does not read back (`STATE_NOT_KEPT`): a number that is not finite, or a field with `skip_serializing_if` and no `default`. Then nothing is saved, nothing is sent, `turn.state` is again what the thread has, the log hears it and the person is told. So a thread never holds what cannot be shown or read |
| `turn.said()` | What the person said in words, if the request is for that. The sentence from before a question is not said again when the answer comes |
| `turn.pressed("add")` | The press on a surface, if it is of this name, with its `context`: `press.text("name")` is an entry as text, and an empty one where there is none. It is a copy, so the state can be changed while you hold it. What the context holds from a field is what the page sent. **A surface that a model wrote may raise any name with any context**, behind any label. So an agent that lets a model write looks where the press was: `turn.pressed("add").filter(\|add\| add.surface_id == "shopping")` |
| `turn.refused()` | A press that was not taken: on something that this thread does not offer now, as from a page that was open while the server started again. Do nothing of it. The conversation sends the screen as it is, tells the person and says it in the log |
| `turn.entered` | What the person typed into the surfaces, each by its own id: `entered.text("shopping", "draft")`. Only for a surface that is built with `.send_data_model()`: of any other there is nothing. `set` changes what stands in a field with the next `show`, as to empty one. The log hears `NOT_ENTERED` when it names a surface that the screen does not make, or one that does not return its data |
| `turn.say("Milk is on the list.").await?` | Words of the assistant. The page reads them with `selectMessages(talk.client.store)` |
| `turn.ask([Interrupt { .. }])` | Asks the person. The run ends with the question, and the next request has the answer in `turn.input.answers()`, each with a `status` of `Resolved` or `Cancelled`. Act on those alone. The same answer again, as from an older tab, is in `turn.input.repeated_answers()`. The page draws each question as a form with `askPerson`, or with `askYesOrNo` where the agent only ever asks for a yes or a no |
| `turn.refuse("LIST_FULL")` | Tells the person that what they asked was not done, with a code that the page has words for. The run still ends in order, and the page keeps what the person typed |
| `turn.call("copy", &json!({ .. })).await?` | Has the page run one of its tools: one call with an id of its own. `false`, and nothing is sent, when this page does not offer the tool. The next request brings what it gave: `turn.result("copy")`, the last one if the request brings two of that tool |
| `turn.thread()` | The name that your page's handler gave the thread, such as `"list-42"`: with `turn.owner` it says which list in your database is meant. `showing.thread` is the same in `screen` |
| `turn.owner`, `turn.input`, `turn.page`, `turn.run`, `turn.surfaces` | Who asks, and the parts below, for what has no method here: a step on `turn.run`, the history in `turn.input` |
| `turn.draw(&kit, &model, &drawing).await?` | With the feature `agent`: [a model draws a surface](#in-a-conversation) while the run is open. It is the thread's and not the screen's: a page that is loaded later asks for it. `turn.asked()` is what the model is asked: what was said in the thread, and a press as one sentence, which tells what the model wrote and what the person typed and only names what the press brought of your records |
| `turn.shown()`, `turn.write(..)`, `turn.written(..)` | The same by hand, for an agent that does something between the parts |

A request that asks for the screen alone, as a page does when it was just opened, is answered with `screen`, and `reply`
is not called. A state that was changed and never shown is not saved in silence: the run ends with an error, and the log
hears `STATE_NOT_SHOWN`. A reply that changed no state and never called `show` is followed by the screen as it is, because it
may have written a table that the screen reads.

The page's handler stays your own. It makes the props and the title, and calls one function for the surfaces:

```rust
async fn show_list(State(app): State<App>, visitor: Visitor) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Shopping");
    let ctx = app.talk.serve(&visitor, "shopping", ctx).await;
```

`"shopping"` names the thread. A person has one thread for each name, so an application with several lists says
`"list-42"`, and reads its database by `showing.thread` in `screen` and `turn.thread()` in `reply`. The id of a thread is that name and a digest over the owner and the name. The agent's route works the
digest out again, and refuses a thread of another person with `THREAD_NOT_YOURS`, so the application is never asked whose
thread it is, and an id is the same after a restart. **A thread is made when the server names it**, here in `serve`:
no request makes one. So a person has the threads that your pages gave them, however many ids they work out, and a
thread that you delete does not come back with the next press of a page that still shows it. A page that no handler of
yours draws gets its id from `talk.open(&owner, "name").await`. The markup of the page has one empty element for the surfaces,
outside every island: `<div data-forma-place="list"></div>`. `serve` puts the surfaces there, and with them the thread
and the label for the page's script.

Everything is made once, before the server listens:

```rust
    let setup = Setup {
        catalogs: &[CATALOG],
        manifest: &assets::asset::<Assets>("manifest.json").map_err(io::Error::other)?,
        file: &|file| assets::asset_bytes::<Assets>(file).map(|bytes| bytes.to_vec()),
        page: &|ctx| Ok(list.render(&List {}, ctx)?),
        places: &["list"],
        origin,
        path: "/list",
        label: "Assistant",
        locale: "en",
        // Here anybody may load the page, and each new visitor is a thread in memory. Sign people in, or keep
        // the threads where they expire.
        endpoint: RunEndpoint::new(MemoryThreadStore::new()),
        options: Options::default(),
    };
    let talk = Conversations::new(Shop::default(), setup).map_err(io::Error::other)?;
```

```rust
    Router::new()
        .route("/list", get(show_list).layer(from_fn(visitor::sign_in)))
        .route("/agent", app.talk.agent())
```

| Of `Setup` | |
|---|---|
| `catalogs`, `manifest`, `file` | The catalog documents, the one of the surfaces first, and the build's manifest and files, in which the compiled views are found and held to their digests. [The build](#in-a-page-of-forma-server) writes them with `ssr: true` and `catalogs: ['@getforma/a2ui/basic']` |
| `page`, `places` | The page is rendered once with every place filled, so a place that its markup does not have stops the server before it listens. The first place is the conversation's own |
| `origin`, `path` | Your public origin and the path of the page, from your configuration and never from a request. The origin is written as a browser writes `location.origin`, as `https://shop.example` or `http://localhost:3000`: the page compares it with its own, so another spelling stops the start and the error says what to write. The agent's route takes the requests of this origin, also behind a proxy that changes `Host`, and of no other |
| `label`, `locale` | What the page calls the frame around a surface, and its language. The page's script reads the label from the document |
| `endpoint` | `RunEndpoint::new(store)` of `forma-ag-ui`, with its budget, its audit log and its limits. The threads are in its store |
| `options` | What few applications set: `Options::default()`, or `Options { time_zone: Some("Europe/Berlin"), ..Options::default() }`. It has the six below. **The page says the same of the first five** to `conversation`, as `mediaOrigins`, `timeZone`, `labelOf` and `messages`, and by its Text. By default neither says anything of them, which is the same |
| `options.media_origins`, `options.time_zone` | Where pictures, sound and films may come from, and the time zone in which dates are shown. The default is your `origin` alone, and dates as they are written. A list names your own origin too: `Some(&["https://app.example", "https://pictures.example"])`. A page that says other ones refuses what the server drew, and draws it again itself. Your content security policy has to allow such an origin too |
| `options.label_of` | The label of one surface, by its id, for surfaces that stand beside each other: `Some(\|id\| (id == "plan").then(\|\| "Your plan".to_owned()))`. Where it gives `None`, `label` holds. A page that does not say the same writes the one label over yours when its script runs, and keeps the rest of the frame |
| `options.plain` | The components whose texts are written as they are, with their `#` and `*`: `&["Text"]` for a page whose Text is `plainText`. Without it the server writes a heading as an `h2`, and such a page draws the surface again |
| `options.messages` | For a page in another language: the text of the JSON file that the page gives to `conversation` as `messages`, as `Some(include_str!("../admin/src/words.json"))`. The server writes two of its sentences into the first HTML, where a rule did not pass and the agent gave no sentence: `email` and `unchecked`. A page with other words for those draws such a surface again. A file that is no JSON object stops the start |
| `options.policy` | What else a page may send, such as the result of a tool that it runs: `DefaultTrustPolicy::new().allow_page_tool(..)`. The default is nothing |

The build names the script of the page after the page's own entry, `js: ['list', 'assistant']`, and needs
`codeSplitting: true`. A page then loads what few pages need when it needs it, such as what reads the pattern of a rule.
Without it all of that is in the script, which is too large, and `@getforma/build` stops with `BUILD-819`.
[The README of `@getforma/a2ui`](../../packages/a2ui/README.md#a-conversation-in-one-call) has the lines.

What the conversation holds, so that an application does not:

| | |
|---|---|
| A page that is loaded while a run is open, a question that waits, words that were said, a surface that a model wrote | The document says that the thread has more than it shows, and the page asks for it |
| A second tab | Each press acts on the state of the thread. A page that does not have the thread's last run is sent everything again, with its next request: the screen, and what a model wrote. What the person typed into a surface of a model stays, unless a model has drawn that surface anew |
| A model that is stopped while it writes a surface, as by a reload | What there is of the surface leaves the page with the next request, because nothing on it can be used, and the person is told that the answer was not finished, unless the same request has it written to its end. What that request asked for is done all the same |
| A surface that only the page has, because the end of its run was not saved | The first press on it is refused, and takes it off the page |
| A stored state of another release | It is never read as an empty one. The page leaves without its surfaces, the agent answers `STATE_UNREADABLE`, and nothing is saved over it. Read old shapes in the `Deserialize` of your state |
| A store that fails, a screen that fails, a surface that cannot be written | The page leaves without the surface and asks for it, and `failed` hears why. It hears once of a store that fails under a run too, wherever in the run that is |
| The first response | The surfaces are drawn where such work may run, a few at a time, so a large one does not hold up other requests. What they offer is saved with the thread before the response leaves |

An application that has outgrown a part of it takes that part in hand. `talk.run(request)` is what the agent's route
does, for a handler of your own that refuses a request first. `talk.endpoint()` is the endpoint, with the store. Below them
are the parts of this file and of [`forma-ag-ui`](../forma-ag-ui/README.md#the-layer-below-a-conversation):
`RunRequest::owning`, the typed state, `PageSurfaces`. A job with one run and no thread, such as an import, needs no
conversation: [it has a store that keeps nothing](../forma-ag-ui/README.md#a-job-with-one-run-and-no-thread).

## Ask for more than a yes

A question can ask for a detail. Give it a `response_schema`, and `askPerson` of
[`@getforma/a2ui/conversation`](../../packages/a2ui/README.md#when-the-agent-asks) makes a field of each property:

```rust
use std::collections::BTreeMap;

use forma_ag_ui::types::{Interrupt, ResumeEntryStatus};
```

```rust
let schema = json!({
    "type": "object",
    "properties": { "note": { "type": "string", "title": "Note" }, "keep": { "type": "integer", "title": "Things to keep" } },
    "required": ["keep"],
});
turn.ask([Interrupt {
    id: format!("{}/tidy", turn.input.run_id()),
    reason: "input".to_owned(),
    message: Some("How much of the list stays?".to_owned()),
    response_schema: schema.as_object().cloned().map(BTreeMap::from_iter),
    ..Interrupt::default()
}]);
```

The next run has the answer:

```rust
let answer = turn.input.answers().first().map(|answer| &answer.entry);
let answer = answer.filter(|entry| entry.status == ResumeEntryStatus::Resolved);
if let Some(entered) = answer.and_then(|entry| entry.payload.as_ref()) {
    // What a page sent, and held to no schema here: read it as anything else that a page sends.
    let keep = entered["keep"].as_u64().unwrap_or(u64::MAX);
    turn.state.items.truncate(usize::try_from(keep).unwrap_or(usize::MAX));
}
```

The person reads the message as you wrote it, without Markdown. The fields stand in the order of `properties`, which `serde_json`
sorts by the alphabet. To keep the order in which you wrote them, turn on its feature `preserve_order` in your `Cargo.toml`.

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
person is doing in a row when the list changes its order. Without it rows are matched by their place. With the builders below
it is `List::new().children(path("/orders").each("order").key("id"))`, which writes the same as this:

```rust
surface.component("orders", "List", json!({
    "children": { "path": "/orders", "componentId": "order" },
    "@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } }
}))?;
```

### With builders from the catalog

**The standard's Basic Catalog needs no build script.** With the feature `basic` the crate brings it: `forma_a2ui::basic::CATALOG` is its document as JSON, `basic::INSTRUCTIONS` what a model is told of it, and beside them is a builder for each of its components and functions.

```rust
use forma_a2ui::basic::{Button, Column, Text, CATALOG};

let document = serde_json::from_str(CATALOG).expect("the document is JSON");
let catalogs = [Arc::new(Catalog::from_json(&document)?)];
```

**Forma Data comes in the same way**, with the feature `data`: a table and a figure of numbers that your application holds, which the Basic Catalog lacks. `forma_a2ui::data` has its `CATALOG`, its `INSTRUCTIONS`, and the builders `Table` and `Figure`. `add` names the catalog of a component that is not of the surface's own, so nobody writes an id:

```rust
use forma_a2ui::typed::path;
use forma_a2ui::{basic, data, dataset};

surface
    .add("root", basic::Column::new().children(["parcels"]))?
    .add("parcels", data::Figure::new().label("Parcels").figure(path("/app/parcels")))?
    .data("/app/parcels", dataset::Figure::new(48210)?.previous(45310)?.period("week 49").placed())?;
```

**`data::Figure` is the component, and `dataset::Figure` the numbers that it shows.** So it is with `data::Table` and `dataset::Dataset`: [how a table is made from your records](#a-table-and-a-figure-from-your-records).

A catalog of your own has builders that your build script writes:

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

[`examples/builders/basic.rs`](examples/builders/basic.rs) is the file for the Basic Catalog, and [`data.rs`](examples/builders/data.rs) beside it the one for Forma Data.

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

A page of [a conversation](#a-conversation-in-one-trait) sends no state. It names its thread, which the server has made, and
the last run that it has. So its test has two calls more in place of `with_state`, which is for a handler whose page sends its
state:

```rust
// `Conversations::run` refuses a thread that the server has not named.
let id = talk.open(&ada, "shopping").await;
let page = TestPage::new(app(), "/agent").header("cookie", "visitor=ada");
let mut page = SurfacePage::new(page.on_thread(id.as_str()).naming_runs(), vec![basic()]);
```

A second page on the same thread is a second tab. `page.reload()` names the catalogs of the page, as every request of a
page does.

| | |
|---|---|
| `page.write(surface, path, value)` | The data at a path changes, as when the person types or chooses. The server hears of it with an action, and with each request if the surface sends its data. It does not look for a field that is bound there, so test in the page that yours writes where the action reads |
| `page.pressing(surface, component)` | The request of a press, with the context worked out from the data. `raising(surface, component, setting, row)` is for a component with several actions, and for one in a list, whose row is a path such as `/items/0` |
| `page.open()` | What the script of a page of a conversation does when it opens: it asks for its thread, and then for the screen as it is. While a question of the agent is open it paints nothing. A page of another release than the server is refused here |
| `page.surface(id)` | The components and the data, for your assertions |
| `page.refused()` | The code with which the last run told the person that something was not done, in a run that came to its end: `PRESS_REFUSED`, or the code of your `turn.refuse`. `None` when it refused nothing |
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
// For `surface.data("/app/depots", table.placed())`, with `data::Table::new().title("Depots").data(path("/app/depots"))`.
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
| A refusal | A `DatasetError`, which says what was wrong and in which record: `record 3: its "parcels" is a text, and the column takes a number`. It repeats nothing that a record says, so it can go into a log. `key()` has the key of the record |
| What it holds | A row for each record until it is placed, about 200 bytes for six short columns. With a million records, ask your database for the first 200 and the count |

The page writes each number and day in the person's language. The first HTML of a server has them as the data holds them, with the unit in the heading. With the feature `data` the crate has the document of the catalog and [the two builders](#with-builders-from-the-catalog). The compiled views are in your build's output when `catalogs` names the package.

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
| A text with Markdown | A model writes `## Your order has shipped` in a Text, because the Basic Catalog has no setting for a heading. The HTML has the `h2`, as the page draws it, and so it has lists, emphasis and code. HTML in the text stays text, a link is its words, and in a Button a heading is its words. The reader is the page's own, held to it by one list of cases. A page whose Text is `plainText` shows the signs: say `Options::plain` to `Conversations`, or `views.plain("Text")` where you make the views yourself, or such a page draws the surface itself. A value of the data is read the same way, and may be from anybody: put a `\` before each ASCII sign of a record's text that has to stand as it is |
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
| The script of the page | An entry of its own with `ssr: false`, named after the page's in the build: `js: ['orders', 'assistant']`. The page needs no island. Without a script the surface is shown and never becomes live, and the build warns of it |
| The size of the page | With `codeSplitting: true` in its build a page with its script fits: about 66,300 bytes gzip of agent UI code with `conversation` and `askPerson`, where a page may have 68,500. Without it all of that is in one script, and the build stops with `BUILD-819`. The forms for what an agent asks are not in that: `askPerson` [loads them with the first question](../../packages/a2ui/README.md#when-the-agent-asks) |
| An island beside the surface | Allowed. The page's own entry is then sent too, and with `codeSplitting: true` the two share one copy of `@getforma/core`: about 28,600 bytes gzip, of the 31,000 that a page with an agent may have. Without it each has a copy of its own, about 52,300 together, and the build stops |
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
    log::info!("{attempt}");                 // refused ["VALIDATION_FAILED"] in Button.action, 8434 tokens in, 4480 out
}
for message in drawn? { /* send it */ }
```

`my_model` implements `Provider`: it sends `request.system`, `request.tool` and `request.messages`, and gives back the tool calls as text, whether the answer was cut off, and the tokens.

The model writes the screen and nothing around it. For a surface that is not there yet the tool takes `{"components": [...], "dataModel": {...}}`, and for one that is up `{"components": [...], "updateDataModel": [{"path": "/cart/total", "value": 12}]}`, each part optional. `request.tool` is the form that applies. The kit writes the messages of the standard from it: the version, the surface, the catalog and the order. So a model has no place to name another surface or another catalog.

| | |
|---|---|
| What the model is told | The rules that hold for every catalog, the catalog's `instructions.md`, and what the application adds in its code. All three are `&'static str`: text that arrives while the server runs does not fit into the system role |
| What is checked | The whole answer, against the surfaces of the page and as if it were already sent. The finished surface must have a root, and everything it names. An answer is one call: two calls are two halves, and are refused |
| A wrong answer | Goes back with the code, the place and what the instructions say of that setting, at most twice. An answer that was cut off gets a short message of its own. So does one that is no JSON: the message says what stands where the text broke and which brackets are open there, and the answer itself is not sent back, because a model that has it in front of it writes it again with its mistake |
| What was right in a wrong answer | Undone with it. An answer is drawn whole or not at all, so nothing has to be taken back from a page |
| What goes out | For a new surface one `createSurface`. For a change, what changes in the data and then the components, so that a component never binds to data that is not there yet |
| The application's data | `with_data` puts it under `/app` in the surface's data. The model gets names, types and lengths, and no value. It can bind to it, cannot write there, and a binding to a place that is not there is refused. Names are told, up to 100 in one object, so do not use a person's data as names. The text has at most 16 KB: data that needs more, also without its names, is told as `any` |
| What a person types over it | An input may be bound under `/app`. The page then has what was typed, and `page` on the server has your value. Each `with_data` sends the data again, also when it is the same, and so takes back what was typed. Leave `with_data` out to keep it. What comes back from under `/app` is the person's: check it like any input |
| Size | Each message fits into one event, with the application's data in it. Data that does not fit alone is a `DrawError::Application`, before any call |
| Refused from a model | Every member beside the components and the data: `sendDataModel`, `metadata`, a `surfaceId`, a `catalogId`, `deleteSurface`. Beside a component: `@metadata` and `@catalogId`. The application asks for `sendDataModel` itself, with `with_send_data_model` |
| An answer with `messages` | Refused, with what to write. The kit took `{"messages": [...]}` before, and a catalog's own examples may show whole messages. A recorded reply of that form in a test of yours fails with `DrawError::Refused`, and its first problem says: send only the components and the data |
| The record | `Attempt`: tokens counted as AG-UI counts them, codes, and in `place` the component and the setting of the first problem, as the catalog names them. A name that the model made up is not written: "a component that no catalog has", "a setting that Button does not take". No `Debug` or `Display` of the kit shows what was said: `DrawError` prints its kind and the codes. The sentences and the provider's error are in the variant. So a log line of the error itself says only "the model did not answer". For the reason, write your provider's error so that it holds no key, and log that one: `if let Err(DrawError::Provider(why)) = &drawn { tracing::warn!("{why}"); }` |

**What it does not see.** A valid screen can mislead: a wrong word, a figure the model wrote itself, or a button that says "Cancel" and raises `delete_all`. An event may have any name. So decide on the name and the context of an action when it arrives, never on what the button said, and place the figures yourself.

### A sentence and a table: two catalogs on one screen

A kit takes more catalogs than one. With "Forma Data" of [`@getforma/a2ui-data`](../../packages/a2ui-data/README.md) beside the Basic Catalog, a model answers "How did the depots do?" with a heading, a sentence and a table, on one screen. The numbers come from your query, and no model reads or writes one.

```rust
use forma_a2ui::agent::{Drawing, Message, ModelKit};
use forma_a2ui::dataset::{Column, Dataset, Order};
use forma_a2ui::{basic, data, ValidationConfig, Validator};

// Once: the catalog of the surface, and a second one beside it. The crate has both, with the features `basic` and `data`.
let read = |document| serde_json::from_str(document).expect("the document is JSON");
let kit = ModelKit::new(&read(basic::CATALOG), basic::INSTRUCTIONS)?.with_catalog(&read(data::CATALOG), data::INSTRUCTIONS)?;
// For each page: it has every catalog of the kit.
let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());

// For each request: what the query returned, as a table, with one sentence that says what it is.
let columns = [Column::text("depot", "Depot"), Column::number("parcels", "Parcels")];
let table = Dataset::from_records(columns, &records)?.sorted_by("parcels", Order::Descending)?;
let drawing = Drawing::new("main", vec![Message::User(question)])
    .with_dataset("depots", "Parcels delivered by each depot in week 50", &table);
let mut attempts = Vec::new();
let messages = kit.draw(&my_model, &mut page, &drawing, &mut attempts).await?;
```

The model is told one line about the table, and answers with components of both catalogs. It names no catalog:

```text
/app/depots: Dataset, "Parcels delivered by each depot in week 50". 3 rows. "Depot" (text), "Parcels" (number, descending)
```

```json
{"components": [
  {"id": "root", "component": "Column", "children": ["heading", "said", "depots"]},
  {"id": "heading", "component": "Text", "text": "## Week 50"},
  {"id": "said", "component": "Text", "text": "These are the depots, the busiest first."},
  {"id": "depots", "component": "Table", "title": "Parcels by depot", "data": {"@path": "/app/depots"}}]}
```

The kit writes `"@catalogId": "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json"` beside the table, and the table that you placed into the data of the `createSurface`, at `/app/depots`.

| | |
|---|---|
| The catalogs | The first is the surface's. `with_catalog` adds one, and the order of the calls changes nothing that a model is told. A kit of one catalog tells its model what it told before |
| Who writes the catalog | The kit, from the name: `@catalogId` beside a component of a further catalog, and `catalogId` beside a call of a function that only a further catalog has. A call without one is a call of the surface's catalog, wherever it stands, as a page reads it. A model that writes `@catalogId` is refused |
| Refused when the kit is made | The same catalog twice, a component's name that two catalogs have, and a function's name that two of them describe differently, also in a definition that the description refers to. The `CatalogError` names both catalogs and the name |
| A page without one of the catalogs | `DrawError::Application`, with the id that is missing, and no model is asked |
| `with_dataset`, `with_figure` | A table and a figure of `dataset`, at `/app/<name>`, beside what `with_data` places. What one drawing places is all that stands under `/app` afterwards. So a drawing that adds a table to a screen places again every table, figure and value that the screen still shows. A component that is bound to something left out shows nothing. The answer is valid all the same and the model is not told, but the line of the attempt names each one: `valid, without data: Table.data "/app/parcels"` (`Attempt::without_data`). A text of `formatString` that reads it, as `${/app/parcels/source}`, counts too. Only a path that begins with `/app` is looked at: one without the first slash, as `app/parcels`, is not named |
| What the model is told | The sentence, each heading with its kind, its unit and its order, and how many rows there are: `200 of 12,400 rows` for a table that is cut. Of a figure its unit, whether it has the number of the period before, and for which period. No cell, no number and no name of a row, at first, in a repair or later. A heading is told, so do not make columns out of a person's data |
| The sentence | Your text, for the model: what the table is, in a few words. It is told whole, as a JSON string in which nothing ends the line or turns its direction |
| A name | A letter or `_`, then letters, digits and `_`. Another one, a name twice, or a table beside data of `with_data` that is no object is a `DrawError::Application` |
| A change without the data | The table stays on the page, and the model is told the same line without its sentence. A kit with the catalog "Forma Data" knows a table and a figure under `/app` by their form, whoever wrote them, while `/app` has at most 100 members, for a member whose name is an identifier, and for 16 KB of such lines. The rest is told by its shape, as every other kit tells all of it |
| What it costs | 1,563 tokens more than the Basic Catalog alone for the same request, as the provider counts them. A type that an earlier catalog's text has in the same words is not written again |
| How well models do it | Three models, ten requests, 100 runs: every first answer valid, and 92 screens with everything that the request was owed, 89 by a stricter reading of one request. [`evals/agent-ui`](../../evals/agent-ui/README.md) has the requests, the answers and what went wrong |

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
| What goes out early | A model writes all components of a screen in one call. The standard gives the same surface to one `createSurface` with everything inside and to one that is followed by `updateComponents` and `updateDataModel`, so that is what the page gets: the surface with the first part that is complete, then each component and each member of its data. On a screen that is up, each component and each change to the data. What became complete in one piece of the answer is one message |
| Half a message | Never goes out, wherever a piece ends: inside a character, an escape, a number or a name. Each message has passed the checks of `draw` on `page` before it is given |
| The whole answer | Is judged when it is over, by the code of `draw`. The page has it already. If the parts did not add up to it, as for an answer that is written in an unusual order, the page gets the difference |
| A wrong answer | What the page shows stays while the model writes again. A repair is drawn whole, and the page gets the difference to it: the components that changed, or the surface anew when the repaired screen leaves out a component that is shown |
| No valid answer, or the provider fails | The page is taken back to where it was before the drawing, a new surface is deleted, and then the error is returned. So nobody is left with half a screen that looks finished |
| A person leaves, or stops the run | Drop the drawing. The request to the model ends with it, `page` holds exactly what was given, and `attempts` has the open call as `unfinished` with what was known of its cost. A list that is a variable of the run is dropped with the run: to have it in your log all the same, write it out when it is dropped, as `Log` does in [the guide on models](../../docs/agent-ui/models.md#the-smallest-that-works) |
| What is read | 1,048,576 bytes of an answer, as for a whole one. A longer one is let go of there, also when it never ends. Each byte is looked at once, so an answer that comes one byte at a time costs no more |
| A button on the screen | May not be used while the screen is drawn, nor after a drawing that was dropped: its label may be the new one while its action is still the old one. With the feature `agui` the lines below see to that |
| `with_send_data_model` | Counts when the drawing creates the surface. One that is there keeps what it was created with, also when it is painted anew |
| `next` that is dropped while it waits | Ends the request to the model, and the drawing. The call after it takes the page back to where it was, and the one after that returns `DrawError::Unfinished`, so a half screen never passes for a whole one. Do not race `next` against a timer: to do something else meanwhile, pin the future of one call and go on with the same one |

#### In a conversation

[A `Turn`](#a-conversation-in-one-trait) does all of it in one call. It shows your own screen first, if this turn has
not, sends each part while the model writes, and leaves the surface whole or as it was before a model that failed:

```rust
let asked = turn.asked(); // what was said in the thread, and a press as one sentence
turn.draw(&kit, &my_model, &Drawing::new("plan", asked)).await?;
```

| | |
|---|---|
| What each request cost | Is told to `attempted` of your `Conversation`, when the drawing is over and also when the person leaves in the middle: then the open request is `unfinished`, with what was known of its cost |
| The model or its provider fails, or no answer is valid | `Failed::Model`, with the words of your provider's error for your log and none for the page. A reply that goes on by its rules matches on it: `Err(Failed::Model(_)) => turn.say("I cannot draw that now.").await` |
| A press | `turn.asked()` tells the model what the model wrote and what the person typed. An entry of the context that reads your records under `/app` in any way is named and not told: `The person pressed "watered" with {"how":"today"}. It also brought "name", from the application's data, which you are not shown.` So is every binding on a page that does not have the thread's last run, because it may show an older screen. On a surface of your own screen only a text is told that a person typed into a field which the screen always wrote as `""`. What they picked from your options is named: look it up in the press. Push a `Message::User` of your own for what the model should know beyond that |
| A surface that you write with `turn.write` yourself | Is taken for a model's: place your records under `/app` there, or a press tells them |

The same by hand, for an agent that does something between the parts. `written` comes also after a model that failed: the
kit has taken the page back to what was there before, and without `written` nothing on that could be pressed again.

```rust
turn.show().await?; // the screen first, in this run
let mut shown = turn.shown(); // the model draws on what the page has
let mut parts = kit.stream(&my_model, &mut shown, &drawing, &mut attempts);
let drawn = loop {
    match parts.next().await {
        Ok(Some(messages)) => turn.write("plan", parts.page(), &messages).await?,
        Ok(None) => break Ok(()),
        Err(error) => break Err(Failed::other(error)),
    }
};
turn.written("plan", &shown).await?; // the plan, or what was there before a model that failed
drawn
```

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

`request.tool.parameters` is a JSON Schema of the arguments. It names the components, and leaves their settings to the instructions, which say the same: for the Basic Catalog it has 0.5 KB. Measured on the same requests, a model draws as well with it as with every setting written out, and reads about 5,600 tokens less in each request ([`evals/agent-ui`](../../evals/agent-ui/README.md)).

```rust
// Every component and setting in the schema: 11 KB for the Basic Catalog, whose document has 28.
let kit = ModelKit::new(&document, include_str!("../catalogs/reports/generated/instructions.md"))?.whole_schema();
```

`whole_schema` is for a provider that holds its model to the schema while it writes. The sentences are left out of it, because the instructions have them. Either schema guides the model and is not the judge. Do not turn on a provider's strict mode for the whole one unless you know what it takes. Such modes take a part of JSON Schema, which differs from one to the next, and these things are usually outside it:

| Rule | In the schema | Held by |
|---|---|---|
| Optional settings, objects with any names (`dataModel`, `context`, `args`) | Yes. Strict modes often want every property required and every object closed | The validator |
| `not`, `if`, `then`, `else`, and exactly one of several forms | Left out, or as "any of them". The format of a date in `DateTimeInput` is such a rule. Where one of them may describe further settings, the object is left open | The validator, with an example in the instructions |
| The arguments of a function | Only the names of the functions | The validator |
| Ids that exist and are used once, a root, no cycle, who may sit in whom | JSON Schema cannot say it | The validator |
| The surface, the data under `/app` | JSON Schema cannot say it | The kit |

`Recorded` answers from a list, so an application tests its own prompts without a key.
