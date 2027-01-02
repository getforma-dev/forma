# Which other software it works with

Agent UI speaks two open standards, so a page of somebody else should draw what your server sends, and your page what
somebody else's agent sends. The packages are experimental and not published yet. This page says what came of trying
them with the versions below, and nothing that was not run is called working.

Everything was run on 2027-01-02, in Chrome: on one end the servers of the [two examples](../../examples/README.md)
and of the [quickstart](quickstart.md), on the other the packages as npm has them.

## Your server, and a renderer of somebody else

The page has the official AG-UI client, `@ag-ui/client` 1.0.7, and hands what it brings to the renderer.

| Renderer | Version | What came |
|---|---|---|
| The official one for Lit | `@a2ui/lit` 0.17.3, with `@a2ui/web_core` 0.19.1 | **Works.** The screens of the assistant and of the quickstart have the same words, controls and values as with ours, after each step of a whole conversation: presses, a no and a yes, a second surface that comes piece by piece, and its end. Each press sent the same |
| The official one for React | `@a2ui/react` 0.17.3, with the same core | **Works**, the same steps |
| CopilotKit's | `@copilotkit/a2ui-renderer` 1.93.2, with `@a2ui/web_core` 0.15.0 | **Only for some screens.** It reads an early draft of A2UI 1.0, in which four names had no `@`. A surface that has `@accessibility`, `@checks`, `@metadata` or `@catalogId` anywhere is refused whole, and the person reads `Unable to display this surface`, with the reason. The screens of both examples and of the quickstart are among these. The second surface of the assistant has none of the four. It came piece by piece, and its button worked |

What you have to do yourself on such a page:

| | |
|---|---|
| The thread | The server makes its id. `open(&owner, "name").await` of your `Conversations` gives it, or the page that `serve` wrote has it in `data-forma-thread` |
| What arrives | The content of an activity of the type `a2ui-surface` is a list of messages, `a2ui_operations`. Hand over what the list gained. When it is another list, delete its surfaces and hand over all of it |
| A press | Goes into the next request as `forwardedProps.a2uiAction.userAction`, as the renderer gives it |
| What a person typed | A2UI leaves open where the returned data travels. Your server reads it at `forwardedProps.forma.a2ui`, as `{ version: 1, a2uiRendererDataModel }`. Without it a press is taken and what stands in the fields is not: the quickstart then counts with the old sum |
| Which catalogs the page has | In the same object as `a2uiRendererCapabilities`, or in the entry of `context` that CopilotKit's client sends. See [the second catalog](#what-is-ours-in-a-renderer-that-does-not-know-it) |
| A question | Arrives as an interrupt of AG-UI, and the page draws it. A no is `status: "cancelled"`. A client may also say it as `resolved` with `{ "approved": false }`, so ask [`answer.is_yes()`](questions.md#the-smallest-that-works-a-yes-or-a-no) before you do what cannot be undone, and not whether the question was answered |
| Every run | Paints each surface in full, because changes alone go only to a page that asks for them. What was typed and not sent is lost then |
| A field that your screen empties | Stays filled where nothing else of its surface changed: the paint is then the one that the page has, so the list is the same and nothing is handed over. Delete the surface and hand over the whole list again when the data of the page differs from what the list says |

The pages that ran all do this with [one file](../../e2e/agent-ui/interop/pages/agent.ts), which you can start from.

## Your page, and an agent of somebody else

| Agent | Version | What came |
|---|---|---|
| One that draws with CopilotKit's A2UI middleware | `@ag-ui/a2ui-middleware` 0.0.16, with `@ag-ui/client` 1.0.5 | **Works.** The middleware sent the screen in paints that grow, and it was there whole at the end. A press got back to the agent with what was typed, and the answer was drawn |
| A recorded agent of Google's Agent Development Kit, two runs | A2UI 1.0, in Express | **Works**, with the middleware and without |
| A recorded agent of LangGraph, and one of the Strands SDK | A2UI 0.9 | **No.** We speak 1.0 and nothing older. Behind the middleware the person reads `This could not be shown.`, and `onReport` of the page says which version it was. Without the middleware no screen arrives at all, and the page says nothing |
| A recorded agent of LangGraph that gave up | | The person reads the same sentence, as they should |
| The contact form of the specification of A2UI 1.0 | | **Works**, from its first message to the one that takes it away |
| The Rust crate `ag-ui-a2ui`, by the community | 1.0.0 | **Read, not run.** By its source it sends the same activities with full paints, and reads a press at the same place. It also refuses some screens that the standard takes today, because it follows a text of November 2026 |
| The Rust crates `ag-ui` and `agui-sdk`, by the community | 1.0.0 and 0.9.1 | **Read, not run.** Both send all events of AG-UI 1.0. Neither knows A2UI, so your agent writes the `a2ui-surface` activity itself |
| The Rust crate `agent86-ui`, by the community | 1.5.0 | **Read, not run.** It has the messages of A2UI 1.0 and checks what a model wrote. It sends nothing, so how the messages reach the page is up to you. It refuses a sixth function call inside five others, which the standard takes today |

- **Start from [the bridge](by-hand-page.md#the-bridge-and-its-requests)** for such an agent. `conversation` works too,
  but it is made for a server of Forma: when the page opens it asks for the thread and then for the screen. An agent
  that knows neither question answers both, so it runs twice before anybody has said a word.
- **Give the page `tools`**, as [`pageTools`](questions.md#a-tool-of-the-page) in `conversation` or as the family
  `tools(registry)` of a client. Such an agent draws by calling a tool. Without the family the next request does not
  have that call, and the agent does not know what it drew.
- The agent's address has to be on your page's own origin.

## What is ours, in a renderer that does not know it

| What | In the official renderers |
|---|---|
| Our hints in the metadata of a component, `dev_getforma_key` and `dev_getforma_placeholder` | Nothing changes: the same words, controls and values as without them. CopilotKit's refuses `@metadata` itself |
| Our mark that a paint only restates a surface | Nothing changes |
| A screen that is written piece by piece | Each piece is there when it comes |
| The first HTML | The page shows it, and the renderer draws the same screen in its place, once. It cannot take over the elements that are there, so they are made anew, and what was typed before is lost |
| The second catalog, [Forma Data](tables.md), on a page that does not name it | It is not sent. The `screen` of the board example draws with nothing else, so the run fails with [`REPLY_FAILED`](troubleshooting.md#a-run-that-ends-with-an-error), and your log says which catalog is missing |
| The same, on a page that names no catalog at all | The same. Such a page is taken to have the default catalog of your server and no other: the first one in `catalogs` of your `Setup`. With the examples that is the Basic Catalog |

To serve both kinds of page, look at the catalogs that `screen` is given, `showing.catalogs`. They are those that this
page has too, and for a page that names none the first one alone. Where `forma_a2ui::dataset::CATALOG_ID` is not among
them, draw the same with the Basic Catalog. We tried that once by hand, with such a branch in the board, and the
renderer for Lit and CopilotKit's drew it. No test holds it.

## Try it again

`npm run interop:agent-ui` in a clone of the repository runs all of this, but for the crates and that trial.
[Its README](../../e2e/agent-ui/interop/README.md) has the three commands that come before it. It installs the packages
of others with their scripts off. Their code runs in a page that reaches the server on your machine and nothing else,
and none of it tried to reach anything.
