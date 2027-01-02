# Agent UI

**Experimental, and not published yet.** The packages are built in the open on their own 0.x line, and a name may
still change.

With agent UI, an agent in your application answers a person with a screen where a sentence is not enough: a few
fields to fill in, or a list with a button on each row. You write the agent on your own server, by rules or with a
model. The page draws what the agent describes with components that were built into it, and sends back what the
person presses and types.

To see it before you read on, take the ten minutes of the [quickstart](quickstart.md).

## What travels

Two open standards do the work, and Forma implements both itself.

| | Standard | What it is |
|---|---|---|
| The line | AG-UI 1.0 | One HTTP request from the page, answered by a stream of events: the run has started, here are some words, the run has ended |
| The cargo | A2UI 1.0 | The description of a screen, as data: a list of components by name, each with its settings, and the data that they show. It travels inside events of the line |

Neither carries code, and neither carries HTML. A screen is a list like "a column, in it a text and a button", and a
press is a name like `split` with the values of the fields.

```text
A person presses a button, or says a sentence.
        ↓
The page sends one request to your server.                 (AG-UI)
        ↓
Your agent decides what to show.
        ↓
The server answers with a stream of events.                (AG-UI)
Some of them carry a screen, or a change to one, as data.  (A2UI)
        ↓
The page draws that screen with its own components.
        ↓
The person sees it, and presses or says the next thing.
```

## Who decides, and who draws

| Who | Does what | And never |
|---|---|---|
| Your agent, on your server | Decides what is on the screen and what a press does. It is a function of yours: rules, or a call to a model | Sends markup or script. A model writes data, and the server checks that data before a page gets it |
| The catalog | Lists the components that a screen may use. The standard's Basic Catalog has 18, such as Text, Button, TextField, Slider and List, and you can add your own | Grows at run time. A page draws only from the catalogs it was built with |
| The page | Draws the screen with those components, in your stylesheet, and sends presses and words back | Reads a string of an agent as HTML. HTML in one is shown as text. A `Text` reads Markdown, for headings, lists and emphasis, and no other component does |
| Your server | Remembers the conversation: what was said, what is on the screen, and a state of your own | Gives that state to a page, or takes one from a page |

So an agent, or a model behind it, can arrange what you built and cannot bring anything new into the page.

## When not to use it

- **The answer is a sentence.** Send the sentence. Words alone need the line and not the cargo, and often neither.
- **The screen never changes.** A form that is the same for everybody is a page. Build it as one, with an island where
  it has to respond.
- **Every keystroke has to count.** A press is a request to your server. A field keeps what is typed in the page, and
  a slider moves by itself, but what the agent makes of them comes back with the answer.
- **The agent is not yours.** An agent on somebody else's server needs a gateway in yours, and that one is designed
  and not built.

## What it costs a page

Measured on the page of the quickstart, by its own build, on 2027-01-01.

| | Bytes, gzip |
|---|---|
| The two agent UI packages, with all 18 components | 65,960 |
| `@getforma/core`, which draws them | 24,338 |
| All script of the page, with its service worker | 92,378 |
| The stylesheet of the components, with the page's own | 6,160 |

A page that only shows a sentence needs none of this, which is the first point of the list above. On the server each
person has a thread for each conversation, in a store that you choose. With a model, each press and each sentence is
at least one request to it, and up to three when what it draws has to be corrected. A person waits for that.

## What stands today

- Nothing is on npm or on crates.io. Until the first release you build the packages from a clone of the repository,
  and the quickstart has the lines.
- The names of the packages, of their functions and of their options are not promised. They are held by tests, and
  they change when a better one is found.
- Both standards are implemented from their texts, with no vendor SDK, and tested against the suites that the
  standards publish. [The profile](../design/agent-ui/PROFILE.md) lists what Forma does with each part of them, and
  what it leaves out.
- The page side needs a build by `@getforma/build`, and the server side is Rust on Axum.

## The guides

| Guide | The question it answers |
|---|---|
| [Quickstart](quickstart.md) | How do I get one running, and change it? |
| [A conversation](conversation.md) | What do the page and the server say to each other, and what happens on a reload, in a second tab, and when the connection is lost? |
| [Screens](screens.md) | How do I build a screen in Rust, send only what changed, and read what a person did? |
| [Components of your own](components.md) | How do I add a component of my own, and give a catalog a version? |
| [Tables and figures](tables.md) | How do I show tables and figures from my own records? |
| [A model draws the screen](models.md) | How do I let a model draw, and what is it told? |
| [Questions, and tools of the page](questions.md) | How does an agent ask before it acts, and how does the page run a tool for it? |
| [The first response](first-response.md) | How does the screen get into the first HTML, and how does the page take it over? |
| [How it looks, and how it sounds](look.md) | How do I make it look like my application, and how does it sound to a person who does not see the page? |
| [Security](security.md) | What can an agent not do to my page, and what does my server still have to do? |
| [Testing](testing.md) | How do I test all of this without a model and without a key? |
| [Troubleshooting](troubleshooting.md) | What does this code mean, and what do I do about it? |
| [Other software](compatibility.md) | Can I use my renderer with this server, or this renderer with my agent? |
| [A page without `conversation`](by-hand-page.md) | How do I build a page from the parts: a chat in words, a state of my own, A2UI that travels another way? |
| [An agent without `Conversation`](by-hand-server.md) | How do I build an agent by hand, on the endpoint and the run, where a conversation does not fit? |

Each package and each crate has a README with a table of what it exports, and the guide for each part:
[`@getforma/a2ui`](../../packages/a2ui/README.md), [`@getforma/ag-ui`](../../packages/ag-ui/README.md) and
[`@getforma/a2ui-data`](../../packages/a2ui-data/README.md) for the page,
[`forma-a2ui`](../../crates/forma-a2ui/README.md) and [`forma-ag-ui`](../../crates/forma-ag-ui/README.md) for the
server.
