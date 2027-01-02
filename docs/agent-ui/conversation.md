# A conversation between a page and an agent

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

A person presses a button or says a sentence, the agent answers with a screen and with words, and that goes on. This
page builds one such conversation from its smallest form to a whole one: a packing list for a trip. Then it says what
happens when the conversation is disturbed: by a second tab, a page that is old, a reload in the middle of an answer,
or a lost connection.

You write two things. On the server, one trait: `Conversation`, of the crate `forma-a2ui`. On the page, one call:
`conversation`, of the package `@getforma/a2ui`. Everything between them is theirs to hold.

| | On the server | On the page |
|---|---|---|
| You write | Who somebody is, what a thread remembers, the screen for it, and what the agent does with one request | Where the screen stands, and where a person is told what became of a request |
| It holds | The thread, the order of saving and sending, the end of each run, and whose thread a request may touch | The requests, one at a time, what the server drew, and what a person typed |

A **thread** is one conversation of one person, as the server keeps it. A **run** is one request with its answer.
A **surface** is one frame of the agent on the page, with the components in it. The **screen** is all the surfaces
that `screen` makes from the state, and most often that is one.

The starter of the quickstart is built the same way: its trait is in `src/main.rs`, its agent in `src/agent.rs`, and
its call in `admin/src/assistant.ts`. Read this page with those three files open.

## The smallest that works

### On the server

```rust
use forma_a2ui::basic::{Column, Text};
use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
use forma_a2ui::Surface;
use serde::{Deserialize, Serialize};

/// What a thread remembers.
#[derive(Default, Serialize, Deserialize)]
struct Packing {
    things: Vec<String>,
}

struct Packer;

impl Conversation for Packer {
    type Owner = You;
    type State = Packing;

    async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
        let things = &showing.state.things;
        let mut surface = Surface::new("packing", showing.catalogs)?;
        surface
            .add("root", Column::new().children(["count", "things"]))?
            .add("count", Text::new().text(format!("{} to pack", things.len())))?
            .add("things", Text::new().text(things.join(", ")))?;
        Ok(surface.into())
    }

    async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
        if let Some(words) = turn.said() {
            turn.state.things.push(words.to_owned());
        }
        turn.show().await
    }

    fn failed(&self, failure: &Failure<'_>) {
        eprintln!("{failure}");
    }
}
```

The trait has five members, and none has a default: leave one out and it does not compile.

| Member | What you say with it |
|---|---|
| `type Owner` | Who somebody is: the type that your sign-in extracts from a request. `You` is the starter's stand-in, for which everybody is one person |
| `type State` | What a thread remembers. It is saved as JSON. `()` when your database has it all |
| `screen` | The screen for a state. It is called for the first response of the page and for every answer |
| `reply` | What the agent does with one request. The run ends when it returns |
| `failed` | Your log. Whatever the conversation could not do, it says here once, with a code |

The conversation is made once, before the server listens, and gives two things: the route of the agent, and one
call for the handler of your page.

```rust
let talk = Conversations::new(Packer, setup)?;
let routes = Router::new().route("/", get(home)).route("/agent", talk.agent()).with_state(App { talk, page });
```

```rust
/// The page. `serve` puts the screen of this person's thread `packing` into its place.
async fn home(State(app): State<App>) -> Result<PageResponse, StatusCode> {
    let ctx = RenderCtx::new().with_title("Packing");
    let ctx = app.talk.serve(&You, "packing", ctx).await;
    app.page.render(&Home {}, &ctx).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}
```

`"packing"` names the thread. A person has one thread for each name, so an application with many lists names them
`"list-42"`. `App` is the state of your router, with `talk` and the page in it. `setup` is a `Setup`: the catalogs,
the files of the build, your public origin, the label of the frame, and the store for the threads. The starter's
`src/main.rs` has all of it, with a comment on each line.

### On the page

The markup has an empty element for the agent's screen, one where the person is told what became of a request, one
each for what was said and for the words that the assistant works, and a form to say something.

```tsx
// app.tsx
import { h, mount } from '@getforma/core';

function Home() {
  return (
    <main>
      <div data-forma-place="screen"></div>
      <ol id="said" aria-label="What was said"></ol>
      <div id="question" role="group" aria-label="The assistant asks"></div>
      <p id="notice" role="status"></p>
      <p id="working" role="status"></p>
      <form>
        <label for="words">Say it in words</label>
        <input id="words" autocomplete="off" />
        <button disabled>Send</button>
      </form>
    </main>
  );
}

mount(() => Home(), '#app');
```

