# Testing without a model and without a key

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

Everything between a person and your agent can be tested with no model, no key, no server and no browser. This page
tests the tool shed of a street, where neighbours borrow a drill or a saw: first a screen by itself, then the page
against an agent that the test writes down. Then come the agent on the server against a page that is a struct, and a
model that answers from a file. The last section is on the inspector, for when one of them fails.

You have read [A conversation](conversation.md). The tests of the page run in Vitest, and those of the server are tests
of Cargo. In `admin`, `npm install --save-dev vitest@4 vite@7 happy-dom@21` installs what the first need, in the
versions that hold this page.

## The smallest that works

A test of the page needs a document and nothing else. This is all that Vitest has to be told, in
`admin/vitest.config.ts`:

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // A view is TSX, and `h` of @getforma/core makes its elements. The tests draw, so they need a document.
  esbuild: { jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' },
  test: { environment: 'happy-dom' },
});
```

The screen of the shed says what is out, and has a field and a button. One file of the tests has it as the agent
sends it, and the page as the server sends it before anything is drawn. `servedPlace` of `@getforma/a2ui/testing`
writes the place of such a page:

```ts
// tests/shelf.ts
import { servedPlace } from '@getforma/a2ui/testing';

const borrow = { event: { name: 'borrow', context: { tool: { '@path': '/tool' } } } };

/** The shelf as the agent of the shed sends it: what is out, a field for a tool, and a button. */
export const shelf = (out: string) => ({
  components: [
    { id: 'root', component: 'Column', children: ['out', 'tool', 'borrow'] },
    { id: 'out', component: 'Text', text: { '@path': '/out' } },
    { id: 'tool', component: 'TextField', label: 'Which tool?', value: { '@path': '/tool' } },
    { id: 'borrow', component: 'Button', child: 'borrow_label', action: borrow },
    { id: 'borrow_label', component: 'Text', text: 'Borrow it' },
  ],
  dataModel: { out, tool: '' },
});

/** The page as the server sends it before anything is drawn: the place with its thread and its label. */
export const PAGE = `<main>
  ${servedPlace('shelf', { label: 'Shed' })}
  <p id="notice" role="status"></p>
</main>`;
```

`drawSurface` of `@getforma/a2ui/testing` draws such a screen as a page does, and says what the agent would hear:

```ts
// tests/screen.test.ts
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface, type TestScreen } from '@getforma/a2ui/testing';
import { shelf } from './shelf.js';

let screen: TestScreen | undefined;
afterEach(() => screen?.dispose());

