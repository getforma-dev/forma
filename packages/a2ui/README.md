# @getforma/a2ui

For a page that draws a screen which an agent composed, by the A2UI 1.0 standard, only from the component catalogs
that the page was built with: the 18 components of the standard's Basic Catalog, and components of your own.

It is not an agent, and it carries no model. An agent on your server describes a screen as data, and this package
draws it and sends back what a person presses and types. The server's side for Rust is
[`forma-a2ui`](../../crates/forma-a2ui/README.md).

**Experimental, and not published yet.** The package is built in the open on its own 0.x line, and is not part of the
coordinated Forma release. A name may still change. It speaks A2UI 1.0, and carries it on AG-UI 1.0 with
[`@getforma/ag-ui`](../ag-ui/README.md).

## The smallest that works

Install `@getforma/a2ui` and `@getforma/ag-ui`, beside `@getforma/core` 3.2 or later. Then one call holds a whole
conversation: the requests, what the server drew, a second tab, a reload in the middle of an answer, a question that
waits.

```ts
import '@getforma/a2ui/basic.css';
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';

const main = document.querySelector('main')!;
export const talk = conversation({
  url: '/agent',                                            // the agent's route
  catalogs: [basicCatalog],                                 // what the page was built with
  place: main.querySelector('[data-forma-place="list"]'),   // the element that the server fills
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

The markup of the page has three elements for it: `<div data-forma-place="list"></div>`, outside every island, which
you leave empty and the server fills, `<p id="notice" role="status"></p>`, and
`<div id="question" role="group" aria-label="The assistant asks"></div>`. In the Forma build,
[`@getforma/build`](../build/README.md), this script is an entry of its own with `ssr: false`, named after the page's,
and the build needs `codeSplitting: true`. `basic.css` arranges the screen, and
[How it looks](../../docs/agent-ui/look.md) has where your own stylesheet stands beside it. On the server, one trait
answers: `Conversation` of `forma-a2ui`.

A person then sees the agent's screen in a frame with your label, and where the server draws the page, before any
script has run. A press on it goes to the agent by itself, the answer changes the screen in place, and a sentence
under it says what became of a request that did not get through. The
[quickstart](../../docs/agent-ui/quickstart.md) runs such an application in ten minutes, and
[A conversation](../../docs/agent-ui/conversation.md) builds this page and its server from nothing.

## What it exports

| Entry | What it is | Where it is explained |
|---|---|---|
| `@getforma/a2ui/conversation` | `conversation`, with `showTalk`, `tellPerson`, `askPerson`, `askYesOrNo` and `pageTools`. The only entry that loads `@getforma/ag-ui` | [A conversation](../../docs/agent-ui/conversation.md) |
| `@getforma/a2ui/basic` | `basicCatalog`: the standard's 18 components and its 14 functions. `createBasicCatalog` and `plainText`, for a part of it in your own way | [Screens](../../docs/agent-ui/screens.md), [Components](../../docs/agent-ui/components.md#a-part-of-the-basic-catalog-in-your-own-way) |
| `@getforma/a2ui/basic.css` | The stylesheet of those components, in one cascade layer | [How it looks](../../docs/agent-ui/look.md) |
| `@getforma/a2ui/adopt` | `hydrateWhenReady` and `hydrateSurfaces`, for a page whose surfaces a server drew into the first HTML | [The first response](../../docs/agent-ui/first-response.md) |
| `@getforma/a2ui/define` | The words that a catalog of your own components is declared in. For a build, in Node | [Components](../../docs/agent-ui/components.md) |
| `@getforma/a2ui/build` | `writeCatalog`: the document, types, page, server notes and model instructions of a declared catalog. For a build, in Node | [A catalog without the Forma build](../../docs/agent-ui/by-hand-page.md#a-catalog-without-the-forma-build) |
| `@getforma/a2ui/views.json` | The compiled views of the 18 components, for a server. The Forma build copies them, and no page loads them | [The first response](../../docs/agent-ui/first-response.md#the-two-lines) |
| `@getforma/a2ui/testing` | `drawSurface`, `openScreen`, `drawRecording`, `paint` and `servedPlace`: tests without an agent, with or without a browser | [Testing](../../docs/agent-ui/testing.md) |
| `@getforma/a2ui/inspector` | `inspect`, a panel for development beside your page, and `replay` of a recorded run. Not in a production build | [The inspector](../../docs/agent-ui/testing.md#the-inspector) |
| `@getforma/a2ui` | The engine and the renderer: `MessageProcessor`, `renderSurfaces`, `renderStatuses`, `createCatalog` | [A page without `conversation`](../../docs/agent-ui/by-hand-page.md#the-processor-and-rendersurfaces) |
| `@getforma/a2ui/engine` | The engine alone, without a DOM | [The same page](../../docs/agent-ui/by-hand-page.md#the-processor-and-rendersurfaces) |
| `@getforma/a2ui/ag-ui` | `createSurfaceBridge`: A2UI carried by a run of AG-UI, with the client in your own hands | [The bridge](../../docs/agent-ui/by-hand-page.md#the-bridge-and-its-requests) |
| `@getforma/a2ui/approvals` | `renderInterrupts`: the questions of an agent as forms, for a page without `conversation` | [Questions as forms](../../docs/agent-ui/by-hand-page.md#questions-as-forms-renderinterrupts) |

What `conversation` takes, and what it gives:

| | What it is | Where it is explained |
|---|---|---|
| `url`, `catalogs`, `place`, `tell` | Required: the agent's route on the page's own origin, the catalogs that the page was built with, the element that the server fills, and who hears the `Outcome` of everything that was to go to the agent | [The smallest that works](../../docs/agent-ui/conversation.md#the-smallest-that-works) |
| `hydrate` | `hydrateWhenReady`, for a page that arrives drawn. A page without server drawing leaves it out, and does not carry the takeover | [The first response](../../docs/agent-ui/first-response.md#the-two-lines) |
| `placeOf`, `labelOf` | A surface that stands in another place, and one with a label of its own, each by the id of the surface | [One page, two places](../../docs/agent-ui/first-response.md#one-page-two-places), [Two surfaces](../../docs/agent-ui/screens.md#two-surfaces-and-a-label-for-each) |
| `mediaOrigins`, `timeZone`, `messages` | Where pictures, sound and films may come from, the time zone of dates, and the words of a page in another language. The server says the same | [What both sides have to say the same](../../docs/agent-ui/first-response.md#what-both-sides-have-to-say-the-same) |
| `onOpenUrl` | Asked before a button opens an address, an e-mail or a call. Only `true` opens it | [Pictures and links](../../docs/agent-ui/security.md#pictures-and-links) |
| `tools` | `pageTools(registry)`, for tools that the page runs. Their results go back by themselves | [A tool of the page](../../docs/agent-ui/questions.md#a-tool-of-the-page) |
| `threadId`, `label` | Only for a page into whose place no server wrote them. The id is the server's: `open(&owner, "name").await` of its `Conversations` gives it | [The rest of `conversation`](../../docs/agent-ui/conversation.md#the-rest-of-conversation) |
| `fetch` | A `fetch` of your own, as for a header: `(url, init) => fetch(url, { ...init, headers: { ...init?.headers, 'X-CSRF-Token': token } })` | [The rest of `conversation`](../../docs/agent-ui/conversation.md#the-rest-of-conversation) |
| `limits` | The caps of the page's client. The page ends a request after five minutes: `{ responseTimeoutMs: 900_000 }` for an agent that needs longer | [A lost connection](../../docs/agent-ui/conversation.md#a-lost-connection) |
| `talk.say(words)`, `talk.answer(entries)`, `talk.send(asks, more)` | One door: one request at a time, and nothing while the agent waits for an answer. Each gives an `Outcome`, and `tell` gets the same one. `talk.send({ paint: true })` asks for the screen as it is | [The outcomes](../../docs/agent-ui/conversation.md#what-became-of-it-the-outcomes), [The rest of `conversation`](../../docs/agent-ui/conversation.md#the-rest-of-conversation) |
| `talk.opened`, `talk.dispose()` | Settles when the page has what its document did not bring. And lets go of everything that `conversation` made: nothing is sent after it. Call what `showTalk`, `askPerson` or `askYesOrNo` returned as well, which lets go of their elements | [The rest of `conversation`](../../docs/agent-ui/conversation.md#the-rest-of-conversation) |
| `talk.threadId`, `talk.label`, `talk.messages` | The id of the thread, the label of the surfaces, which a question is named with too, and the words that the surfaces and the forms are drawn with | [The rest of `conversation`](../../docs/agent-ui/conversation.md#the-rest-of-conversation) |
| `talk.client`, `talk.processor`, `talk.bridge`, `talk.surfaces` | The parts that the conversation uses, for an application that has outgrown it | [A page without `conversation`](../../docs/agent-ui/by-hand-page.md) |
| `showTalk(talk, { said, working, form }, words?)` | What was said, that the agent works, and the field to talk, in elements of yours. Each may be left out | [What a person says](../../docs/agent-ui/conversation.md#what-a-person-says) |
| `tellPerson(element, words?)` | One sentence in `element` for each outcome, and after some a button that loads the page again. Give each code of your own agent a sentence in `codes` | [The outcomes](../../docs/agent-ui/conversation.md#what-became-of-it-the-outcomes) |
| `askPerson(talk, element, options?)`, `askYesOrNo(talk, element, words?)` | Draws what the agent stopped to ask: every kind of question as a form, or one question with two buttons | [Questions](../../docs/agent-ui/questions.md) |

[Troubleshooting](../../docs/agent-ui/troubleshooting.md) has every code that a page, a log and a build can show.

## Before the first release

It is not on npm yet. Until it is, the packages are built and packed from a clone of the repository:
[the quickstart has the lines](../../docs/agent-ui/quickstart.md#before-the-first-release), also for an application of
your own.

## License, and the rest

MIT. Report a vulnerability privately, as [SECURITY.md](../../SECURITY.md) says.

- [The guides](../../docs/agent-ui/README.md), from what agent UI is to testing it without a model.
- [Two examples](../../examples/README.md): an assistant that asks before it acts, and a board with tables and figures.
- [The profile](../../docs/design/agent-ui/PROFILE.md): what the package does with each part of the two standards.
- `npm run gallery -w packages/a2ui` in the repository shows every component in each state, light, dark and from right
  to left.
