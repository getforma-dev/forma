# The first response: the screen is in the HTML, and the page takes it over

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

A page with an agent can show the agent's screen before any script has run: the server draws it into the HTML that
it sends first. This page says what a person gets from that, the two lines that you write for it, and the few things
on which the server and the page have to say the same. Its example is the guest list of a dinner.

You have read [A conversation](conversation.md). The starter of the quickstart does all of this already, so you can
read this page with its `src/main.rs` and `admin/src/assistant.ts` open.

## What a person gets

| When | What a person has |
|---|---|
| The HTML has arrived, and no script yet | The screen as the thread has it: every text, every field with its value, every button. It can be read, and a field can be typed into |
| The script of the page runs | The same elements, now live. None is made again, so the focus, the place of the cursor and how far a box is scrolled stay as they are |
| They typed or chose something before that | It is entered again when the page has taken over, as if they did it then: a text, a check box, a choice, a slider, a date |
| They pressed a button before that | The press is lost, because nothing listened yet. They press again |

So nothing that a person typed is lost, and no element is made again. A line that the server left empty, such as a
date, gets its text when the script runs, and what stands under it moves down.

## The two lines

On the server, the handler of your page calls `serve`, and renders the page with the context that comes back:

```rust
/// The page of the dinner. `serve` puts the screen of this person's thread into its place.
async fn dinner(State(app): State<App>) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Dinner on Saturday");
    let ctx = app.talk.serve(&You, "dinner", ctx).await;
    app.page.render(&Home {}, &ctx).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}
```

`serve` loads the thread, or makes it, calls `screen` of your trait, and draws what that gives. On the page, the
script gives `conversation` the function that takes those elements over:

```ts
// assistant.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
export const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place="guests"]'),
  // A surface that stands in another place than that one, by its id.
  placeOf: id => (id === 'seats' ? main.querySelector('[data-forma-place="seats"]')! : undefined),
  hydrate: hydrateWhenReady,       // takes over what the server drew
  timeZone: 'Europe/Lisbon',       // as the server says it: see below
  tell: tellPerson(main.querySelector('#notice')!),
});
```

`hydrate` is the one option for it. A page that no server draws leaves it out, and does not carry the code of the
takeover.

The build needs what the starter's `admin/build.ts` has: `ssr: true`, `catalogs`, which brings the compiled
components to the server, out of `@getforma/a2ui/views.json`, and the script as an entry of its own with
`ssr: false`, named for the route after the page's.

## A place in the markup

The screen stands in an element of your page that is empty, outside every island, and named:

```tsx
// app.tsx
import { h, mount } from '@getforma/core';

function Home() {
  return (
    <main>
      <h1>Dinner on Saturday</h1>
      <div data-forma-place="guests"></div>
      <div data-forma-place="seats"></div>
      <p id="notice" role="status"></p>
    </main>
  );
}

mount(() => Home(), '#app');
```