it('the line follows the data, and the agent hears which tool a person typed', async () => {
  screen = await drawSurface(basicCatalog, shelf('Nothing is out.'));
  expect(screen.element('out').textContent).toBe('Nothing is out.');
  await screen.write('/out', 'Out: Saw');
  expect(screen.element('out').textContent).toBe('Out: Saw');
  const field = screen.element('tool').querySelector('input')!;
  field.value = 'Drill';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  screen.element('borrow').click();
  expect(screen.actions()).toMatchObject([{ name: 'borrow', context: { tool: 'Drill' } }]);
});
```

`npx vitest run` in `admin` runs it.

## A component by itself

The same call tests a component of your own: give `drawSurface` the catalog of the component, and write the
component as an agent would. [`goal.test.ts`](../../e2e/agent-ui/guides/components/goal.test.ts) does that for the
`Goal` of [Components](components.md).

| Call | What it is for |
|---|---|
| `drawSurface(catalogs, surface)` | One whole surface. The first catalog is the one that a component means when it names none |
| `screen.element(id)` | What a person sees of one component. Of several with one id: `element('row', { index: 1 })` |
| `screen.write(path, value)`, `screen.send(...messages)` | The agent changes the data, or speaks again. Both wait until the page is ready. A message names its surface by `screen.processor.surfaceIds()[0]` |
| `screen.data(path)`, `screen.actions()` | What the page holds, and what it would tell the agent, the oldest first |
| `screen.reports()`, `screen.dispose()` | What the page reported. And what takes the surface away at the end of a test |
| `screen.tree()` | Every component with what became of it, also those that wait or failed |
| `openScreen(catalogs, options)` | A page without a surface, for messages that you `send` yourself, as they came or piece by piece. `drawSurface` takes the same `options` after the surface: those of `MessageProcessor` and `renderSurfaces`, such as `locale`, `now` and `mediaOrigins`, and `host`, the element to draw in |
| `servedPlace(name, options)` | For a test of your whole page: the place as a server writes it, with the thread and the label. The page asks its agent for the screen. With `{ screen: false }` the thread has nothing to ask for |

**What the page reports as an error fails the test**, with the code, the component and the place. That can be a
setting that the catalog does not have, a component that never came, or a view that threw. So a test that only draws a
screen says already that a page would take it. An error that comes after a press is thrown by the next call of the
screen, or by `dispose()`. For a test that expects an error, `screen.reports()` gives everything that was reported,
and then none of it is thrown. A value of the wrong type in the data is a warning, as on the page: end a test with
`expect(screen.reports()).toEqual([])` to be sure that there was none.

**Take every surface away after its test.** A surface has timers, and in Node they outlive the document of the test
file. One that goes off then fails the whole run, on a slow machine only, with `document is not defined`.

| The surface came from | Take it away with |
|---|---|
| `drawSurface`, `openScreen` or `drawRecording` | `screen.dispose()` |
| `conversation`, in a page that the test opens | `talk.dispose()` |
| `renderSurfaces` | `dispose()` of what it returned |

`@getforma/a2ui/testing` and `@getforma/ag-ui/testing` have nothing for a page, and the production build of a page
that imports one of them says so. `drawSurface` also runs in a browser: bundle a script that puts it on
`globalThis`, and call it from `page.evaluate` of Playwright.

## The page against an agent that the test writes down

`scriptAgent` of `@getforma/ag-ui/testing` is an agent that a test writes down: one answer for each request of the
page, over the real stream. For this the page needs one change. A script that talks as soon as it is loaded can be
loaded once in a file of tests. So put the call into a function, and let the entry of the page call it:

```ts
// src/talk.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, tellPerson } from '@getforma/a2ui/conversation';

/** The conversation of the page. A function, so that a test can open a page of its own. */
export function openTalk(main: Element) {
  return conversation({
    url: '/agent',
    catalogs: [basicCatalog],
    place: main.querySelector('[data-forma-place]'),
    hydrate: hydrateWhenReady,
    tell: tellPerson(main.querySelector('#notice')!),
  });
}
```

A test then opens a page of its own, gives it the agent in place of `fetch`, and does what a person does:

```ts
// tests/page.test.ts
import { afterEach, expect, it, vi } from 'vitest';
import { cut, hang, message, pause, refuse, scriptAgent, type Answer } from '@getforma/ag-ui/testing';
import { basicCatalog } from '@getforma/a2ui/basic';
import { paint } from '@getforma/a2ui/testing';
import { openTalk } from '../src/talk.js';
import { PAGE, shelf } from './shelf.js';

/** The event that carries the shelf, as the server paints it. */
const painted = (out: string) =>
  paint([{ version: '1.0', createSurface: { surfaceId: 'shelf', catalogId: basicCatalog.id, ...shelf(out) } }]);

