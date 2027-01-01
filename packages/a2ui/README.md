# @getforma/a2ui

For a page that draws a screen an agent composed, by the A2UI 1.0 standard, only from
the component catalogs it was built with. It draws all 18 components of the standard's Basic Catalog, and components of your own.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

## A conversation, in one call

Start here, if an agent talks with your page. Such a page needs more than a renderer: a client, the bridge between the
two, what the server drew, a second tab, a reload in the middle of an answer, a question that waits. `conversation`
holds all of it. The server's half is one trait,
[`Conversation` of `forma-a2ui`](../../crates/forma-a2ui/README.md#a-conversation-in-one-trait). The whole application
that these lines are from is [`e2e/agent-ui/served-page`](../../e2e/agent-ui/served-page). Its agent asks for a yes or a
no and nothing else, so it has `askYesOrNo` where these lines have `askPerson`. Two larger ones, an assistant that asks
before it acts and a board with tables and figures, are in [`examples/agent-ui`](../../examples/README.md).

```ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
export const talk = conversation({
  url: '/agent',                                            // the agent's route
  catalogs: [basicCatalog],                                 // what the page was built with
  place: main.querySelector('[data-forma-place="list"]'),   // the element that the server filled
  hydrate: hydrateWhenReady,                                // only for a page that arrives drawn
  tell: tellPerson(main.querySelector('#notice')!),         // hears what became of everything
});
askPerson(talk, main.querySelector('#question')!);          // whatever the agent asks, as a form

// What a person says in words. The words stay in the field until the agent has them.
const form = main.querySelector('form')!;
const field = form.querySelector('input')!;
form.addEventListener('submit', async event => {
  event.preventDefault();
  const words = field.value;
  if ((await talk.say(words)).kind === 'done' && field.value === words) field.value = '';
});
```

The markup of the page has three elements for it: `<div data-forma-place="list"></div>`, which is empty and outside every
island, `<p id="notice" role="status"></p>`, and `<div id="question" role="group" aria-label="The assistant asks"></div>`.
A press on a surface goes to the agent by itself.

**The state is the server's.** The page sends none and gets none: it has the surfaces, and what the agent says. So a tab
that is older than its thread cannot save what it shows over what another tab did: its press acts on the thread as it is,
and the page is sent everything again.

**The build of the page** names this script after the page's own entry, and needs `codeSplitting: true`:

```js
codeSplitting: true,
entryPoints: [
  { entry: 'src/list.tsx', outfile: 'list.js' },                      // the page, which the server draws
  { entry: 'src/assistant.ts', outfile: 'assistant.js', ssr: false }, // the lines above
],
routes: { '/list': { js: ['list', 'assistant'], css: ['app'] } },
```

With `codeSplitting` what few pages need is a file of its own, which a page asks for when it needs it: what reads the
pattern of a rule, what writes a date, the icons, the document of a catalog, the forms for what the agent asks,
which come with its first question, and what runs the tools of the page, which comes with the first call of one. The
route then has about 66,400 bytes of agent UI code, gzip, where a route may have 68,500 by default. Without
`codeSplitting` all of it is in the page's script, about 80,600 bytes, and the build stops (`BUILD-819`).

| Option | |
|---|---|
| `url`, `catalogs` | The agent's route on the page's own origin, and the catalogs that the page was built with, in any order: the server draws with its own first one |
| `place` | The element that the server filled. It names the thread and the label, so the page does not. Give what `querySelector` gave: without an element the person is told, and nothing throws |
| `tell` | Called with the `Outcome` of everything that was to go to the agent, also of what was not sent, and first after `conversation` has returned. `tellPerson(element)` writes a sentence for each, or write your own. It is required, so no page is silent by oversight. One that is missing all the same, or that throws, is reported to the developer and stops nothing |
| `hydrate` | `hydrateWhenReady` of `@getforma/a2ui/adopt`, for [a page that arrives drawn](#a-page-that-arrives-drawn). A page without server drawing leaves it out, and does not carry the takeover. If a surface has a pattern, the takeover waits for the file that reads it: until `talk.opened` has settled `talk.surfaces` has none, and what is said gives `busy` |
| `onOpenUrl` | Asked before a button of a surface opens an address, an e-mail or a call, with what will be opened: `url => new URL(url).host === location.host`. Only `true` opens it. An agent that somebody steers can put what is on the screen into an address, so set it where that matters |
| `mediaOrigins`, `timeZone` | Where pictures, sound and films may come from, in place of the page's own origin alone, and the time zone of dates: `['https://app.example', 'https://pictures.example']`, `'Europe/Berlin'`. **A server that draws the page says the same list**, as `Options::media_origins`: with another one the page refuses what the server drew, and draws it again. The time zone is the server's `Options::time_zone`, which a page that names none takes, so say it there alone. A build for development says on the console why a surface was drawn again: which setting differs, with what each side has |
| `threadId`, `label` | Only for a page into whose place no server wrote them. The id is the server's, and the server has to have named the thread: `talk.open(&owner, "name").await` gives it. The label is the one for all surfaces that `labelOf` gives none |
| `labelOf` | `surfaceId => name` for surfaces that stand beside each other: `id => (id === 'plan' ? 'Your plan' : undefined)`. Where it gives nothing, the one label holds. **A server that draws the page says the same**, as `Options::label_of`. The page writes its own label over another one, in the same frame, so a person hears one name and then the other. That is also what happens when only one of the two sides says it |
| `messages` | The words of the page's language, in place of the English ones that the package says itself: a file of JSON with the names of [`messages.json`](messages.json), all of them or some. The surfaces and the forms of `askPerson` are drawn with them. The server takes the same file as `Options::messages`. A build for development says which names are left in English, and which icons. Add `"lang"` only where the words are in another language than the page |
| `placeOf` | `surfaceId => element` for a surface that stands in another place: `id => (id === 'plan' ? side : undefined)` |
| `tools` | `pageTools(registry)`, for [tools that the page runs](../ag-ui/README.md#tools-the-page-runs). Their results go back by themselves. While a person is asked for consent nothing else goes out, and an agent that calls without end is stopped after eight rounds. What runs a tool is a file of its own, which the page asks for when the first call arrives: a page whose agent never calls one loads nothing of it |
| `fetch` | A `fetch` of your own, as for a header: `(url, init) => fetch(url, { ...init, headers: { ...init?.headers, 'X-CSRF-Token': token } })` |

`talk.say(words)`, `talk.answer(entries)` and `talk.send(asks, more)` are one door: one request at a time, and nothing
while the agent waits for an answer to its question. Each gives an `Outcome`, and `tell` gets the same one.

| `outcome.kind` | What became of it |
|---|---|
| `done` | The agent has it, and answered. With the code `NOT_FINISHED` a surface that an earlier answer began to write was taken away, because that answer never came to its end, and was not written anew. The code is there also when the agent called a tool of the page in between |
| `sent` | Only `tell` hears it, before each request of the page goes out: what was told of the last one is over. A `tell` of your own can pass over it, as over every kind that it does not know |
| `busy`, `asked` | The agent has nothing of it: another request is under way, or the agent waits for an answer to its question. Nothing was sent, or the server only asked the question once more, as in a tab that did not know of it. The words are the person's still, and are not in the conversation |
| `refused` | The agent got it and did not do it. `outcome.code` says why: `PRESS_REFUSED` for a button that the page should not have shown any more, or a code of your agent's own, such as `LIST_FULL` |
| `cut` | The answer broke off, or the page ended it with `talk.client.stop()`. The agent may have done it all the same |
| `failed` | The agent did not get it: `outcome.code` and `outcome.status` say why, where the server did, as `status === 401` when a sign-in has ended, or the code `REDIRECTED` when the request was sent to a page, as that of a sign-in. Or it began, and may have done a part or all of it: it stopped with an error, and then `outcome.result.status` is `failed`, with a code such as `REPLY_FAILED`, `STATE_NOT_SHOWN` or `THREAD_NOT_SAVED`, or the page could not read its answer to the end, and then that is `rejected`. In both `outcome.result.failure.kind` is neither `http` nor `network`. With tools of the page, read on below the table |
| `waiting`, `behind` | While the conversation opens: a run of another page is open and this one asks again; the thread did not come, so the page may not show everything. |
| `missing` | Something of the page is not there: a surface that the server drew is not live, or the page names no thread. Also later, when the file that reads the pattern of a rule does not come: a right value is then marked as wrong until the page is loaded again |

Once a tool of the page has been called, the outcome is that of the request which carried its results, and it has
`outcome.afterTool`. The agent got what the person asked for with the request before, and may have done a part of it.
So `tellPerson` tells nobody to try again there, or that nothing was done. In place of each such sentence the person
reads "The assistant could not finish. Look at the page before you try again.": after `busy`, `refused` and `failed`,
whatever the code and the status, and after `NOT_FINISHED`. So they do for an agent that is stopped after eight
rounds, which gives `failed` with the code `TOOL_ROUNDS`, and no `outcome.result`. What holds all the same is said as
always: `cut`, `asked`, the end of a sign-in, a page that is out of date, `BUDGET_SPENT` and `STATE_UNREADABLE`. A
`tell` of your own does the same where `outcome.afterTool` is there.

`TOO_LARGE` and `STATE_NOT_KEPT` come as `failed` when the agent's code passed the error of `turn.show()` on, which is the usual
`turn.show().await?`, and as `refused` when it went on after it. Nothing was changed either way.

`outcome.result` is what the client gave, when a request went out. `talk.opened` settles when the page has what its
document did not bring. What a person typed is never lost to any of it: a field keeps its words through a refused
press, a request that failed and an answer that emptied it meanwhile. In a surface that a model wrote every field does, until a
model draws that surface anew. In one that your own `screen` makes, build it with `send_data_model()`: then `screen` has what
was typed.

| | |
|---|---|
| `tellPerson(element, words?)` | One sentence in `element` for each outcome, and nothing after `done` but that an earlier answer was not finished. Each code of the two crates has a sentence, and only what may work the next time says "try again", with how long to wait where the server says it: `wait` of the words is a function of the seconds. Whoever is signed out reads that, whatever way your application signs people in: after every answer with the status 401, and after one that was redirected to a page of your own origin. A redirect to another origin is refused by the browser and reads as a request that failed, so have the agent's route answer 401. After an error in the middle of a run, and after an answer that the page could not read to its end, it says to look at the page first. After a `refused` with a code of your agent's own it says "That was not done.", without a button, until you give the code a sentence. The sentence and its button go when the next request goes out. The same sentence twice changes nothing, so a screen reader says it once. The sentence is scrolled into view, because the surface may be longer than the window. Replace any of them: `{ missing: 'The list cannot be used right now.', codes: { LIST_FULL: 'The list is full.' } }`. A page that says everything itself leaves it out, and does not carry it |
| `askPerson(talk, element, options?)` | Draws what the agent stopped to ask, whatever it asks: a yes, a detail, several questions at once, each [as a form](#when-the-agent-asks). The forms are a file of their own, which the page asks for when the first question is open, so a page that is never asked loads nothing of them. While that file is on its way for more than half a second, `element` says that the assistant has a question. When it does not come, it says that the question cannot be shown, with a button that loads the page again, and nothing is answered for the person. Without a network that button comes when the network is back. The question is scrolled into view, and a screen reader says that the assistant is waiting for an answer, also to a person who is in a field. It does not read the question itself, which stands in the form. The focus goes to it from a button of a surface and from nowhere, and never out of a field. Between two questions it stays where the last form stood, and when the agent is done and asks nothing more it goes back to where the person was. No form takes a press for half a second after it came, and one whose time is over can only be left without an answer. `options` are `catalog`, for forms with parts of your own, `label` and `messages` as for `renderSurfaces`, and `words`: `{ coming, missing, reload }`. A page without `conversation` has `renderInterrupts(questions, element, options)` of `@getforma/a2ui/approvals`, [below](#when-the-agent-asks) |
| `askYesOrNo(talk, element, words?)` | The same for an agent that asks one thing at a time and takes a yes or a no: the question with two buttons, there at once and without a file. It is scrolled into view and read out, and the focus goes to it and back as above. It takes no press for half a second after the question came, so a double click never answers the next one. When the time of a question is over it says so and leaves only the no. A question that asks for more than a yes needs `askPerson`. Both show the message as it was written, with every sign, so have your agent write a question without Markdown |
| Words beside the surface | `talk.client.store.subscribe(() => draw(selectMessages(talk.client.store)))`, with `selectMessages` of `@getforma/ag-ui`. They come back with the thread when the page is loaded again |
| What the document did not bring | The place says when the thread has more than the document shows: a run that is open, a question, words, a surface that a model wrote. The page then asks for its thread before anything else goes out |
| An application that has outgrown it | `talk.client`, `talk.processor`, `talk.bridge` and `talk.surfaces` are the parts that the conversation uses, and the rest of this file is about them. `talk.send({ paint: true })` asks for the screen as it is |
| While the agent works | The place has the attribute `data-forma-working` from a press, a sentence or an answer of this page until the agent is done with it, with the rounds of the page's tools, also when it failed. `basic.css` draws a line along the top of each frame in the place, after half a second, so that a fast answer shows nothing. Not while the page opens or waits for a run of another page: `waiting` says that in words. For somebody who hears the page there is nothing new: a press is confirmed by what comes back, and a page that wants a sentence writes one from `talk.client.store.status()`, as [the assistant of `examples/agent-ui`](../../examples/agent-ui/assistant/src/page.tsx) does |
| Without a network | When a request did not leave the page and the browser says that it has no network, `tellPerson` says that, and that what was typed is still here: `offline` of its words. After this and every other sentence that is written without a network, `tellPerson` and `askPerson` offer no button to load the page, which would show the browser's error page and lose what was typed. A browser can say that it has a network when it has none, and the person then reads the sentence of `failed` |
| `talk.dispose()` | Lets go of everything that `conversation` made: the open run, a wait, the surfaces. Nothing is sent after it. Call the function that `askPerson` or `askYesOrNo` gave as well, which takes the question away: it could not be answered any more |
| Bytes | 1,980 gzip for `conversation` on a page that has the same parts by hand, 1,100 for `tellPerson`, 570 for `askYesOrNo`, 1,120 for `askPerson`, and about 1,300 for `pageTools` with `createToolRegistry` and one tool. What reads and runs a call of a tool is about 3,600 more, in a file that comes with the first call. The forms themselves are about 5,000 more, in the file that comes with the first question. So a page with a tool and `askPerson` has about 67,700 bytes, where a route may have 68,500 by default. A page that does not import the entry pays nothing, and one that names no `askPerson` pays nothing for it |

The rest of this file is the parts, for a page that needs only some of them or wants one in its own hands.

| Entry | What it is | Today |
|---|---|---|
| `@getforma/a2ui` | The engine and the renderer | Works |
| `@getforma/a2ui/engine` | The engine alone, without a DOM | Works |
| `@getforma/a2ui/basic` | The standard's 18 basic components and its 14 functions | Works |
| `@getforma/a2ui/basic.css` | The stylesheet of those components | Works |
| `@getforma/a2ui/views.json` | The compiled views of those components, for a server. The Forma build copies them, and no page loads them | Works |
| `@getforma/a2ui/ag-ui` | A2UI carried by an AG-UI run | Works |
| `@getforma/a2ui/approvals` | `renderInterrupts`: the questions of an agent that stops to ask, as forms, for a page without `conversation` | Works |
| `@getforma/a2ui/adopt` | `hydrateWhenReady`, for a page whose surfaces a server drew into the first HTML | Works. [The server's half](../../crates/forma-a2ui/README.md#write-a-surface-into-the-first-response) is in `forma-a2ui` |
| `@getforma/a2ui/conversation` | [`conversation`](#a-conversation-in-one-call), with `tellPerson`, `askPerson`, `askYesOrNo` and `pageTools`. The only entry that loads `@getforma/ag-ui` | Works |
| `@getforma/a2ui/define` | The words a catalog of your own components is declared in. For a build, in Node | Works |
| `@getforma/a2ui/build` | `writeCatalog`: the document, types, page, server notes and model instructions of a declared catalog. For a build, in Node | Works |
| `@getforma/a2ui/inspector` | A panel for development, beside your page: events, messages, surfaces, problems, and a replay of each run. Not in a production build | Works |
| `@getforma/a2ui/testing` | [Tests for your components](#test-your-components), without an agent and with or without a browser | Works |

```ts
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const processor = new MessageProcessor({ catalogs: [basicCatalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Reports assistant' });
processor.onAction(action => { /* send it to the agent */ });
processor.onReport(report => { /* what went wrong, for you and for the agent */ });
processor.processMessages(messages);   // as they arrive
```

One message that draws something, to try the lines above with:

```ts
const messages = [{ version: '1.0', createSurface: { surfaceId: 'orders', catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Text', text: '4 orders' }] } }];
```

The 18 are Text, Image, Icon, Video, AudioPlayer, Row, Column, List, Card, Tabs, Modal, Divider, Button, TextField, CheckBox,
ChoicePicker, Slider and DateTimeInput.

An agent writes Markdown in a Text, because the catalog has no other way to say that a line is a heading: `## Orders`.
`basicCatalog` draws it: headings, lists, emphasis and code are elements, HTML in the text stays text, a link is its
words and a picture its description. In a Button the words of a heading or a list stand without the block, which HTML
does not take there. A text that is one paragraph of words alone has no element of its own: it is one text. To show
every text as it is written, with its `#` and `*`, name `plainText`:

```ts
import { createBasicCatalog, plainText } from '@getforma/a2ui/basic';

const basicCatalog = createBasicCatalog({ components: { Text: { impl: plainText } } });
```

A Text that is bound to the data is read the same way, and what stands there may be from anybody: the name of a file with
two `_` in it, or `# Paid` as the name of a customer. Put a `\` before each ASCII sign of a value that has to stand as it is,
or use `plainText` or a component of your own. The forms for an agent's questions read no Markdown.

`# Title` is an `h1`, also on a page that has one of its own. If that matters to you, say to your model that its
headings start at `##`.

Each surface stands in a frame with your label, which no message can change or cover.
What a component throws in a binding after its first run reaches only `onError` of
`@getforma/core`, and a production build prints nothing about it. Register that handler.

## Components of your own

Declare them in a `catalog.ts`, and write a view for each, a file of the same name beside it:

```ts
// catalog.ts
import { bound, defineCatalog, defineComponent, string } from '@getforma/a2ui/define';

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/reports/v1/catalog.json', title: 'Reports',
  description: 'What the reports page can draw.',
  components: {
    Total: defineComponent({
      description: 'One number with its name.',
      props: { label: [string, 'What the number counts.'], amount: [bound(string), 'The number as it is shown, with its unit.'] },
    }),
  },
});
```

```tsx
// Total.tsx
import { h } from '@getforma/core';
import type { TotalProps } from './generated/types';

export function Total(props: TotalProps) {
  return <p class="total">{() => props.label}: <strong>{() => props.amount}</strong></p>;
}
```

The Forma build writes the rest when you name the file in `build.ts`, as `catalogs: ['src/catalogs/reports/catalog.ts']`. Without that
build, run these lines with Node when the declaration changes:

```ts
// write.ts, beside catalog.ts
import { writeCatalog } from '@getforma/a2ui/build';
import declared from './catalog.ts';

writeCatalog(declared, import.meta.dirname);
```

A text that a component of yours shows in another way than it was written, as Markdown for example, has to stand as it is in the
forms for an agent's questions, because a person agrees to what they read there. `context.verbatim` is true in them, for an `impl`
that you write by hand. A view shows its text as it is already.

The page then imports `catalog` from `generated/page` and passes it to `MessageProcessor`, beside `basicCatalog` or in place of it.
[How a component and a catalog are declared](../../docs/design/agent-ui/DEFINITION.md) has two examples in full.

Pictures, sound and films load from the page's own origin only. To allow another one, name every origin you want,
your own too, and allow it in the page's policy as well:

```ts
renderSurfaces(processor, main, { mediaOrigins: [location.origin, 'https://media.example/shop/'] });
```

A page from `forma-server` allows pictures of its own origin, and no sound or film: a route names their sources with
`PolicyExtensions::media_src`.

A button of the agent may open a complete `http` or `https` address, an e-mail with `mailto:` or a phone number with `tel:`,
when a person presses it. An e-mail may name recipients, a subject and a text, and nothing else. The page reads the subject
and the text and encodes them anew, because [some mail programs](https://nvd.nist.gov/vuln/detail/CVE-2022-4055) would read
a comma or a quote as the start of another field, such as a file to add. In both, a percent sign is written `%25` and an `&`
is written `%26`. To see each address before it opens, or to refuse it, pass `onOpenUrl`. Only `true` opens it:

```ts
new MessageProcessor({ catalogs: [basicCatalog], onOpenUrl: url => !/^tel:/i.test(url) });
```

`conversation` takes the same option.

The hook gets the address that will be opened, letter for letter. The scheme is as the agent wrote it, so it may come in
capitals.

Every address opens in a new window, so your page is never left. For an e-mail or a call some browsers leave that window
behind as an empty tab.

## How it looks

Link `@getforma/a2ui/basic.css` once. Without it everything is there and usable, and nothing is arranged. With the Forma
build, import it in the page, or in anything that the page imports:

```ts
import '@getforma/a2ui/basic.css';
```

The build links it to the page, before your own stylesheet. With Tailwind, or with a reset of your own, one more import
goes before it, as said below. An application that wants one file for all of its styles, and so one request, names it in
`cssEntries` instead, before its own:

```ts
cssEntries: [{ input: ['node_modules/@getforma/a2ui/dist/basic.css', 'src/styles/app.css'], outfile: 'app.css' }],
```

A page from `forma-server` loads it with no change to its policy. It is one cascade layer, `a2ui`, so any rule of yours
that is in no layer wins, without `!important`. No rule in it matches anything outside of what the package draws: a
surface, and what `renderStatuses` and `renderInterrupts` put beside surfaces. One rule reads an attribute of the element
around a surface, `data-forma-working`.

What the renderer adds around the components has classes of its own. `basic.css` styles each of them, and a page with a
look of its own can:

| Class | What it is |
|---|---|
| `a2ui-surface`, `a2ui-surface-label`, `a2ui-surface-content` | The frame of a surface, your label in it, and the box that everything of the agent is in |
| `a2ui-surface-layer` | The box around an open dialog, over the rest of its surface |
| `a2ui-placeholder` | The room that is kept for a component that has not come, and for a surface that is being made. Its height is set in code |
| `a2ui-surface-notice` | The sentence in the frame, under what the agent drew, when a part of a surface is missing. It is there and empty before |
| `a2ui-status`, `a2ui-status-text` | What `renderStatuses` draws, and its sentence. It holds an `a2ui-placeholder` while a surface is being made, and is there and empty when it has nothing to say |
| `a2ui-questions`, `a2ui-questions-text` | What `renderInterrupts` draws, and its sentence. Each question in it is an `a2ui-surface`. It is there and empty when nothing is asked |
| `a2ui-media-notice` | The line of a player. The sentence in it is hidden while there is something to play |
| `a2ui-count` | How many options the filter of a ChoicePicker leaves. It is there and empty before a person filters |
| `[data-a2ui-id][inert][aria-hidden="true"]` | A component that the agent hid from a screen reader. It is drawn and cannot be used, and `basic.css` gives the controls in it the look of a button that does nothing |
| `a2ui-surface-news` | The line that is only heard. It hides itself. Leave it alone |
| `[data-forma-working] > .a2ui-surface > .a2ui-surface-label::after` | The sign that a request of the page is on its way: a line of two pixels along the top of each frame in the place of a [`conversation`](#a-conversation-in-one-call), in the colour of the text. It comes after half a second, moves nothing, and holds still for a person who asked for less motion. For another sign, give this one `display: none` and write a rule of your own for `[data-forma-working]` |

**If your page has a reset**, such as `* { padding: 0; border: 0 }`, more is needed. In no layer it wins over the whole
sheet, and fields, buttons and the frame lose their edges. Put it in a layer, and say the order of the layers before
anything else. The first line that names a layer gives it its place, so that line has a file of its own, in front:

```ts
cssEntries: [{ input: ['src/styles/layers.css', 'node_modules/@getforma/a2ui/dist/basic.css', 'src/styles/app.css'], outfile: 'app.css' }],
```

A page that imports `basic.css` imports `layers.css` in the line before it.

```css
/* src/styles/layers.css */
@layer reset, a2ui, app;
```

```css
/* src/styles/app.css */
@layer reset {
  * { margin: 0; padding: 0; border: 0 solid; }
}
@layer app {
  /* Your own rules, here or in no layer. */
}
```

The build joins the files as they are and follows no `@import`, so the reset itself has to be in one of them. A page
that links its stylesheets itself can link `layers.css` first, and there `@import url(reset.css) layer(reset);` works too.

**With Tailwind 4**, as in the `dashboard` template, the build reads one file. Keep `tailwind: true` and the one input,
and begin that file so:

```css
/* src/styles/dashboard.css */
@layer properties, theme, base, a2ui, components, utilities;
@import "tailwindcss";
@import "@getforma/a2ui/basic.css";
```

To import `basic.css` in the page instead, put that first line, and nothing else, in a file of its own, and import it in
the line before:

```ts
import './styles/layers.css'; // @layer properties, theme, base, a2ui, components, utilities;
import '@getforma/a2ui/basic.css';
```

Without it Tailwind's reset wins over the whole of `basic.css`: fields and buttons have no edge and no padding, and
headings have the size of the text. The build does not say so.

`properties` is a layer of Tailwind's own, its lowest. In older versions of Safari and Firefox it resets the variables
behind shadows and the like, and named later than here it would take them away from your utilities.

A surface takes its font, its size and its line height from your page. Its colours, space and lines come from the custom
properties of the standard's web renderers, which you set on `:root` or on anything around a surface:

| Property | What it is | Without it |
|---|---|---|
| `--a2ui-color-background`, `--a2ui-color-on-background` | The surface and its text. Set both | `--bg` and `--fg` of a Forma page, else the browser's `Canvas` and `CanvasText` |
| `--a2ui-color-primary`, `--a2ui-color-on-primary`, `--a2ui-color-primary-hover` | A primary button, a chosen option, the open tab | `--accent` of a Forma page, else a blue. The text on it is white or black, whichever can be read |
| `--a2ui-color-secondary`, `--a2ui-color-on-secondary`, `--a2ui-color-secondary-hover` | A default button | A tint of the text colour |
| `--a2ui-color-surface`, `--a2ui-color-on-surface` | A Card | A lighter tint |
| `--a2ui-color-input`, `--a2ui-color-on-input` | A field | The background and the text |
| `--a2ui-color-border`, `--a2ui-border-width`, `--a2ui-border-radius` | Every line, edge and corner. An avatar stays round | `--border` of a Forma page for lines that divide. The edge of a field contrasts 3 to 1 |
| `--a2ui-grid-base`, `--a2ui-spacing-xs` to `-l` | Space. The base is the middle step, and the others halve and double it | `0.5rem` |
| `--a2ui-font-size`, `--a2ui-font-scale`, `--a2ui-font-size-s` to `-2xl` | The size of text, and the step to a caption and to a heading | Your page's size, and 1.2 |
| `--a2ui-top` | The height of a header that stays at the top of your page, such as `64px`. The label of a surface stays in sight below it. Without it a sticky or fixed header covers the label | `0px` |
| `--a2ui-line-height-body`, `--a2ui-line-height-headings`, `--a2ui-font-family-title`, `--a2ui-font-family-monospace` | Lines and families | Your page's, 1.2 for a heading, and a monospace family for code |
| `--a2ui-color-muted`, `--a2ui-color-error`, `--a2ui-color-focus` | A caption and a hint, a failed rule, the focus ring. These three are Forma's | `--muted` of a Forma page; a red; the text colour |
| `--a2ui-text`, `--a2ui-text-quiet`, `--a2ui-accent`, `--a2ui-on-accent`, `--a2ui-line`, `--a2ui-surface`, `--a2ui-error` | Nothing of a surface. The stylesheet sets them on each surface, for a component of your own that stands on one: the text and quiet text, the accent and the words on it, a line, what is behind the component, and an error, as the surface worked them out for a light or a dark page, under a class, and on paper | |

In one element the surfaces come first, then what is being made, then what the agent asks. They stand apart by a margin above
each but the first. If the element has a `gap`, take the margin away: `.a2ui-surface, .a2ui-status, .a2ui-questions { margin: 0; }`.

On paper a surface is dark on white whatever your page is: it reads none of these names there. All of a row and of a
list prints, and a button does not. [How it looks](../../docs/agent-ui/look.md) has the rest.

`.a2ui-dark` or `.a2ui-light` on a surface or on anything around it fixes its scheme. Of two, one inside the other, the
nearer one wins. The five names of a Forma page are not read under a class, since your page wrote them for its own scheme.
Set the `--a2ui-color-*` properties to give such a surface colours of its own.

Without a class a surface has the `color-scheme` of your page: declare `color-scheme: light dark` there, as the Forma
templates do, and it follows the person. A page that is dark by its own colours and declares no scheme gets white
surfaces: declare `color-scheme: dark`, or set `--a2ui-color-background` and `--a2ui-color-on-background`.

Some pages use `--accent`, `--border` or `--muted` for something else: a length, or a pale background, as `--muted` and
`--accent` are in shadcn/ui. A caption or a borderless button would then be too faint to read. Set
`--a2ui-color-primary`, `--a2ui-color-border` and `--a2ui-color-muted`, which are read first.

In a Row nothing is narrower than its longest word. When one of its children has a `weight` and they do not all fit side
by side, the last ones go to the next line. A child with a weight counts there with its longest word, or with `8rem` for
a picture, a player, a slider, tabs or a field that is or stands in it. A text without a weight counts with `8rem`, or
its length if it is shorter. Anything else without a weight, such as a Column or a Card, counts with
its full width, each text in it on one line: give it a weight if it holds a long text. A Row without a weight, or of only
words, icons and dividers, scrolls sideways.

`npm run gallery -w packages/a2ui` in this repository shows every component in each state, light, dark and from right to
left.

## Parts of the Basic Catalog in your own way

Text draws its Markdown unless you name `plainText`, which shows a text as it is written. Icons come from a default set
unless you give a path for a name, on a grid of 24 by 24. Your function also gets the paths that an agent sends:

```ts
import { createBasicCatalog, plainText, type IconDerive } from '@getforma/a2ui/basic';

const paths: Record<string, string> = { home: 'M4 11l8-7 8 7v9H4z' };
const path: IconDerive['path'] = ({ name = '', svgPath }) => svgPath ?? paths[name] ?? '';   // '' is drawn from the default set
const catalog = createBasicCatalog({ components: { Text: { impl: plainText }, Icon: { later: { path } } } });
```

## While a surface arrives

A component that has not arrived takes no space, and appears in its place without touching what is there. What is still
missing when the run ends, or cannot be drawn at all, is said in one sentence below the surface. Why goes to `onReport`.

```ts
import { createSignal } from '@getforma/core';
import { renderStatuses, renderSurfaces } from '@getforma/a2ui';

const messages = { lang: 'de', close: 'Schließen', building: 'Wird vorbereitet.', incomplete: 'Ein Teil fehlt.', icons: { shoppingCart: 'Warenkorb' } };
renderSurfaces(processor, main, {
  messages,
  fallbacks: { error: ({ componentId }) => myNote(componentId) },   // in its place, instead of the sentence. Null shows nothing
});
// One sentence while surfaces are being made, or when one failed. What failed before the last question is left out.
const [earlier, setEarlier] = createSignal(bridge.statuses());
renderStatuses(() => bridge.statuses().filter(status => !earlier().includes(status)), main, { messages });
// And before each question, in `run` below: setEarlier(bridge.statuses());
```

| | |
|---|---|
| The end of a run | The bridge knows it. Without the bridge call `processor.complete()`, or `processor.settle()` when the run broke off, or nobody can say that something is missing |
| `fallbacks` | `pending` for what may still come, `error` for the rest. Each makes a new element or gives null. One that throws, or gives an element a second time, is reported, and the page stands |
| `messages` | Every word that the package says by itself: [`messages.json`](messages.json) lists each with its name, and a test holds the list. Give the same to `renderSurfaces`, `renderStatuses` and `renderInterrupts`, or once to `conversation`. Those you leave out stay English and are marked so. `lang` is only needed when yours are not in the language of the page |
| Room for what will come | An agent that knows can keep it: `"dev_getforma_placeholder": { "version": 1, "lines": { "chart": 12 } }` in the metadata extensions of the component that names `chart`. The box is empty and has the class `a2ui-placeholder` |
| One line for the last question | `statuses()` also holds what the agent gave up earlier in the conversation. An entry that did not change is the same object, so the filter above finds it. It also hides an activity that failed before and fails again without `building` or a new paint in between: its entry did not change. Without the filter the sentence stays beside what is right now |
| The place of the status | At the end of the element you give it. Surfaces that come later into the same element go before it, so it does not stand over them. The questions of the agent stand after it. If you add elements of your own to that element, give the status one of its own, under it |
| A film or a sound | Says that it is not available when the run is over without an address, or at once when the page refuses the address |

## For a person who does not see the page

Each component has a name, a role and its errors for a screen reader, and works with the keyboard alone. When an agent
paints the surface again, a person stays in the field that they were in. New content is announced once it is quiet:
"Reports assistant: new content", with your label.

- An agent can give any component a label, a description, a live region or `hidden` with `@accessibility`.
- In a component of your own, put `data-control` on the element that a person uses, if it is not the component's own element. The label goes there. Name the element with a `<label>`.
- In development `onReport` gets a warning for a control that has no name.
- Give two surfaces that stand beside each other different labels: `labelOf: id => (id === 'plan' ? 'Your plan' : undefined)`, beside `label` for the others. The label is how a person tells one region from the other.

An agent keeps what a person is doing in a row when the list changes its order, if it says which field is the key of a row. Without
that, rows are matched by their place, as the standard has it, and what was typed stays at the place:

```json
{ "id": "orders", "component": "List", "children": { "path": "/orders", "componentId": "order" },
  "@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } } }
```

[The check with a screen reader](../../docs/design/agent-ui/A11Y-CHECK.md) takes a person twenty minutes.

## Carry it on AG-UI

`createSurfaceBridge` joins the engine to a client of [`@getforma/ag-ui`](../ag-ui/README.md). It draws the surfaces that a
run brings, and it writes what the next request says for A2UI. The server's half is the feature `agui` of
[`forma-a2ui`](../../crates/forma-a2ui/README.md), and any agent behind upstream's A2UI middleware works too.

```ts
// page.ts
import { activities, createAgUiClient, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const threadId = crypto.randomUUID();
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
export const views = renderSurfaces(processor, document.querySelector('main')!, { label: 'Reports assistant' });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state()] });
const bridge = createSurfaceBridge(processor);

let isBusy = false;
async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  if (isBusy) return; // a press during a run is not sent, so show that the page is busy
  isBusy = true;
  try {
    const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...await bridge.input(asks), ...more };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    return result;
  } finally {
    isBusy = false;
  }
}

processor.onAction(action => void run({ action }));
await run(); // the first paint
```

| | |
|---|---|
| Changes only | While `trusted()`, the request says so, and a Forma server sends what changed. After a run that failed, was cut or was stopped the next one is a full paint, and so it is now and then after many changes. A surface of more than 50,000 JSON values is painted in full every time. A full paint costs what a person had typed, unless the surface returns its data |
| `settled` | Call it with the result of every run, before the next `input()`. Without it the bridge trusts nothing |
| Undo | `run({ paint: true, shows: now }, { state: earlier })`: draw the state I send, the page shows this other one |
| A press that waits | Nothing waits but reports of what went wrong. They go out with the next request and start none |
| What a person types meanwhile | What they typed after their last press on the surface is theirs. It is in the data when they leave the field, and goes with the next press, whatever the agent sent meanwhile. What went with the last press has been sent, so there the agent's value counts: an agent empties a field that way. Once they have left the field, its words are data like any other, and the answer to an earlier press may still take them. So may it after a press that you did not send because a run was open. To keep those too, enter them again after `settled`, as [the served page](../../e2e/agent-ui/served-page/src/assistant.ts) does |
| An old page | `failure.code` is `A2UI_CATALOG_MISMATCH` when the server has none of the page's catalogs, as after a release. A server that holds a conversation says the same to a page that has another version of one of its catalogs. Ask the person to load the page again |
| `statuses()` | The activities that have a status in place of a surface: `building`, `retrying` or `failed`. Tracked. `renderStatuses` shows them, or you do |
| One client | One bridge, with its processor, serves one client. What a person typed goes back to the agent that made the surface, and to no other |
| `inlineCatalogs` | Off. Turn it on only for an agent that you know takes catalogs from a page |

## When the agent asks

An agent that needs a yes, or a detail, ends its run with a question. A page with
[`conversation`](#a-conversation-in-one-call) draws every kind of question with one line,
`askPerson(talk, main.querySelector('#question')!)`. Each question is a form, in a frame with your label, and the answers
go out by `talk.answer`. The forms are about 5,000 bytes gzip, and most visits never see a question. So they are a file
of their own, which the page asks for when the first question is open, with `codeSplitting: true` in the build. Until it
is there the place says that the assistant has a question, and when it does not come, that the question cannot be shown
right now: the question stays open, and nothing is answered for the person. Give the place a role and a name,
`<div id="question" role="group" aria-label="The assistant asks"></div>`, and leave it on the page.

| | |
|---|---|
| The catalog | The forms are drawn with the first catalog of the conversation that has what a form is made of: Column, Row, Text, Button, TextField, ChoicePicker and DateTimeInput, each with what draws it. The Basic Catalog has them, and so has one of yours with parts replaced. Name another one with `{ catalog }`. Where no catalog can draw a form, the developer is told with the first question, and the person reads that the question cannot be shown |
| The words | `{ label: 'Reports assistant', messages }` are the label of the frames and the words of the forms, as for `renderSurfaces`. `{ words: { coming, missing, reload } }` are the two sentences of the wait and the button that loads the page again |
| The frames, and the sentence above them | The frame of a single question has the label, and that of one of several "Reports assistant: question 1 of 2". "Your answer was sent." stands there until the run that took the answer has ended, and then goes, unless the agent asks again or the run failed |
| A yes or a no | `askYesOrNo(talk, element)` is the better one for an agent that asks one thing at a time and takes a yes or a no: two buttons of the page, there at once, and no file. It shows a question that asks for more as a yes or a no too, so use it only where the agent asks nothing else |
| What the person reads | The words of the agent as they were written: a path with a `*` or a `_` in it stands there whole, and a link with its address |
| The order of the fields | That of `properties` in the schema. A server in Rust writes them in the order of the alphabet, unless its `Cargo.toml` has `serde_json = { version = "1", features = ["preserve_order"] }` |
| The look of the place | With `askPerson` the place is never `:empty`: a sentence for a screen reader stands in it before it has words. For a box that is there only with a question write `#question:has(button)`, and do not hide the place |
| A page without `conversation` | `renderInterrupts`, below, with the client in your own hands. The forms are then in what the page loads first |

On a page that holds its client itself, name `interrupts()` among the families of the client above, and add:

```ts
import { interrupts, resume, selectAnswerable } from '@getforma/ag-ui';
import { mirror } from '@getforma/ag-ui/forma';
import { renderInterrupts } from '@getforma/a2ui/approvals';

renderInterrupts(mirror(client.store, selectAnswerable), document.querySelector('main')!, {
  catalog: basicCatalog,
  label: 'Reports assistant',
  answer: entries => run({}, resume(client.store, entries)),
});
```

The question is the agent's. The buttons and all other words are the package's, or yours through `messages`, so an agent
cannot name the button that a person presses. No message of the agent reaches a form.

While a question is open the client sends nothing but the answers, and a request for the thread (`replay`). With
`conversation` a press or a sentence then gives `asked`, and `tellPerson` says so. On a page with the parts in hand a press
on a surface, Undo and Back come to nothing: `run` gives the status `rejected`. Say so to the person, and put these lines in
place of `processor.onAction` above:

```ts
import { selectInterrupts } from '@getforma/ag-ui';

processor.onAction(action => {
  if (selectInterrupts(client.store).length > 0) document.querySelector('.a2ui-questions')?.scrollIntoView();
  else void run({ action });
});
```

| The interrupt | The form | What goes out |
|---|---|---|
| No `responseSchema` | The message, "Approve" and "Decline" | `resolved` without a payload, or `cancelled` |
| A schema in the table below | The message, an input for each property, "Send" and "Decline" | `resolved` with an object that fits the schema, or `cancelled` |
| Any other schema | The message, a sentence that more was asked for than can be shown, "Approve" and "Decline" | `resolved` **without a payload**, or `cancelled` |
| No `message`, and no `title` or `description` in a schema of the table below, or only one that repeats the name of its property, such as `Approved` for `approved` | The `reason`, a sentence that the question could not be shown, and "Decline". A `reason` such as `tool_call` tells nobody what they agree to | `cancelled` |
| Its time is over | The message, and "Continue without an answer" | `cancelled`. Nothing else may go out before it. The time does not count for an answer that a run already had |

A server that asks with a schema takes `resolved` without a payload for what it is: a yes to the message alone. If that is
not enough, it does not do the thing, and says so. It checks each payload too, because a request need not come from a form.

| In the schema | Input |
|---|---|
| The whole: `type: "object"` with at most 50 `properties`. Also `required`, `title`, `description`, `$schema`, and `additionalProperties` if it is `true` or `false` | The form |
| `type: "string"`, with `minLength`, `maxLength` | A text field, with several lines if `maxLength` is over 200 or the default has lines |
| `type: "string"` with `format`: `email`, `date` or `date-time` | A text field that takes an address, a date, a date with a time. A time goes out with the zone of the person's clock |
| `type: "number"` or `"integer"`, with `minimum`, `maximum` | A number field |
| `type: "boolean"` | Yes or No, and neither until the person picks one |
| `enum` of texts, numbers, `true` and `false`, or `oneOf` with nothing but `const` and `title` in each. At most 50 | One of a list |
| `type: "array"` whose `items` are such a list, with or without `uniqueItems` | Several of a list. With nothing picked it goes out as `[]` if it is `required`, and not at all if it is not |
| `anyOf` of one of these and `{ "type": "null" }`, in either order | That input, which may be left empty. What is empty goes out as `null` if the property is `required`, and not at all if it is not |
| Each of them: `title`, `description`, `default` | The label, or else the name; a line below the input; what is there from the start. A default that does not fit is left out |

- **Everything else is outside**, a keyword that is not known too, and one thing outside makes the whole schema so. That
  holds for `pattern`, any other `anyOf`, `$ref`, an object in the object, a list of free text, a name or a text of more than 1,000
  characters, and two names or two options that look the same. Letters of two scripts that look alike, such as the Latin
  and the Cyrillic a, are not taken for the same.
- What a person leaves empty is not in the payload. Do not put the default in its place: they may have taken it out.
- Several questions are answered together, as the standard asks. Each has its own form, and an answer can be changed until
  the last one has its own. More than 32 at once can only be declined.
- After a run that failed the form stands again with what was entered. If another page was faster, the form goes and says so.
- If the server does not know the question any more, as after a restart, the form says that the answer did not count. It then has
  no button, and leaves with the next run.
- All forms together hold 10,000 inputs and options. A question that finds no room is one without fields.
- No form takes a press for half a second after one of them came or changed, so the second click of a double click never
  answers a question. The buttons look as always meanwhile.

## See what the agent sent

The inspector is a panel beside your page. It starts as a button in a corner that counts the errors, and opens at the
first one: which message was refused, at which place, with the value that is there and what it means.

On a page with [`conversation`](#a-conversation-in-one-call) it is one line after that call: `inspect(talk)`. It counts what
a server drew too, from then on. A page that holds the parts by hand names them:

```ts
import { inspect } from '@getforma/a2ui/inspector';

const options = { label: 'Reports assistant' };
export const views = renderSurfaces(processor, document.querySelector('main')!, options);
const takeAway = inspect({ processor, views, client, options });
```

Put the last two lines in place of the `renderSurfaces` line above, after `client`. Leave `client` out if you carry A2UI
another way. `options` is what the page gave `renderSurfaces`, so that a replay looks the same.

| Tab | What it shows |
|---|---|
| Runs | Each run with how it ended, its time, its bytes, and how many components it built anew, changed in place and left alone. Replay and export are here |
| Events | Each event with its time, its size and what is in it |
| Messages | Each A2UI message: what it built anew, changed in place and left alone, or why it was refused. Messages that came at once were drawn at once and are counted together. The replay counts them one by one |
| Surfaces | The components as a tree, with those that are missing or that nothing names. For each, the paths that it reads and what is there. A path that leads nowhere says which names the data has in its place |
| Data | The data of a surface, live. Choose a place to see which components read it |
| Problems | Every report, run that failed and warning of the reader, with what it means |
| Replay | A run, step by step, forwards and back, in a page of its own |

**It is only in a build for development.** The entry has two files, and your bundler picks one by the condition
`development`. Watch mode of the Forma build asks for it, and Vite and webpack do in their development modes. Any other
build gets a function that does nothing. The Forma build says so when a page names it. With esbuild alone, set
`conditions: ['development', 'module']`. A test in Node that uses `replay` needs it too: `node --conditions=development`. [`drawRecording`](#test-your-components) does not.

**It only reads.** The page draws, sends and says the same with it and without it. It keeps the last 10,000 events and
10,000 messages, as text, also while the panel is closed. To see them it puts a function of its own before `client.run`,
three methods of the processor and the `set` of each data model, and `takeAway()` takes them back.

**A file for a bug report or a test.** *Export to a file* puts a stand-in of the same length in the place of everything
that a person typed or the agent said: texts, data and its names, ids, paths, arguments of tools, state, metadata and
what was thrown. A replay of the file still draws the same components. The names of the standards and of your catalogs
stay, and so do yes and no, times between events, numbers of one digit, and in a path the index of an item in a list, of
the data or of a message. Any other number in a path is a name, such as a customer's, and gets a stand-in. So does an index
of two digits or more where the data has an object of the list's name, because the path does not say which it leads to. *Leave everything in* exports it as it was.
Do not commit such a file. Read the file before you hand it on: that a text was written twice can be seen in it.

```ts
import { readRecording, replay } from '@getforma/a2ui/inspector';

const player = replay(readRecording(text), document.querySelector('main')!, { catalogs: [basicCatalog] });
await player.go(player.length); // or any step before it
```

A recording has the messages, what a person changed in the data, and when each run ended. It does not have what only the
page knew, such as which tab was open or where the focus was. What a screen reader is told of new content follows a timer, in
a replay as on the page.

## Test your components

`@getforma/a2ui/testing` draws what an agent would send, and says what the agent would hear. It needs a DOM and nothing
else: no agent, no server and no browser. In Vitest that is the environment `happy-dom` or `jsdom`.

```ts
// total.test.ts, beside catalog.ts
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface, type TestScreen } from '@getforma/a2ui/testing';
import { catalog } from './generated/page.js';

let screen: TestScreen | undefined;
afterEach(() => screen?.dispose());

it('a total follows the data', async () => {
  screen = await drawSurface(catalog, {
    components: [{ id: 'root', component: 'Total', label: 'Today', amount: { '@path': '/amount' } }],
    dataModel: { amount: '4 orders' },
  });
  expect(screen.element('root').textContent).toBe('Today: 4 orders');
  await screen.write('/amount', '5 orders');
  expect(screen.element('root').textContent).toBe('Today: 5 orders');
});

it('the agent hears what was typed when the button is pressed', async () => {
  screen = await drawSurface([basicCatalog, catalog], {
    components: [
      { id: 'root', component: 'Column', children: ['note', 'send'] },
      { id: 'note', component: 'TextField', label: 'Note', value: { '@path': '/note' } },
      { id: 'send', component: 'Button', child: 'word', action: { event: { name: 'send_order', context: { note: { '@path': '/note' } } } } },
      { id: 'word', component: 'Text', text: 'Send' },
    ],
  });
  const field = screen.element('note').querySelector('input')!;
  field.value = 'Leave at the desk';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  screen.element('send').click();
  expect(screen.actions()).toMatchObject([{ name: 'send_order', context: { note: 'Leave at the desk' } }]);
});
```

| | |
|---|---|
| `drawSurface(catalogs, surface, options)` | One whole surface, from the members of a `createSurface`. The first catalog is the one that a component means when it names none |
| `openScreen(catalogs, options)` | A page without a surface, for messages that you `send` yourself, as they came or piece by piece |
| `options` | Those of `MessageProcessor` and `renderSurfaces`, such as `locale`, `now` and `mediaOrigins`, and `host`, the element to draw in |
| `screen.send(...messages)`, `write(path, value)` | The agent speaks again, or changes the data. A page loads what reads a pattern with its first pattern, and judges such a rule a moment after it has drawn. These wait for that file, as `drawSurface` does, so a test reads what a person finds when the page is ready |
| `screen.element(id)`, `data(path)`, `tree()` | What a person sees, what the page holds, and every component with what became of it. Of several with one id, say which: `element('row', { index: 1 })`, `{ surfaceId: 'orders' }` |
| `screen.actions()` | What the page would tell the agent, the oldest first |

**What the page reports as an error fails the test**, with the code, the component and the place in the message: a setting
of the wrong type, a component that never came, one that threw. One that throws only when its data changes fails it too, with
what was thrown and without its name. If it happens after a press, the next call of the screen throws it, or `dispose()`.
For a test that expects an error, `reports()` gives everything that was reported, and then none of it is thrown.

**A value of the wrong type in the data is only a warning**, as on the page: the component is drawn without it, and the test
passes. To be sure that there was none, look at what is drawn, or end the test with `expect(screen.reports()).toEqual([])`.

**Take every surface off the page after its test.** A surface has timers, and in Node they outlive the document of the test
file. One that goes off then fails the whole run, on a slow machine only, with `document is not defined`.

| The surface came from | Take it away with |
|---|---|
| `drawSurface`, `openScreen` or `drawRecording` | `screen.dispose()`, which also throws an error that came late |
| `renderSurfaces`, in your test or in a page that it loads | `dispose()` of what `renderSurfaces` returned |

**In a browser**, with Playwright, the same functions run on a page that only your tests have:

```ts
// stage.ts, the script of stage.html
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface, type TestScreen } from '@getforma/a2ui/testing';
import { catalog } from './generated/page.js';

declare global {
  var drawn: TestScreen;
  var draw: (surface: Parameters<typeof drawSurface>[1]) => Promise<void>;
}
globalThis.draw = async surface => { globalThis.drawn = await drawSurface([catalog, basicCatalog], surface); };
```

```ts
// total.spec.ts
import { expect, test } from '@playwright/test';
import type {} from './stage.js';

test('a total is as wide as its words', async ({ page }) => {
  await page.goto('/stage.html');
  await page.evaluate(() => draw({
    components: [{ id: 'root', component: 'Total', label: 'Today', amount: { '@path': '/amount' } }], dataModel: { amount: '4 orders' },
  }));
  await expect(page.getByText('Today: 4 orders')).toBeVisible();
  await page.evaluate(() => drawn.write('/amount', '5 orders'));
  await expect(page.getByText('Today: 5 orders')).toBeVisible();
  expect(await page.evaluate(() => drawn.actions())).toEqual([]);
});
```

**A run that happened becomes a test.** *Export to a file* in the [inspector](#see-what-the-agent-sent) writes a recording.
This draws the page as it was at the end of it, with what the person had typed:

```ts
// orders.test.ts
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawRecording } from '@getforma/a2ui/testing';

it('two orders and a note are drawn without a mistake', async () => {
  const screen = await drawRecording(readFileSync('tests/fixtures/orders.json', 'utf8'), basicCatalog);
  expect(screen.reports()).toEqual([]);
  expect(screen.tree().children?.map(({ type, children }) => [type, children?.length])).toEqual([['Text', undefined], ['List', 2], ['TextField', undefined]]);
  screen.dispose();
});
```

Texts, names and ids in the file are stand-ins, unless you left everything in. To go through a recording step by step, take `replay` of the
inspector. To give the same run to your whole page, with its client, take
[`recordedAnswers`](../ag-ui/README.md#test-your-page-without-an-agent) of `@getforma/ag-ui/testing`.

**Your whole page** is tested with an agent that you write down, `scriptAgent` of the same entry. `paint(messages)` makes the
event that carries a surface. For a page of `conversation`, `servedPlace(name, { label })` writes the place as a server
writes it, with the thread in it, so no test writes that mark by hand: the page then asks the agent of the test for
its thread and for its screen. The page here is the one of [the section above](#carry-it-on-ag-ui), which exports its `views`
so that the test can take them away. Such a page draws as a real one does, and nothing in it waits for a file. If a
surface has a rule or a value with a pattern, load what reads one before the page: `await basicCatalog.functions.regex?.load?.()`.
Without that line a button with such a rule is still held back when the test presses it. A surface with a date needs
`await basicCatalog.functions.formatDate?.load?.()` in the same way, or the date is not there yet when the test reads it:

```ts
// page.test.ts, beside page.ts
import { afterEach, expect, it, vi } from 'vitest';
import { message, scriptAgent } from '@getforma/ag-ui/testing';
import { basicCatalog } from '@getforma/a2ui/basic';
import { paint } from '@getforma/a2ui/testing';

let page: typeof import('./page.js') | undefined;
afterEach(() => {
  page?.views.dispose();
  vi.unstubAllGlobals();
});

it('the page draws what the agent paints, and the next request says what it shows', async () => {
  const total = { id: 'root', component: 'Button', child: 'word', action: { event: { name: 'refresh' } } };
  const orders = paint([{ version: '1.0', createSurface: { surfaceId: 'orders', catalogId: basicCatalog.id, components: [total, { id: 'word', component: 'Text', text: '4 orders' }] } }]);
  const agent = scriptAgent([...message('m1', 'Here are your orders.'), orders], message('m2', 'Nothing is new.'));
  vi.stubGlobal('fetch', agent.fetch);
  document.body.innerHTML = '<main></main>';

  page = await import('./page.js');
  const main = document.querySelector('main')!;
  expect(main.textContent).toContain('4 orders');
  main.querySelector('button')!.click();
  await vi.waitFor(() => expect(agent.requests).toHaveLength(2));
  expect(agent.requests[1]?.forwardedProps).toMatchObject({ a2uiAction: { userAction: { name: 'refresh' } }, forma: { surface: { surfaceId: 'orders' } } });
});
```

A production build of a page that names the entry says so, because it has the whole renderer in it.

## When the page is loaded again, and Back and Forward

The server has the thread with its surfaces. Keep the thread's id in the address, and put these lines in place of the first
paint above:

```ts
// Another tab may have a run open, and a request that is refused for it counts as one of the 60 a minute.
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
let result = await run({ replay: true });
for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
  await new Promise(resolve => setTimeout(resolve, wait));
  result = await run({ replay: true });
}
// A new thread, or its last run was cut. Without an answer the page has no state, and a paint would be of an empty one.
if (result?.status === 'finished' && !bridge.trusted()) await run({ paint: true });
```

A run of another tab can take a minute with a slow model. Show that the page waits for it. When it ends with
another failure, say so, and offer to load the page again.

The browser's history is your part: one entry for each state that the page showed. To draw the surface of an entry is the
server's, as for Undo:

```ts
history.replaceState(selectState(client.store), '');
async function say(content: string) {
  await run({}, { messages: [...client.store.conversation(), { id: crypto.randomUUID(), role: 'user', content }] });
  history.pushState(selectState(client.store), '');
}
addEventListener('popstate', ({ state }) => {
  if (state) void run({ paint: true, shows: selectState(client.store) }, { state });
});
```

The conversation stays as it is. A reload after Back shows the surface that the person went back to.

## A page that arrives drawn

A server can write a surface into the first HTML: its frame, the elements of its components, and beside them one block
of JSON with the messages that paint it ([the design](../../docs/design/agent-ui/SSR.md)). A person then sees the surface
before any script has run. `hydrateWhenReady` takes those nodes over. It makes none of them again, so the focus, the
cursor and a film that plays stay as they are, and what a person typed meanwhile is typed again.

[`conversation`](#a-conversation-in-one-call) does this with one option, `hydrate: hydrateWhenReady`, and with a state
that the server keeps. What follows is the same page written with the parts, for an application that holds its state in
the page and sends it with each request.

Call it once, in place of `renderSurfaces`, before the first run. This is the whole script of the page:

```ts
import { activities, createAgUiClient, interrupts, selectInterrupts, selectState, snapshots, state, text, type RunRequest } from '@getforma/ag-ui';
import { MessageProcessor } from '@getforma/a2ui';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { createSurfaceBridge, type BridgeRequest } from '@getforma/a2ui/ag-ui';
import { basicCatalog } from '@getforma/a2ui/basic';

const main = document.querySelector('main')!;
const threadId = main.dataset.thread!;
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const client = createAgUiClient({ url: '/agent', families: [text(), activities(), snapshots(), state(), interrupts()] });
const bridge = createSurfaceBridge(processor);

// Takes over each surface that the server drew into <main>, and draws the ones that arrive later. The server worked out
// each pattern, and the page loads what reads one. So a surface with a pattern waits for that file, and no other does.
const surfaces = await hydrateWhenReady(processor, main, { label: 'Reports assistant' });
// The bridge learns what the server painted, so the first run keeps these nodes.
for (const { paint } of surfaces.served) if (paint) bridge.served(paint);
// One thread has one state, so any of its surfaces names the state they were drawn from.
const drawnFrom = surfaces.served.find(({ shows }) => shows !== undefined)?.shows as RunRequest['state'];

let isBusy = false;
async function run(asks: BridgeRequest = {}, more: Partial<RunRequest> = {}) {
  if (isBusy) return;
  isBusy = true;
  try {
    // The store has no state before a run has started. Until then the request carries the one from the document.
    const first = selectState(client.store) === undefined && drawnFrom !== undefined && { state: drawnFrom };
    const request = { threadId, runId: crypto.randomUUID(), messages: client.store.conversation(), ...first, ...await bridge.input(asks), ...more };
    const result = await client.run(request, bridge.hooks(client.store));
    bridge.settled(result);
    return result;
  } finally {
    isBusy = false;
  }
}

// A frame that was refused and that the page could not draw itself stays as the server wrote it, and cannot be used.
const isMissing = () => surfaces.served.some(({ surfaceId, refusal }) => refusal && !surfaces.view(surfaceId));
// The server says that the thread has more than the document shows: a run is open or was cut, or a question waits.
let isBehind = main.hasAttribute('data-behind');
// While the page is behind, its state is an old one, and a press would save it over what an open run did.
processor.onAction(action => { if (!isBehind) void run({ action }); }); // say so to the person when it is not sent

// Nothing but a request brings what the document lacks. Ask for the thread as the server has it, with its state.
async function recover() {
  if (!isBehind && !isMissing()) return;
  const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
  let result = await run({ replay: true });
  for (let wait = 200; LATER.includes(result?.failure?.code ?? ''); wait = Math.min(2 * wait, 5_000)) {
    await new Promise(resolve => setTimeout(resolve, wait));
    // No run has started, so the page still shows what the server painted.
    for (const { paint } of surfaces.served) if (paint) bridge.served(paint);
    result = await run({ replay: true });
  }
  if (result?.status !== 'finished') {
    // Without the thread there is only the old state, and a paint would send that. So the page stays as it is.
    main.before('This may not be everything, and it cannot be changed right now. Load the page again.');
    return;
  }
  // A thread that has had no run brings no surface, and one whose last run was cut may bring half of it. Then a paint
  // of the state there is does. While a question is open nothing is painted, and the answer to it brings the rest.
  if (selectInterrupts(client.store).length === 0 && (isMissing() || !bridge.trusted())) await run({ paint: true });
  isBehind = false;
}
void recover(); // not awaited: an open run may take minutes
```

[`e2e/agent-ui/served-page`](../../e2e/agent-ui/served-page) is a whole application with this page: its build, the server
that draws the surface into the first response, and what it does when no agent answers. It also shows a question of the agent that was
open before the page was loaded: [draw it](#when-the-agent-asks) as on any page.

`served` has one entry for each frame, in the order of the document:

| `refusal` | What happened | On the page |
|---|---|---|
| none | Every node of the server was kept | The server's nodes, now live |
| `html` | The page would have drawn something else: another value, key or element. Core says which rule on the console. `hydrateSurfaces`, the same without the wait, gives this for a surface with a pattern | The page's own drawing, in the frame's place, in the same turn |
| `settings` | The server drew with another language, time zone or list of `mediaOrigins` than the page has | The same |
| `messages` | The engine refused the paint, as it refuses one in a stream: a catalog the page was not built with, or a surface that events brought first | What the engine holds, in the frame's place. If it holds nothing, the frame stays and is `inert` |
| `block`, `version` | The block is missing, is no JSON, has more than 1,048,576 bytes, or is of another version | The frame stays and is `inert`: it can be read and not used |
| `repeated` | An earlier frame has the same surface id | This frame is removed |

| | |
|---|---|
| The page needs its script | An entry of its own with `ssr: false`, named after the page's in the build: `js: ['reports', 'assistant']`. The page needs no island. A script that only the page's entry imports is not sent, and the surface is then shown and never becomes live. The build warns of a page that has a place for a surface and no script |
| Its size | With `codeSplitting: true` in its build a page with this script fits: about 61,600 bytes gzip of agent UI code, where a page may have 68,500, and about 66,500 with `renderInterrupts` in its first load. Without it all of that is in one script, about 71,900 and 76,500 bytes, and `@getforma/build` stops with `BUILD-819` |
| An island beside the surface | Allowed. The page's own entry is then sent too, and with `codeSplitting: true` the two share one copy of `@getforma/core`: about 28,600 bytes gzip, of the 31,000 that a page with an agent may have. Without it each has a copy of its own, about 52,300 together, and the build stops |
| `threadId` | One of each person's own, never a constant. A page that stays open while somebody else signs in sends its state under the new cookie. The server refuses a thread that is not theirs |
| Where to call it | In the page's script, or in a `ref` or an effect of an island. Never in the body of a component, and not for an element that is an island itself |
| `host` | The element whose children the frames are, or a function that gives that element for a surface id. A frame anywhere else is not looked at |
| How many | An engine holds 32 surfaces, so a document brings no more. The engine refuses the 33rd as it would in a stream |
| What a person did before | A text, a choice, a check box and a slider are entered again, and each component hears it as it hears a person. A press is lost: nothing listened yet. A word that an input method was still composing stays as the letters it had |
| What comes late | A number or a date that the browser formats, an icon's drawing, the ids of tabs, the description of an Image: a server does not write them, so they come when the page has taken over. With scripts off a screen reader is not told of a picture. Format in your own code and send the text if it has to be in the first HTML |
| A component of your own without a view | The server leaves an empty box for it, and the page draws the component when it has taken over |
| A text with Markdown | The server writes the heading, the list and the emphasis that the page draws, so they are there with scripts off, and the page takes each node over. A page with `plainText` tells its server: `Options { plain: &["Text"], ..Options::default() }` for `Conversations` of `forma-a2ui`, or `Views::plain("Text")` where you make the views yourself. Without that it draws such a surface itself |
| An `impl` of your own in place of a view | Describe what the server wrote while `context.adopting()` is true: the view, with what the notes of the component's declaration say of it. Otherwise the page refuses the server's HTML each time, and draws its own |
| `label`, `labelOf` | Yours is written if the server had another one. The rest of the frame is taken over as it is |
| `idPrefix` | Not an option here. The ids in the HTML are written, and start with `a2ui-<surface id>` |
| The first run | It paints in full once, and the bridge keeps the nodes. From then on a Forma server sends changes |
| `dispose()` | Takes away every frame: taken over, drawn later, and `inert` |

## Versions of a catalog

Pages are cached, so a catalog never changes once it is released. Its id carries its version, as in
`https://example.com/catalogs/reports/v1/catalog.json`.

1. When you release a catalog, copy `generated/catalog.json` to `published/v1.json` beside `catalog.ts`, and commit it.
2. From then on `writeCatalog` refuses any other content under that id, a changed sentence included, and says what changed.
3. For a change, give the catalog the id with `v2`. A page lists the ids it was built with, and the server picks one it also has. Another name or host is a change too.
4. Keep `published/v1.json` for as long as your server accepts pages built with it.

The Rust side is [`forma-a2ui`](../../crates/forma-a2ui/README.md).

## Use it before the first release

It is not on npm yet. Pack it from a commit you name, and commit the archives to your
application:

```sh
git clone https://github.com/getforma-dev/forma.git && cd forma
git checkout <commit>
npm ci --ignore-scripts
npm run build
mkdir -p <application>/vendor
npm pack --pack-destination <application>/vendor -w packages/ag-ui -w packages/a2ui
cd <application>
npm install @getforma/core ./vendor/getforma-ag-ui-0.1.0.tgz ./vendor/getforma-a2ui-0.1.0.tgz
```

For tables and figures [`@getforma/a2ui-data`](../a2ui-data/README.md#use-it-before-the-first-release) is a third archive.

[A page that arrives drawn](#a-page-that-arrives-drawn), and a catalog of your own, need `catalogs` in your build, which the released
`@getforma/build` does not have. Pack the build and the compiler of the same commit too:

```sh
npm pack --pack-destination <application>/vendor -w packages/compiler -w packages/build
cd <application>
npm install --save-dev ./vendor/getforma-compiler-3.2.0.tgz ./vendor/getforma-build-3.2.0.tgz
```

`@getforma/core` 3.2 or later is a peer. `@getforma/ag-ui` is an optional one: `@getforma/a2ui/conversation` loads it, and
`@getforma/a2ui/ag-ui` and `@getforma/a2ui/approvals` work with its client and have its types. Leave that archive out if you use none of the
three and carry A2UI another way.
npm cannot install one folder of a git repository, so a git address does not work here.