`places` of your `Setup` lists the names, and the first is the conversation's own: every surface of `screen` stands
there unless it says otherwise. When your server starts, it renders the page once with every place filled. A place
that the markup does not have stops the server there, with
[`RENDER-106`](troubleshooting.md#when-the-server-starts-and-when-it-draws-a-page) and the name, and no request finds it
out. An island may stand beside a place. The page's own entry is then sent too, and with `codeSplitting: true` in the
build the two share one copy of `@getforma/core`. Without it each has its own, and the build stops.

Into its own place `serve` writes three things:

| | |
|---|---|
| Each surface | A frame with your label, and in it the elements of the components, as the page would draw them |
| Beside each, a block of JSON | The one message of A2UI that paints the surface. The script reads it. It is data, and nothing in it runs |
| After them, an empty `template` element | The id of the thread, and the label. That is why the script names neither. It also says when the thread has more than the document shows |

## One page, two places

A surface goes to another place with `at`. Here the free seats stand beside the list:

```rust
/// A second surface, for another place of the page: the seats that are free.
fn seats(dinner: &Dinner, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let free = SEATS.saturating_sub(dinner.guests.len());
    let mut surface = Surface::new("seats", catalogs)?;
    surface.add("root", Text::new().text(format!("{free} seats are free.")))?;
    Ok(surface)
}
```

```rust
let list = guests(showing.state, draft, showing.catalogs)?;
Ok(Screen::from(list).at("seats", seats(showing.state, showing.catalogs)?))
```

The `Setup` then has `places: &["guests", "seats"]`, and the script tells the page where that surface stands, with
`placeOf` above. Both are drawn into the first HTML, each in its place. A surface that a model draws needs `placeOf`
alone, with any element of your page, and no entry in `places`.

## What both sides have to say the same

The server draws for a page that it cannot see. Where the two would draw differently, the page does not take the
server's elements over: it draws the surface again itself, in the same moment. Nobody sees a wrong screen. But the
work of the server was for nothing, and in that surface the person loses the focus and what they typed before the
script ran.

By default neither side says anything, which is the same. These are the things that one side can say. In a build for
development the console says which of them differs, with what each side has.

| The server, in `Setup` | The page, to `conversation` | When only one says it, or they differ |
|---|---|---|
| `options.time_zone` | Nothing. The page takes the server's. `timeZone` names one for a page that no server drew | Only a page that names another one draws the surface again |
| `options.media_origins` | `mediaOrigins` | The page draws the surface again. The order of the list does not matter |
| `options.plain`, as `&["Text"]` | A `Text` that is `plainText` | The page draws the surface again |
| `options.messages` | `messages` | The same file of words on both sides, for [a page in another language](look.md#in-another-language). With other words the page draws again a surface that shows one of the two sentences which a server writes |
| `options.label_of` | `labelOf` | The page writes its own label over the server's. A person may hear one name and then the other |
| `catalogs` | `catalogs` | A surface of a catalog that the page was not built with is not taken over, and the agent refuses the page's requests. The person reads `This cannot be used right now.`, and your log hears [`REPLY_FAILED`](troubleshooting.md#a-run-that-ends-with-an-error). With no catalog in common, or with another version of one of yours, they read `This page is out of date.` |
| `label` | Nothing. The place brings it | |
| `locale` | Nothing. The page reads the language of the document, which `serve` sets | A handler that has set another language itself gets its page without the screen, and your log hears [`NOT_DRAWN`](troubleshooting.md#only-in-your-log) |

The dinner is at a time, so the server says a time zone. The page above says the same one, and could leave it out:

```rust
Options { time_zone: Some("Europe/Lisbon"), ..Options::default() }
```

Without one a moment is shown as it is written in the data. Neither side asks the computer of the person for its zone
or its language: a page is in one language, which is `locale` of your `Setup`, for everybody who reads it.

## What a server cannot draw

```rust
/// The screen of the guests: when the dinner is, who comes, and a field for one more.
fn guests(dinner: &Dinner, draft: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let rows: Vec<Value> = dinner.guests.iter().map(|name| json!({ "name": name })).collect();
    // The browser writes the day, in the language of the page and in the time zone that both sides name.
    let when = call::FormatDate::new().value(path("/at")).format("EEEE, d MMMM, HH:mm");
    let add = Event::new("add").context("name", path("/draft"));
    let mut surface = Surface::new("guests", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "when", "names", "draft", "add"]))?
        .add("count", Text::new().text(format!("{} of {SEATS} seats are taken", rows.len())))?
        .add("when", Text::new().text(when).variant(TextVariant::Caption))?
        .add("names", List::new().children(path("/guests").each("guest")))?
        .add("guest", Text::new().text(path("name")))?
        .add("draft", TextField::new().label("One more guest").value(path("/draft")))?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .data("/guests", json!(rows))?
        .data("/at", json!(dinner.at))?
        .data("/draft", json!(draft))?
        .send_data_model();
    Ok(surface)
}
```

In the first HTML the line of the evening is there and empty. The page fills it when its script runs.

| | In the first HTML | Why |
|---|---|---|
| A text, a list from the data, a field with its value, a button | Yes | |
| A heading, a list or emphasis that a `Text` has as Markdown | Yes, as elements | |
| `formatString`, and whether a rule holds: a `Button` is off and says why, and an empty field has the sentence of its rule | Yes | The server works them out as the page does |
| `formatDate`, `formatNumber`, `formatCurrency`, `pluralize` | Empty, until the script runs | They need the language data of the browser |
| A function of a catalog of your own | Empty, until the script runs | It is code of your page |
| The drawing of an `Icon`, the value of a `DateTimeInput`, the description of an `Image`, and the sentence of a rule under a field whose value came wrong | Not there, until the script runs | The page works them out |
| A component of your own without a compiled view | An empty box | The page draws it when it has taken over |
| A surface that an agent wrote piece by piece, with `turn.write` | Not in the document | It is the thread's and not the screen's. The page asks for it |
| What was said in words, and a question that is open | Not in the document | The same |

Where a day or an amount has to be in the first HTML, format it in Rust and send the text. A picture is described in
a text beside it, if a person without scripts has to know what it shows.

## Reload, Back, a second tab, and no scripts

To the server these are one thing: a request for the page, answered with a document for the thread as it is.

| | What a person sees |
|---|---|
| A reload | The screen as the thread has it now. What they had typed into a field and not sent is not in it: the server never had it. What they typed and sent comes a moment later, with the thread |
| Back, and Forward | The same. The browser keeps no copy of the page, so it asks again, and shows what is true now and not what stood there before |
| A second tab | The same screen. Both tabs are on one thread, and [a conversation](conversation.md#a-second-tab) says what a press in the older one does |
| The thread has more than a screen | Words that were said, something that was typed into a field and sent, an open question, a screen that a model wrote: the place says so, and the script asks for the thread before anything else goes out |
| Scripts are off | The screen, to read. A button does nothing, and a field keeps what is typed to itself |
| A search engine, or the preview of a link in a mail or a chat | What scripts off gives, for whoever your sign-in takes that reader to be. Behind a sign-in that is your sign-in page, and nothing of a screen |

The last row has a cost. `serve` makes a thread for whoever it is called for. Where a visitor gets one without
signing in, each such reader is a new visitor and a new thread. Sign people in before you call `serve`, or keep the
threads where they expire.

## Caching, and the policy of the page

`render` gives a `PageResponse`, and the HTML leaves your handler with the headers of every page of `forma-server`:

| Header | What it says |
|---|---|
| `Cache-Control: no-store` | The HTML holds one person's screen, and a nonce that is new with each response. No browser and no proxy may keep it |
| `Content-Security-Policy` | A strict policy for that nonce: a script runs only with it, nothing is loaded from another origin, and no string becomes markup (Trusted Types). The surfaces need no change to it |

Nothing that an agent wrote is markup in that HTML: each word is text, escaped, and the block is data. So the policy
has nothing to allow for a surface, with one exception. A picture, a film or a sound from another origin than your
own has to be named twice: for the surfaces, on both sides, and for the browser, in the policy.

```rust
/// The same for an application whose pictures come from a second origin.
fn with_pictures() -> Options<'static> {
    let origins = &["https://app.example", "https://pictures.example"];
    Options { media_origins: Some(origins), ..options() }
}

/// The context of its page: the policy of the response has to allow that origin too.
fn allowing_pictures() -> RenderCtx {
    RenderCtx::new().with_policy(PolicyExtensions::new().img_src("https://pictures.example"))
}
```

The options go into the `Setup`. The list stands in place of the default, so it names your own origin too, and the page
says the same list as `mediaOrigins`. The context goes into `serve`, in place of the `RenderCtx::new()` of `dinner`
above, and the policy of that response has the origin in its `img-src`. Without it the browser blocks the picture.
`PolicyExtensions` is of `forma_server`, and has `media_src` for a film or a sound.

Do not put a cache that stores HTML in front of the page: what it kept would be one person's screen.

## When the screen cannot be drawn

`serve` does not fail, and your page is sent either way.

| What went wrong | The page | Your log, through `failed` |
|---|---|---|
| `screen` gave an error, or a surface with a mistake in it | Comes with its place empty of surfaces, and its script asks for the screen. The person is told if that fails too | [`SCREEN_FAILED`](troubleshooting.md#only-in-your-log), or [`NOT_DRAWN`](troubleshooting.md#only-in-your-log) with what is wrong |
| The store of the threads does not answer | The same | [`STORE_FAILED`](troubleshooting.md#a-page-of-another-release-and-a-thread-that-cannot-be-read) |
| The state of the thread is of another release and cannot be read | The same. Nothing is saved over it | [`STATE_UNREADABLE`](troubleshooting.md#a-page-of-another-release-and-a-thread-that-cannot-be-read) |
| A surface is larger than a document may hold | The same | `NOT_DRAWN` |
| Too many pages are drawn at once, and this one had no turn within a second. Where another tab saved the thread in between, the page is drawn again and may wait a second for that too | The same | `NOT_DRAWN` with `no turn to draw` |

A drawing does not hold up other requests: it runs where such work may run, four at a time and one for each person.

## What does not work yet

- **A surface that a model wrote is not in the first HTML.** It comes with the first request of the page. A screen
  that has to be there is made by `screen`, from the state.
- **A date, an amount and a plural are not in the first HTML**, as said above.
- **A page that is reached without a full load**, by native navigation, gets its places empty and draws the screen
  from a request.
- **The response is sent whole.** A surface cannot follow the page in a second part.

## Where to go from here

- [A surface that a server drew](by-hand-page.md#a-surface-that-a-server-drew) has the same takeover by hand, for a
  page without `conversation`, and every reason for which a page refuses what a server drew.
- [The design of server rendering](../design/agent-ui/SSR.md) has what the first HTML holds, element by element, and
  what it costs.
- [Security](security.md) has what the policy refuses, and what your server still has to do.
- [`first_response.rs`](../../crates/forma-a2ui/tests/guides/first_response.rs) is the whole agent of this page,
  where tests run every line of Rust on it.