`#question` is for [a section further down](#a-question-before-something-is-done). The script of the page:

```ts
// assistant.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, showTalk, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',                                      // the route of the agent
  catalogs: [basicCatalog],                           // the components that this page was built with
  place: main.querySelector('[data-forma-place]'),    // the element that the server filled
  hydrate: hydrateWhenReady,                          // takes over what the server drew
  tell: tellPerson(main.querySelector('#notice')!),   // one sentence for what became of each request
});

// What was said, that the assistant works, and the field to talk.
showTalk(talk, {
  said: main.querySelector('#said'),
  working: main.querySelector('#working'),
  form: main.querySelector('form'),
});
```

`url`, `catalogs`, `place` and `tell` are required. A page cannot leave out where the person is told, so no page is
silent by oversight. The page names no thread and no label: the server wrote both into the place.

Three lines of the build belong to this script, and the starter's `admin/build.ts` has them: the script as an entry
of its own with `ssr: false`, `catalogs: ['@getforma/a2ui/basic']`, which brings the compiled components to the
server, and `codeSplitting: true`. Without the last one the script is larger than a route may load, and the build
stops with [`BUILD-819`](troubleshooting.md#when-you-build).

That is a whole conversation. Say `Socks`, then `Map`, and the screen reads `2 to pack` and `Socks, Map`. Load the
page again and it still does, in the first HTML.

## What a person says

`turn.said()` is the sentence, if the request brings one. `turn.say` answers in words, here after the screen has
been shown:

```rust
turn.show().await?;
turn.say(format!("{thing} is on the list.")).await
```

On the page `showTalk` shows the words of both sides and sends those of the person. Each of its three elements may be
left out:

| | What it does |
|---|---|
| `said` | Gets one child for each message that has a text, in order: an `li` in a list, and a `p` elsewhere. Its class is who said it, `user` or `assistant`, for your stylesheet. The element holds these and nothing else, so send it empty, and without a role. What was said comes back with the thread when the page is loaded again. That is no news, so the element gets `role="log"` only after it: a screen reader says what is new from then on, and not the whole talk at each load |
| `working` | Has the sentence `The assistant is working on it.` from a press or a sentence until its request is done. When the agent calls [a tool of the page](questions.md#a-tool-of-the-page), the sentence goes while that runs and comes again with its results, so a screen reader says it once for each round. Not while the page opens: nobody has asked for anything then |
| `form` | Its first field for text, an `input` or a `textarea`, and its submit button. The words stay in the field until the agent has them. What a person typed on meanwhile stays too, and a field without words sends nothing |

What an agent says is written as text, and never read as HTML. A line that has not changed is not written again, so a
screen reader says each thing once. Send the button disabled, as above: then no
browser sends the form by itself before the script listens.

The sentence is the name `working` of [the words of the page's language](look.md#in-another-language), or the third
argument: `showTalk(talk, parts, { working: 'One moment.' })`. `showTalk` gives the way to stop: what was said stays,
the sentence goes, and the button is disabled again. A build for development warns of an element that is not there.

In a `textarea` Enter begins a new line. Where it is to send, and Shift with Enter begins the line, say so:

```ts
// enter.ts
const field = document.querySelector('textarea')!;
field.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  field.form?.querySelector('button')?.click();
});
```

### Lines of your own

For more than a class, such as a name before each line, write your own in place of `showTalk`. Everything it uses is
public: the words are in the store of the conversation, and `talk.say` sends. Keep six things. Write every word as
text. Leave out a message that has none, as one in which the agent only calls a tool. Write nothing that has not
changed, or a screen reader says it again. Draw once for all that comes in one piece, because the store calls for
every event and a drawing looks at every message. Make the list a live region only after the page has opened, or a
screen reader says the whole talk at each load. And empty the field only after `done`:

```ts
// lines.ts
import { selectMessages } from '@getforma/ag-ui';
import type { Conversation } from '@getforma/a2ui/conversation';

export function showLines(talk: Conversation, said: Element, form: HTMLFormElement): void {
  const draw = () => {
    const messages = selectMessages(talk.client.store).filter(({ content }) => typeof content === 'string' && content);
    messages.forEach(({ role, content }, at) => {
      const line = said.children[at] ?? said.appendChild(document.createElement('li'));
      const words = `${role === 'user' ? 'You' : 'Assistant'}: ${content as string}`;
      if (line.textContent !== words) line.textContent = words;
    });
    while (said.children.length > messages.length) said.lastElementChild?.remove();
  };
  let isDue = false;
  talk.client.store.subscribe(() => {
    if (isDue) return;
    isDue = true;
    queueMicrotask(() => { isDue = false; draw(); });
  });
  // A little later, because a browser may tell of a change a moment after it.
  void talk.opened.then(() => setTimeout(() => { said.role = 'log'; }, 150));
  const field = form.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')!;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const words = field.value.trim();
    if (words && (await talk.say(words)).kind === 'done' && field.value.trim() === words) field.value = '';
  });
  form.querySelector('button')!.disabled = false;
}
```

The page calls it with its elements: `showLines(talk, main.querySelector('#said')!, main.querySelector('form')!)`.

That the agent works is `talk.client.store.status() === 'running'`. While the page opens that is so too, for what it
asks by itself, until `talk.opened` has settled.

## What a person presses

A button names an event, and the event can bring values with it. Here the screen gets a field, two buttons, and a
button on each row of the list:

```rust
/// The screen of the list: what is on it, each with a button, then a field for one more thing, and two buttons.
fn list(packing: &Packing, draft: &str, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let row = |name: &String| json!({ "name": name, "take_off": format!("Take off {name}") });
    let rows: Vec<Value> = packing.things.iter().map(row).collect();
    // The press brings what stands in the field: its context is bound to the same place in the data.
    let add = Event::new("add").context("name", path("/draft"));
    // The button of a row brings the name in that row. A screen reader says the name too, where the same words on
    // every button would sound the same.
    let take_off = Event::new("take_off").context("name", path("name"));
    let named = Accessibility::new().label(path("take_off"));
    let mut surface = Surface::new("packing", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "things", "draft", "add", "empty"]))?
        .add("count", Text::new().text(format!("{} to pack", rows.len())))?
        .add("things", List::new().children(path("/things").each("thing")))?
        .add("thing", Row::new().children(["name", "take_off"]))?
        .add("name", Text::new().text(path("name")))?
        .add("take_off", Button::new().child("take_off_label").action(take_off).accessibility(named))?
        .add("take_off_label", Text::new().text("Take off"))?
        .add("draft", TextField::new().label("One more thing").value(path("/draft")))?
        .add("add", Button::new().child("add_label").action(add))?
        .add("add_label", Text::new().text("Add"))?
        .add("empty", Button::new().child("empty_label").action(Event::new("empty")))?
        .add("empty_label", Text::new().text("Empty the list"))?
        .data("/things", json!(rows))?
        .data("/draft", json!(draft))?
        .send_data_model(); // so that each request says what stands in the field
    Ok(surface)
}
```

Mind the slash of a path. `path("/draft")` begins at the top of the data. `path("name")`, without one, is read from
the row that the component stands in, and `each("thing")` draws the component `thing` once for each row.

A `Text` reads Markdown, also in what a person typed: `1. Socks` becomes a numbered list, and `# Hat` a heading. HTML
in it stays text. `plainText` turns the Markdown off for a page, and `plain` in the `Options` of the `Setup` does it
for the first HTML: [Components](components.md#a-part-of-the-basic-catalog-in-your-own-way) has both lines.

`screen` of the trait calls the function, with what the person has typed so far:

```rust
let draft = showing.entered.text("packing", "draft");
Ok(list(showing.state, draft, showing.catalogs)?.into())
```

The page needs no line for any of it: a press on a surface goes to the agent by itself. `turn.pressed("take_off")` is
the press, if the request brings one of that name, with its values. So `reply` begins with the button of a row:

```rust
if let Some(press) = turn.pressed("take_off") {
    // The name is what the page sent. One that is not on the list, or not any more, takes nothing off it.
    let name = press.text("name");
    if let Some(at) = turn.state.things.iter().position(|thing| *thing == name) {
        turn.state.things.remove(at);
    }
    return turn.show().await;
}
```

What a context holds is what the page sent, so treat it as you treat any form: bound it, and decide whether this
person may do what it asks. That goes for the name in a row too. The conversation knows that the thread offers such a
button, and not for which rows, and an older page can send the name of a row that is gone. So look it up in the state.

Then comes one more thing:

```rust
// One more thing: typed into the field and sent with the button, or said in words.
let said = turn.said().map(str::to_owned);
let typed = turn.pressed("add").map(|add| add.text("name").to_owned());
// A person typed it, so it is held to what a thing can be.
let thing: String = typed.or(said).unwrap_or_default().trim().chars().take(LONGEST).collect();
if thing.is_empty() {
    return Ok(()); // nothing was said or typed, or the press was refused
}
```

Keep the last three lines. Add can be pressed with nothing in the field, and `reply` is also called for a press that
the conversation has refused, because the thread does not offer that button any more. For such a press `turn.said()`
and `turn.pressed(..)` give nothing, and `turn.refused()` says why. So whatever `reply` does without asking one of
them is done for a refused press too. The three lines also end `reply` for every other button, so what answers one
stands above them.

When the agent will not do what was asked, it says so with a code, and changes nothing:

```rust
if turn.state.things.len() >= MOST {
    // Nothing is changed. The page has words for this code, and keeps what the person typed.
    turn.refuse("LIST_FULL");
    return Ok(());
}
```

Otherwise it adds the thing, empties the field, and shows the screen:

```rust
turn.state.things.push(thing.clone());
turn.entered.set("packing", "draft", json!(""));
turn.show().await?;
```

## What the server remembers

The state is the server's. It is loaded from the thread, `reply` changes it, and `turn.show()` saves it and then
sends its screen, in that order. So a person never sees what is not kept. A page that has the last screen gets what
changed, and any other page gets all of it, as one that was just loaded does, once.

`screen` gets a `Showing`, and `reply` gets a `Turn`:

| On a `Showing` | |
|---|---|
| `state` | What the thread remembers |
| `entered` | What the person typed into the surfaces: `showing.entered.text("packing", "draft")`. Only of a surface that is built with `send_data_model()` |
| `owner`, `thread` | Who it is for, and the name of the thread: for a list that is in your database |
| `catalogs` | The catalogs to draw with |

| On a `Turn` | |
|---|---|
| `turn.state` | The state. Change it, and show it |
| `turn.show().await?` | Saves the state with the thread, and then sends its screen |
| `turn.said()`, `turn.pressed("add")` | What the person said, or pressed |
| `turn.refused()` | Why a press was not taken, such as one on a button that is gone. `said` and `pressed` give nothing then. Do nothing of it: the person is told, and is sent the screen as it is |
| `turn.entered` | What the person typed. `set` changes what stands in a field with the next `show`. A field that you empty so is [not marked as wrong](screens.md#rules-that-a-field-is-held-to), and another value that fails its rule is |
| `turn.say(..).await?` | Words of the agent |
| `turn.refuse("LIST_FULL")` | Tells the person that it was not done, with a code that the page has words for |
| `turn.ask([..])` | Asks the person, and ends the run with the question |
| `turn.answers()` | The answers to what was asked, with each question as the server kept it. Also those that a page sends a second time |
| `turn.write(..)`, `turn.written(..)`, `turn.remove(..)` | A second surface, written while the run is open |
| `turn.asked()`, `turn.draw(..)` | What was said, for a model, and the screen that it draws: [A model draws the screen](models.md) |
| `turn.call(..)`, `turn.result(..)` | A tool that the page runs, and what it gave: [Questions](questions.md#a-tool-of-the-page) |
| `turn.owner`, `turn.thread()` | Who asks, and the name of the thread |

Three things follow from "the run ends when `reply` returns". A state that was changed and never shown is not saved
in silence: the run ends with an error, and your log hears
[`STATE_NOT_SHOWN`](troubleshooting.md#a-run-that-ends-with-an-error). A reply that changed nothing and showed nothing
is followed by the screen as it is. And a request that only asks for the screen, as a page does when it opens, is
answered with `screen`, and `reply` is not called.

## A question before something is done

What cannot be undone is asked first. `turn.ask` ends the run with the question, and the next request brings the
answer. Both stand above all the rest of `reply`:

```rust
// The answer to the question below. Only a yes empties the list, and only once: a page that did not hear of
// the run which took its answer sends it again, and `answered` says whether that run did its work.
if let Some(answer) = turn.answers().into_iter().next().cloned() {
    let is_new = turn.state.answered != answer.interrupt.id;
    if is_new && answer.is_yes() {
        turn.state.things.clear();
    }
    turn.state.answered = answer.interrupt.id;
    return turn.show().await;
}
if turn.pressed("empty").is_some() {
    // The run ends with the question, and the next request brings the answer.
    turn.ask([Interrupt {
        id: format!("{}/empty", turn.input.run_id()),
        reason: "approval".to_owned(),
        message: Some("Empty the list? It cannot be brought back.".to_owned()),
        ..Interrupt::default()
    }]);
    return Ok(());
}
```

`Interrupt` is in `forma_ag_ui::types`. **Ask `is_yes()`, and not the status of the answer.** `Resolved` says that the
question was answered. This page sends it for a yes alone, and another client may send its no so, with
`{ "approved": false }`. [The guide on questions](questions.md#the-smallest-that-works-a-yes-or-a-no) has what counts.

An answer can come twice. The run that took it may have failed, or its response was lost, and the person sends it again
after a look at the page. So `turn.answers()` has the answers that the thread waited for, and those of such an earlier
run. That run may have done its work, or a part, or nothing, and only your state knows which. And where the person has
closed the page, [nobody sends it again](questions.md#the-smallest-that-works-a-yes-or-a-no). So `Packing`, above the
agent, keeps the question that was answered last:

```rust
/// What a thread remembers.
#[derive(Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Packing {
    things: Vec<String>,
    /// The question that was answered last. Its answer can come a second time, and is then not acted on again.
    answered: String,
}
```

On the page, one line draws the question with two buttons and sends the answer:

```ts
// assistant.ts
import { askYesOrNo } from '@getforma/a2ui/conversation';

askYesOrNo(talk, main.querySelector('#question')!, { yes: 'Yes, empty it', no: 'No, keep it' });
```

The question is the agent's and the two buttons are the page's, so an agent cannot name what a person presses.
While a question is open the thread takes nothing else: a sentence or another press is not sent, and the person reads
that the assistant has a question. An agent that asks for more than a yes, such as a date or a choice, needs
`askPerson` in place of `askYesOrNo`. It takes the same two arguments and draws every question as a form, in a frame
with the label of the conversation. That is the label of your `Setup`, which the server wrote into the place, so
nobody says it a second time.

## A second surface, written piece by piece

The screen of `screen` is made from the state, all at once. An agent can also write a surface while the run is
open, one message of A2UI after another, and the page shows each piece as it comes. That is how a model draws. Here
rules do it, so that you see the messages:

```rust
/// One more message for the second surface: components that come, or that come anew.
fn later(components: Value) -> Value {
    json!({ "version": "1.0", "updateComponents": { "surfaceId": "forgotten", "components": components } })
}

/// A second surface, which is written while the run is open: one message of A2UI after another.
async fn forgotten(turn: &mut Turn<'_, Packer>) -> Result<(), Failed> {
    turn.show().await?; // the list first, in this run
    if turn.shown().surface("forgotten").is_some() {
        turn.remove("forgotten").await?; // asked a second time: it is written anew
    }
    let mut page = turn.shown();
    let missing: Vec<&str> =
        USUAL.into_iter().filter(|usual| !turn.state.things.iter().any(|thing| thing == usual)).collect();
    let children: Vec<&str> = ["title"].into_iter().chain(missing.iter().copied()).chain(["done"]).collect();
    let text = |id: &str, text: &str| json!({ "id": id, "component": "Text", "text": text });
    let mut parts = vec![json!({ "version": "1.0", "createSurface": {
        "surfaceId": "forgotten",
        "catalogId": basic::CATALOG_ID,
        "components": [
            { "id": "root", "component": "Column", "children": children },
            text("title", "Often packed, and not on your list"),
        ],
    } })];
    parts.extend(missing.iter().map(|usual| later(json!([text(usual, usual)]))));
    parts.push(later(json!([
        { "id": "done", "component": "Button", "child": "done_label", "action": { "event": { "name": "done" } } },
        text("done_label", "Done"),
    ])));
    for part in parts {
        page.check(&part)?; // nothing that is not valid is sent
        turn.write("forgotten", &page, &[part]).await?;
    }
    // Written to its end: only now can its button be used.
    turn.written("forgotten", &page).await
}
```

`USUAL` is `["Passport", "Charger", "Toothbrush"]`, and `basic` is `forma_a2ui::basic`. `reply` calls the
function for one sentence, and takes the surface away for its button. Both stand above the lines for one more thing:

```rust
if turn.said() == Some("what did I forget") {
    return forgotten(turn).await;
}
if turn.pressed("done").is_some() {
    return turn.remove("forgotten").await;
}
```

Such a surface is the thread's, and not the screen's: nothing can make it again from the state. So it is not in the
first HTML of a page that is loaded later. That page asks for its thread, and the surface comes back whole, after
the first one. A second surface that has to be in the first HTML is part of the screen: `Screen::from(a).and(b)`.

The whole agent is one file,
[`conversation.rs`](../../crates/forma-a2ui/tests/guides/conversation.rs), where tests run every line of Rust on
this page.

## What became of it: the outcomes

`talk.say(words)` gives an `Outcome`. `tell` gets the same one, and the one of every press. `tellPerson` writes
one sentence for each, and after some of them a button that loads the page again:

| `outcome.kind` | What became of it | What the person reads | Button |
|---|---|---|---|
| `sent` | A request goes out. Only `tell` hears this, and what it said of the last request is over | Nothing | No |
| `done` | The agent has it, and answered | Nothing | No |
| `done`, with the code [`NOT_FINISHED`](troubleshooting.md#what-the-page-says-of-a-request) | The same. And an earlier answer never came to its end: what it had said so far stands there, and a second surface that it began to write was taken away | An earlier answer was not finished. Ask again if you still need it. | No |
| `busy` | Not done: the page has opened, and another request of it, or of another tab, is under way | The assistant is still answering. Try again in a moment. | No |
| `busy`, with the code [`TOO_MANY_REQUESTS`](troubleshooting.md#not-now) | Not done: the person made more requests in a minute than the server takes. It says when it takes the next one | Not right now. Try again in 30 seconds. | No |
| `asked` | Not done: the agent waits for an answer to its question, which another tab may have brought up | The assistant has a question. Answer it first. | No |
| `refused` | The agent got it and did not do it. `outcome.code` says why | That was not done. | No |
| `refused`, with the code [`PRESS_REFUSED`](troubleshooting.md#what-the-page-says-of-a-request) | A press on a button that the thread does not offer any more. The page has been sent the screen as it is | The page was out of date. Look at it before you go on. | No |
| `cut` | The answer broke off, or the page ended the request after [five minutes](#a-lost-connection). The agent may have done it all the same. The same for the answer to a question whose request failed without a refusal of the server, as with a network that failed or a server that is down: nobody knows whether the agent has it | The connection was lost. Look at the page before you try again. | Yes |
| `failed` | The agent did not get it, or had begun: then the person reads another sentence, which stands below. `outcome.status` and `outcome.code` say why, where the server did | The assistant did not get that. Try again. | Yes |
| `failed`, without a status | No server answered, as while yours is down and no proxy answers for it. What the person typed is still there, and loading the page would lose it | The assistant did not get that. Try again. | No |
| `failed`, without a network | The request did not leave the page, and the browser says that it has no network | There is no network connection. What you typed is still here. | No |
| `failed`, with a status from 400 to 499 | The server refuses the request as it is, so the same one again changes nothing. Not 408, 409 and 429: those read as `failed` alone. And not 401, which reads as signed out | That cannot be done from this page right now. | Yes |
| `failed`, with the code [`BODY_TOO_LARGE`](troubleshooting.md#the-request-itself) | The request holds more than the server takes | That is more than fits here. Nothing was changed. | No |
| `failed`, with the code [`THREAD_NOT_YOURS`](troubleshooting.md#who-asks-and-from-where) | The server does not have this thread, as after a start that lost the threads in memory | This page is out of date. | Yes |
| `failed`, with the code [`NO_OWNER`](troubleshooting.md#who-asks-and-from-where) | The sign-in has ended. The same after every answer with the status 401, with or without a code, which is how most sign-ins answer, and after the code [`REDIRECTED`](troubleshooting.md#who-asks-and-from-where): the request was sent on to another address and got no run there. What came back has a status below 404, as the page of a sign-in has, and its 401 or 403, or nothing came back that a page may read, as from a sign-in on another origin: then there is no status | You are signed out. Sign in to go on. | No |
| `waiting` | The page opens and cannot have its thread or its screen yet, most often because a run of another page is open. [It asks again](#a-page-that-opens-while-the-agent-works). The same for a press or a sentence before the page has opened: not done, and not sent later. Such an outcome has no `result` | One moment. This page is not ready yet. | No |
| `behind` | The thread or the screen did not come when the page opened. A few codes have their own sentence here too: signed out, and those of a page, a thread or a request that the server will not take the next time either | This may not be everything. Load the page again to see all of it. | Yes |
| `missing` | Something of the page is not there, such as its place. Also later, when the file that reads the pattern of a rule does not come: a right value is then marked as wrong until the page is loaded again | This cannot be used right now. | Yes |

A code comes before a status, and a few more codes of the server have a sentence of their own. Only the status 401
comes before a code, unless you gave that code a sentence in `codes`. After [`BUDGET_SPENT`](troubleshooting.md#not-now)
the person reads `No more can be asked for now.`, without the button. After a `failed` whose answer says how long to
wait, in `Retry-After`, the person reads that time instead, also without the button. That sentence goes when its time
is over. After an answer to a question that is not open any more, because another tab answered it or its time is over,
the person reads `This question is not open any more.`, with the button: the page may still show what stood there
before.

An agent that began and then stopped with an error is `failed` too, and the person reads
`The assistant could not finish. Look at the page before you try again.`, with the button. They read the same after an
answer that the page could not read to its end, as when the page is older than your last deployment and the file that
runs its tools is gone: the agent may have done what it was asked. In a `tell` of your own you know both by
`outcome.result.failure.kind`, which is neither `http` nor `network`.

With [tools of the page](questions.md#a-tool-of-the-page) a sentence can take several requests. Once a tool has run,
nobody is told to try again, because the agent may have acted already:
[What a person is told after a tool](questions.md#what-a-person-is-told-after-a-tool) has which sentences change.

No sentence has the button while the browser says that it has no network, and the sentence of `failed` has none when no
server answered: the page would be gone, with what was typed. `cut` and the sentence after a tool keep it also then,
because there the page is what the person has to look at. The page never loads itself again.

Give each code of your own agent its sentence. Until you do, the person reads that it was not done, and not why. For
more than a sentence, write a `tell` of your own, and name it in place of `tellPerson(..)` in the call of
`conversation`:

```ts
// tell.ts
import { tellPerson, type Outcome } from '@getforma/a2ui/conversation';

const inWords = tellPerson(document.querySelector('#notice')!, {
  codes: { LIST_FULL: 'The list is full. Take something off it first.' },
});

export function tell(outcome: Outcome): void {
  if (outcome.kind === 'failed' && outcome.status === 401) location.assign('/sign-in');
  else inWords(outcome);
}
```

What a person entered is never lost to any of these: a field keeps its words, its tick, its choice or its number through
a refused press, a request that failed, and an answer that came meanwhile. Only the first answer
after a request that failed draws its surface anew, and what was entered while that answer was on its way goes with the
old one. And where the answer asks for something else in the same field, as for a number in place of a text, or for a
number out of a range that has not the person's, what the agent gave stands.

To come back, each field that the person used since the last request hears `input` and `change` once more after an
answer, as if they did it again. So whatever listens to these in the place runs again too: a listener that saves has to
be one that may save the same twice. After a request that the server refused with an HTTP status, as when the page waits
and asks again, a field hears nothing.

## When the conversation is disturbed

To the server a reload, Back and a second tab are the same thing: a new document for the thread as it is.

### A second tab

Both tabs are on one thread. Each press acts on the state as the thread has it, and not as the tab shows it. So a tab
that was left open cannot save its older list over a newer one: its press adds to the list of the thread, and the tab
is then sent all of it. No page is told of another, so until it asks, the older tab shows what it had.

### A page that opens while the agent works

A page that opens without all of its thread asks for the thread, and then for the screen as it is now. Another tab may
be at work at either moment, and the page then asks again by itself: after 200 milliseconds, then after twice as long
each time, and at most every five seconds, for as long as that run is open. Where the server names a longer time, in
`Retry-After`, the page waits that long, up to 30 seconds. Meanwhile the outcome is `waiting`, also of a press or a
sentence, which is not sent. What a person types, ticks, chooses or moves stays in its field, also when the screen that
comes at last has other values there, and a field that was marked as wrong is so afterwards.

When somebody wrote to the thread between the two requests, the page begins again with the thread. The fifth time it
gives up, and the outcome is `behind`, with the button. Every other refusal is `behind` at once.

### A page that is old

A page can show a button that the thread does not offer any more, because the other tab took that screen away. The
conversation refuses the press. `reply` is called with `turn.refused()` set, and an agent that acts only on what was
said or pressed does nothing of it. The page is then sent the screen as it is, and the person reads that the page was
out of date.

A server that was started again and kept its threads in memory has lost them. No request makes a thread, only a page
that is loaded does. So a press or a sentence on the old page is refused with an HTTP 403, `reply` is not called, and
no screen comes: the old one stays. The person reads `This page is out of date.`, with the button that loads it
again, and the new page begins with an empty thread. A store that outlives the server spares them that.

They read the same, with the same button, on a page of another release than the server: one that has no catalog of
components in common with it, or another version of a catalog of your own. `reply` is not called for such a page.
[An older page and a newer server](components.md#an-older-page-and-a-newer-server) has more.

### A reload in the middle of an answer

The connection of a request is its run, so the run ends with the page that asked. What `show` has saved is kept. A
second surface that was half written is not: nothing on half a screen can be used, so the next request takes it
away. What the agent had said so far in words stays, perhaps in the middle of a sentence. In both cases the person
reads once that an earlier answer was not finished: on the page that is loaded again, or with the next answer on
another tab that shows the half one, whichever comes first. Where that answer comes with a question, they read it once
the question is answered, and where the agent refuses the request, with the next one that is done. Their own sentence
is still there, and they ask again if they still need it.

Two things are not told. Whoever had asked for something when the answer broke off has read that already, and
whoever ended the answer themselves, with `talk.client.stop()`, knows it. And where the agent had said nothing yet,
the person's sentence stands there without an answer.

A question that was open is there again after the reload, with its buttons.

### A lost connection

The person reads that the connection was lost, and the outcome is `cut`. The agent may have done it all the same,
which is why the sentence says to look at the page first. The page does not have the end of that run, so with its
next request it is sent everything.

The server does not bound how long an agent may take. The page does: it ends a request after five minutes, whatever
came until then, and the outcome is `cut`. So put a shorter time limit of your own around a call that can hang. An
agent that needs longer says so on the page, with `limits: { responseTimeoutMs: 900_000 }` in the call of
`conversation`. A page that has left hears nothing. So the result of long work goes into your records, and `screen`
shows it: whoever loads the page again has it.

A press while there is no network at all does not leave the page. The outcome is `failed`, and the person reads
`There is no network connection. What you typed is still here.` The sentence goes when the browser says that the
network is back, and they press again. A page that was opened without a network lacks what was said before. It then
says again that this may not be everything, with the button that loads the page again, until an answer came.

## The rest of `conversation`

Most pages need none of this. Here a part of a page opens the conversation itself and closes it again, no server
wrote into its place, and each request carries a header:

```ts
// panel.ts
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';

/** Opens the conversation of a thread in `panel`. `close` takes all of it away. */
export function openPacking(panel: Element, threadId: string, token: string) {
  const talk = conversation({
    url: '/agent',
    catalogs: [basicCatalog],
    place: panel.querySelector('.screen'),
    threadId,
    label: 'Packing list',
    fetch: (url, init) => fetch(url, { ...init, headers: { ...init?.headers, 'X-CSRF-Token': token } }),
    tell: tellPerson(panel.querySelector('.notice')!),
  });
  const stopAsking = askPerson(talk, panel.querySelector('.question')!);
  return { talk, close() { stopAsking(); talk.dispose(); } };
}
```

| | |
|---|---|
| `threadId`, `label` | Only for a page into whose place no server wrote them. The id is the server's: `open(&owner, "name").await` of your `Conversations` names the thread and gives its id, and the agent's route takes no other |
| `fetch` | A `fetch` of your own, as for the header above. Every request of the conversation goes through it |
| `limits` | The caps of the page's client, each in place of its default, as `createAgUiClient` of `@getforma/ag-ui` takes them. `responseTimeoutMs` is how long one request may take: five minutes, and then [the outcome is `cut`](#a-lost-connection) |
| `talk.opened` | Settles when the page has what its document did not bring, or has said that it cannot get it. It gives the outcome and never rejects. Until then whatever is said or pressed gives `waiting`, and is not sent. On a page that arrives drawn `talk.surfaces` has none before it has settled, because the takeover may have to wait for the file that reads a pattern |
| `talk.dispose()` | Lets go of everything that `conversation` made: an open run, a wait, the surfaces, the listeners. Nothing is sent after it. What stands in elements of yours is not among these: `showTalk`, `askPerson` and `askYesOrNo` each return the function that lets go of theirs |
| `talk.send(asks, more)` | One request through the same door as `talk.say`, with the same outcomes. `talk.send({ paint: true })` asks for the screen as it is, without a run of the agent. `asks` is what [the bridge](by-hand-page.md#the-bridge-and-its-requests) takes, and `more` are members of the request itself |
| `talk.threadId`, `talk.label`, `talk.messages` | The id that every request names, empty when the page has none. The label of the surfaces, yours or the one that the server wrote into the place, with which `askPerson` names its forms and `askYesOrNo` an element that has no name. And the words that the conversation was given as `messages`, which `askPerson` draws its forms with |

## What the page never sends, and never gets

- **The state.** A request carries none, and one that carries one all the same is not read. No response has it
  either: a page gets the surfaces and the words, so what no surface shows stays on the server.
- **Whose thread it is.** The id of a thread is its name and a digest over the owner and the name. The route of the
  agent works the digest out again from the sign-in, and refuses a thread of another person.
- **The history.** What was said before is taken from the thread, and not from the request.
- **Why something failed.** The page gets a code. The words of an error, which may name a table or a host, go to
  `failed` and so to your log.

## Before it stands in the open internet

Sign people in, keep the threads in a store that outlives the server, and decide in `reply` who may do what.
[The checklist](security.md#the-checklist) has all of it, with the code above it, and
[the threat model](../design/agent-ui/SECURITY.md) has every rule with its test.

## Where to go from here

- [Screens](screens.md) is the next guide: every component of the standard, a list, and a form with its rules.
- [A model draws the screen](models.md), [Questions, and tools of the page](questions.md) and
  [Security](security.md) go on with what this page began, and [Testing](testing.md) holds it without a model.
  [The index](README.md#the-guides) lists every guide with its question.
- [The assistant example](../../examples/agent-ui/assistant/README.md) is a whole application with a question and a
  second surface, and a table of what a person sees after a reload in each moment.
- Every option of `conversation` has a row in
  [the README of the package](../../packages/a2ui/README.md#what-it-exports), with the guide that explains it. On the
  server the documentation of the crate has every member of `Setup`, of `Options` and of a `Turn`:
  `cargo doc --no-deps -p forma-a2ui --open` in an application from the starter, and
  `cargo doc -p forma-a2ui --features conversation --open` in your clone.
- [A page without `conversation`](by-hand-page.md) and [an agent without `Conversation`](by-hand-server.md) have the
  layers below, for an application that has outgrown a part of this.