let talk: ReturnType<typeof openTalk> | undefined;
afterEach(() => {
  talk?.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A page that opens asks for its thread, and then for the screen. The agent answers both, and then as the test says. */
async function open(...answers: Answer[]) {
  const agent = scriptAgent([], [painted('Nothing is out.')], ...answers);
  vi.stubGlobal('fetch', agent.fetch);
  document.body.innerHTML = PAGE;
  talk = openTalk(document.querySelector('main')!);
  await talk.opened;
  const part = (id: string) => document.querySelector<HTMLElement>(`[data-a2ui-id="${id}"]`)!;
  return { agent, talk, part, notice: document.querySelector('#notice')! };
}

it('a press sends what was typed, and the page draws what comes back', async () => {
  const { agent, part } = await open([...message('m1', 'Drill is yours until Friday.'), painted('Out: Drill')]);
  const field = part('tool').querySelector('input')!;
  field.value = 'Drill';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  part('borrow').click();
  await vi.waitFor(() => expect(part('out').textContent).toBe('Out: Drill'));
  const sent = agent.requests[2]?.forwardedProps;
  expect(sent).toMatchObject({ a2uiAction: { userAction: { name: 'borrow', context: { tool: 'Drill' } } } });
});

it('a person is told when the answer breaks off, and when the agent is busy', async () => {
  const { talk, notice } = await open([...message('m2', 'The saw is'), cut], refuse(409, 'THREAD_BUSY'));
  expect((await talk.say('Is the saw there?')).kind).toBe('cut');
  expect(notice.firstChild?.textContent).toBe('The connection was lost. Look at the page before you try again.');
  expect((await talk.say('Is the saw there?')).kind).toBe('busy');
  expect(notice.textContent).toBe('The assistant is still answering. Try again in a moment.');
});

it('the page waits for an agent that thinks, and not for one that is gone', async () => {
  const { agent, talk } = await open([pause(20_000), ...message('m3', 'It is there.')], [hang]);
  vi.useFakeTimers();
  const thought = talk.say('Is the ladder there?');
  await vi.advanceTimersByTimeAsync(20_100);
  expect((await thought).kind).toBe('done');
  const silence = talk.say('Hello?');
  await vi.advanceTimersByTimeAsync(30_100);
  expect((await silence).kind).toBe('cut');
  expect(agent.open).toBe(0);
});
```

| In an answer | What the page gets |
|---|---|
| `[]`, `...message('m1', 'The drill ', 'is yours.')` | A run with nothing in it: its start and its end are added. And a whole message of the agent, in two pieces |
| `painted(...)`, which is `paint(messages)` of `@getforma/a2ui/testing` | The event that carries a screen, as the server sends it |
| `refused('ALREADY_OUT')` of `@getforma/a2ui/testing` | The event that `turn.refuse("ALREADY_OUT")` of your agent sends, in a run that comes to its end. The outcome is `refused` with that code, and the person reads the sentence that you gave the code in `codes` |
| `pause(20_000)` | Nothing for twenty seconds. It waits with `setTimeout`, so the clock of the test moves it. One of more than 30 seconds ends in `cut`, as any silence does. A real server sends a sign of life, so put a small message between two pauses |
| `cut` | The end of the connection, in the middle of the run |
| `hang` | Nothing any more, on a connection that stays open. After 30 seconds of silence the page gives it up, and the outcome is `cut` |
| `refuse(409, 'THREAD_BUSY')` or `request => [...]`, in place of a list | A refusal, as the server writes it. Or an answer that is made of the request |

`agent.requests` has each request as the page sent it, and a request that has no answer fails the test and names
itself. The sentences that a person reads are those of
[the table of outcomes](conversation.md#what-became-of-it-the-outcomes).

`drawSurface` waits for the file that reads a pattern or writes a date. A whole page draws as a real one does, and
nothing in it waits. If its surface has a rule or a value with a pattern, load that file before the page:
`await basicCatalog.functions.regex?.load?.()`. For a date it is `formatDate` in the same way.

## A run that was recorded

*Export to a file* of [the inspector](#the-inspector) writes what a page sent and got. Such a file becomes a test in
two ways. `drawRecording` draws the page as it was at the end of the file. `recordedAnswers` gives the runs of the file
to a scripted agent, after the two requests of a page that opens. So your whole page gets them again:

```ts
// tests/recorded.test.ts
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { recordedAnswers, scriptAgent } from '@getforma/ag-ui/testing';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawRecording } from '@getforma/a2ui/testing';
import { openTalk } from '../src/talk.js';
import { PAGE } from './shelf.js';

const recording = (name: string) => readFileSync(`tests/fixtures/${name}.json`, 'utf8');
afterEach(() => vi.unstubAllGlobals());

it('the page of the recording is drawn without a mistake: a line, a list of two and a field', async () => {
  const screen = await drawRecording(recording('two-rows'), basicCatalog);
  expect(screen.reports()).toEqual([]);
  const parts = screen.tree().children?.map(({ type, children }) => [type, children?.length]);
  expect(parts).toEqual([['Text', undefined], ['List', 2], ['TextField', undefined]]);
  screen.dispose();
});

it('the page gets the run as it was: an answer that broke off is told as one', async () => {
  const agent = scriptAgent([], [], ...recordedAnswers(recording('lost-answer')));
  vi.stubGlobal('fetch', agent.fetch);
  document.body.innerHTML = PAGE;
  const talk = openTalk(document.querySelector('main')!);
  await talk.opened;
  expect((await talk.say('Is the saw there?')).kind).toBe('cut');
  talk.dispose();
});
```

The file has a stand-in of the same length for every text, name and id, so no word of a person is committed, and a
replay still draws the same components. Each run ends as it did: also one that was cut or refused.

## The agent against a page that is a struct

On the server, a page for a test is a struct, `SurfacePage`. It sends what the page's package sends, to your router
and without a socket, and holds what a page would show. One line under `[dev-dependencies]` of `Cargo.toml` brings it:
`forma-a2ui = { version = "=0.1.0", features = ["testing"] }`. The server carries the page that was built, so run
`npm run build` in `admin` first. In the module with the tests, two names are new:

```rust
use forma_a2ui::testing::SurfacePage;
use forma_ag_ui::testing::TestPage;
```

`src/main.rs` of the starter makes the page and its conversation in one function, `app`. `main` gives it the address
that it listens at, and a test gives it one of its own:

```rust
/// The conversations of the shed, as `main` makes them.
fn shed() -> Conversations<Shed> {
    app("https://shed.example").talk
}
```

In an application that was not made from the starter, move the lines of `main` that bind the page and that fill the
`Setup` into such a function. A page of a test opens as the script of a real one does:

```rust
/// A page for a test, on the thread `shelf` of one person. It does what the script of a page does when it opens.
async fn tab(talk: &Conversations<Shed>) -> SurfacePage {
    // No request makes a thread: the handler of the page does, and here the test.
    let id = talk.open(&You, "shelf").await;
    let router = Router::new().route("/agent", talk.agent());
    let page = TestPage::new(router, "/agent").on_thread(id.as_str()).naming_runs();
    let mut tab = SurfacePage::new(page, talk.catalogs().to_vec());
    // The thread, and then the screen as it is.
    tab.open().await.expect("the page opens");
    tab
}
```

Then a test says what a person does, and looks at the page:

```rust
#[tokio::test]
async fn what_a_person_types_and_presses_is_out_and_the_agent_says_so() {
    let talk = shed();
    let mut page = tab(&talk).await;
    page.write("shelf", "/tool", "Drill");
    page.run(page.pressing("shelf", "borrow")).await.unwrap();
    assert_eq!(page.surface("shelf").data()["out"], "Out: Drill");
    assert_eq!(page.last_words(), "Drill is yours until Friday.");
}
```

A second page on the same thread is a second tab. Like a tab in a browser it keeps what was typed into a surface, as
long as the thread has that surface unchanged. `page.reload()` is the page loaded again, with nothing typed. What the
agent refused is on the page as the code that a person is told a sentence for:

```rust
#[tokio::test]
async fn a_second_tab_cannot_borrow_what_the_first_one_has() {
    let talk = shed();
    let mut first = tab(&talk).await;
    first.run(first.saying("Saw")).await.unwrap();

    // A second page on the same thread is a second tab.
    let mut second = tab(&talk).await;
    second.run(second.saying("Saw")).await.unwrap();
    assert_eq!(second.refused(), Some("ALREADY_OUT"));
    assert_eq!(second.surface("shelf").data()["out"], "Out: Saw");
}
```

| Call | What it is for |
|---|---|
| `page.write(surface, path, value)` | The person types or chooses: the data at a path changes |
| `page.pressing(surface, component)` | The request of a press, with its context worked out from the data |
| `page.raising("shelf", "tool", "borrow", "/tools/1")` | The same for one in a row of a list, or with several actions: the surface, the component, the setting of the action, and the path of the row. Outside of a list the path is `/` |
| `page.saying(words)`, `page.run(request)` | The request of a sentence. And what sends a request: it gives the events of the answer, or the refusal with its status and code. A person who leaves in the middle is a `page.run(..)` that is dropped: put it into `tokio::select!` beside what the agent has come to |
| `page.open()` | What the script of a page does when it opens: it asks for its thread, and then for the screen |
| `page.surface(id)`, `page.last_words()` | The components and the data of a surface, and what the agent said last |
| `page.answering(&ResumeEntryStatus::Resolved, Some(&json!({ "day": "2027-02-03" })))` | The request that answers every open question in the same way: a yes with what a form would send, a yes to the message alone with `None`, and a no with `&ResumeEntryStatus::Cancelled` and `None`. Another client may say its no as `Resolved` with `Some(&json!({ "approved": false }))`, so test that one too. `page.questions()` has what is open |
| `page.refused()` | The code with which the last run said that something was not done: [`PRESS_REFUSED`](troubleshooting.md#what-the-page-says-of-a-request), or a code of your agent. `None` when it refused nothing |
| `page.failed()` | The code with which the last run ended in an error, such as [`REPLY_FAILED`](troubleshooting.md#a-run-that-ends-with-an-error) when `reply` gave one. `None` when the run came to its end |

**A run that ended in an error does not fail the test by itself.** `page.run(..)` gives its events all the same: the
run began, and the page has what it sent until then. So where a test finds less on the page than it expected, look at
`page.failed()` first. The code says that the agent failed, and not why. The reason is what `failed` of your
conversation is told. Print it there, as [the first agent](conversation.md#on-the-server) does with
`eprintln!("{failure}")`, and the output of the failing test has the sentence.

**A breach of the protocol fails the test**, whatever the test is about. That is an event that the standard does not
allow at its place, a surface that is not whole when its run has ended, or a message that a page would refuse. A press
that no person could make fails it too, and so does one whose context needs a function that only a browser works out,
such as `formatDate`. How a component looks, and which field writes which place in the data, is for the tests of the
page above.

## A model that answers from a file

The model kit of the crate has a model for a test, `Recorded`: it gives each request the next answer of a list, and
keeps what it was asked. The answers here are two files with the arguments of the kit's tool, as a model writes them:

```rust
/// A model for a test. It gives each request the next of these answers, and no request leaves the machine.
fn recorded() -> Recorded {
    let answer = |arguments: &str| Reply {
        calls: vec![ToolCall { name: "draw_surface".to_owned(), arguments: arguments.to_owned() }],
        cut_off: false,
        usage: Usage::default(),
    };
    Recorded::new([answer(include_str!("testing/no-such-component.json")), answer(include_str!("testing/ladder.json"))])
}
```

The first file names a component that no catalog has, and the second is right. So the test holds that the kit sends
a wrong answer back, and what is sent with it:

```rust
#[tokio::test]
async fn a_wrong_answer_of_the_model_goes_back_once_and_the_second_one_is_drawn() {
    let document = serde_json::from_str(basic::CATALOG).unwrap();
    let kit = ModelKit::new(&document, basic::INSTRUCTIONS).unwrap();
    let model = recorded();
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let drawing = Drawing::new("answer", vec![Message::User("Is the ladder there?".to_owned())]);
    let mut attempts = Vec::new();
    kit.draw(&model, &mut page, &drawing, &mut attempts).await.unwrap();

    // The first answer names a component that no catalog has. The kit sent it back with what is wrong.
    assert_eq!(attempts.len(), 2);
    let asked = model.asked();
    assert!(matches!(asked[1].messages.last(), Some(Message::User(_))));
    // No word of the person is in the system text of either request.
    assert!(asked.iter().all(|request| !request.system.contains("ladder")));
    let where_it_is = page.surface("answer").and_then(|surface| surface.component("where")).unwrap();
    assert_eq!(where_it_is["text"], "It is on the shelf. Nobody has it.");
}
```

That says that your agent handles what a model can answer. It does not say how well a real model draws with your
catalog and your instructions. For that, measure, and keep the answers:

1. **Write the requests first**, as a person would type them, and for each a list of what it is owed. That is the words
   and figures that a person has to find on the screen, and the controls by their names. It is also what a press sends,
   and what must not be there. The lists are written before the first answer.
2. **Record the answers** of the models that you consider, several runs of each request, with the kit as your
   application has it.
3. **Replay them in a test.** Each answer goes through the checks of the kit and is drawn by the server, and the
   lists are read from that HTML. Count the first answers that were valid, those that were valid after the repairs,
   and the screens on which everything was found.
4. **Record again** when what a model is told has changed. A test can say so, from the recorded requests.

[The evaluation of this repository](../../evals/agent-ui/README.md) is built that way, with its requests, its lists
and every answer. Its replay needs no key, and runs with the tests of the crate.

## The inspector

When a test fails, or a page shows less than it should, the inspector says what travelled. It is one line after the
call of `conversation`, `inspect(talk)` of `@getforma/a2ui/inspector`, and it is only in a build for development:
`npm run dev` in the starter. It starts as a button in a corner of the page, which counts the errors. It only reads:
the page draws, sends and says the same with it and without it.

| Tab | What it shows |
|---|---|
| Runs | Each run with how it ended, its time and its bytes, and how many components it built anew, changed in place and left alone. Replay and export are here |
| Events | Each event with its time, its size and what is in it |
| Messages | Each message of a screen: what it built, changed and left alone, or why the page refused it |
| Surfaces | The components as a tree, with those that are missing and those that nothing names. For each, the paths that it reads and what is there |
| Data | The data of a surface, live. Choose a place to see which components read it |
| Problems | Every report, every run that failed, and every warning, with what it means |
| Replay | A run, step by step, forwards and back |

Read it in this order when something is wrong:

1. **Problems.** A message that the page refused is there with its place and the value that stands at it, such as
   `/components/0/colour`. That is the setting to look for in your agent.
2. **Surfaces**, when nothing was refused and a part is empty. A path that leads nowhere says which names the data
   has in its place: most often a slash too many or too few.
3. **Messages**, when the screen flickers or a field loses what was typed. A press should change a few components
   in place. One that builds all of them anew came as a whole screen.
4. **Runs**, when nothing came at all: how the run ended, and whether it was refused before it began.

Then export the run, and make it the test of the section above.

## What does not work yet

- **No recording is replayed against your server here.** `TestPage::replay` of `forma-ag-ui` takes a file of the
  inspector: [Test such a handler](by-hand-server.md#test-such-a-handler) has how.
- **What a screen reader says is not tested by any of this.** [Listen to your page](look.md#listen-to-your-page)
  has the check that a person does.

## Where to go from here

- [Test a page by hand](by-hand-page.md#test-a-page-by-hand) has the rest of the scripted agent: a question, answers
  that come later, and Playwright. Before you commit an exported file, read
  [what it holds](by-hand-page.md#see-what-travelled).
- [The index](README.md#the-guides) lists the other guides.
