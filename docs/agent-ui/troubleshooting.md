# Troubleshooting, by code

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

Most of what goes wrong between a person and your agent has a code, and this page has a row for each. The rows stand in
the order in which you meet them: when you build, when the server starts, when a page opens, when a request is
refused, when a run ends badly, and in your log. Find a code with the search of your browser.

| Where you see a code | What has it |
|---|---|
| In the terminal of the build | The line that stops it begins with the code |
| On the page | `outcome.code` and `outcome.status` of [what became of a request](conversation.md#what-became-of-it-the-outcomes). A person reads a sentence and never a code |
| In the inspector | The tab **Problems**, with what each code means. [Testing](testing.md#the-inspector) has how to read it |
| In your log | `failed` of your `Conversation` gets each thing that a conversation could not do, once, as a code with the thread and the reason |

A test holds this page to the sources: every code that the packages and the crates can say has one row here, and no
row has a code that is gone.

## When you build

| Code | What it means | What to do |
|---|---|---|
| [`BUILD-809`](../../packages/compiler/docs/subset.md#build-809--package-or-renderer-compatibility-cannot-be-satisfied) | `catalogs` of the build names a catalog, and the package that brings it is not installed where the build looks: `@getforma/a2ui`, or the package that is named | Install the package in the application, or take the name out of `catalogs`. Until the first release the packages come from a clone: the [quickstart](quickstart.md#before-the-first-release) has the lines |
| [`BUILD-602`](../../packages/compiler/docs/subset.md#build-602--page-component-the-compiler-cannot-resolve) | The file of a view cannot be read, or does not export its component as a function | Correct the file, and export the component from it as a function with the name of the component. A component that draws itself, as an `impl`, needs `browserOnly: true` in `catalog.ts` |
| [`BUILD-606`](../../packages/compiler/docs/subset.md#build-606--module-emission-failed) | The compiler made no module of a view, so a server could not draw the component | Read what the compiler printed above it, for the view that the line names |
| [`BUILD-610`](../../packages/compiler/docs/subset.md#build-610--invalid-declared-page-props) | A view works something out itself, as in `hidden={() => !props.give}`. A server draws the view too, and runs no script of yours | Say what is worked out as a rule or a function of `derive`, and what is there or not as a `createShow`: [Components](components.md#a-value-that-is-worked-out). A list in a view has [one form](components.md#a-list-in-a-view). Or declare the component with `browserOnly: true`, and let its file export an `impl` and no view: then the page alone draws it |
| [`BUILD-612`](../../packages/compiler/docs/subset.md#build-612--list-key-that-is-not-a-property-path-of-its-row) | The key of a `createList` is no field of its row, such as a position in the list, or two fields put together | Give every row a field that tells it apart, and name that one, as in `gift => gift.id`: [Components](components.md#a-list-in-a-view) |
| [`BUILD-613`](../../packages/compiler/docs/subset.md#build-613--list-row-without-one-stable-owned-root) | A row of a `createList` is not one element: it is a text, two elements, or nothing | Put what the row draws into one element, such as a `li`: [Components](components.md#a-list-in-a-view) |
| [`BUILD-615`](../../packages/compiler/docs/subset.md#build-615--condition-that-is-not-boolean-typed) | A `createShow` of a view tests what is no yes or no, such as a text that may be missing | Test an action or a yes or no. For anything else, work the yes or no out under `derive`, and test that: [Components](components.md#a-value-that-is-worked-out). The message has the lines to write. A comparison in the view does not help: it stops the build with `BUILD-610`. Or declare the component with `browserOnly: true`, and let its file export an `impl` and no view: then the page alone draws it |
| [`BUILD-819`](../../packages/compiler/docs/subset.md#build-819--a-route-is-over-its-size-policy) | A route loads more script than a page may. With an agent that is most often the whole of the agent UI code in one file | Build with `codeSplitting: true`, and name the script of the page as an entry of its own with `ssr: false`. What few visits need is then a file that a page asks for when it needs it |
| [`BUILD-828`](../../packages/compiler/docs/subset.md#build-828--cascade-layer-of-an-imported-sheet-that-loses-to-the-applications-warning) | A warning. The sheet that a page imports, such as `basic.css`, is in a layer, and every layer of your own sheet wins over it, the reset too: fields and buttons have no edge | Write the lines that the warning gives. They say the order of the layers: [How it looks](look.md#beside-tailwind) |
| [`FORMA_E_CATALOG_PUBLISHED`](../DIAGNOSTICS.md#forma_e_catalog_published-a-published-catalog-changed-without-a-new-id) | A catalog that was released has changed under its id: the document is another one than `published/v1.json` beside `catalog.ts` holds | Give the changed catalog the id with the next version and keep the file, or take the change back: [Versions of a catalog](components.md#versions-of-a-catalog) |

Each of these codes leads to its explanation. For a `BUILD-` code that is the catalogue of the compiler, which speaks
of a page and not of a view of a catalog. Where it gives other advice than the row here, as at `BUILD-615`, follow
the row.

A build can stop with other codes too. The build has
[a list of its own](../../packages/build/README.md#the-codes-that-a-build-stops-or-warns-with), and
[the catalogue](../../packages/compiler/docs/subset.md#diagnostic-catalogue) has the rest.

## When the server starts, and when it draws a page

| Code | What it means | What to do |
|---|---|---|
| `RENDER-106` | The markup of the page has no element for a place that `places` of your `Setup` names. The server renders the page once when it starts, so it stops there, and no request finds it out | Give the markup an empty element with `data-forma-place` and that name, outside every island, or take the name out of `places`: [A place in the markup](first-response.md#a-place-in-the-markup) |
| `RENDER-601` | The owners of a navigation group name two languages for one document. `serve` sets the language of the document to the one that it drew the surfaces in | Let every owner of the group name the language that `locale` of your `Setup` has |

A server also refuses to start when `catalogs` of its `Setup` names a catalog that the build did not: it says that
the manifest lists no views for it. Name the catalog in `catalogs` of the build, and build the page before the
server.

## When the page takes over what the server drew

A build for development says on the console why the page drew a surface again in place of taking it over. That is
which setting differs, with what each side has, or one of these. Nobody sees a wrong screen, but in that surface the
person loses the focus and what they typed before the script ran. [Diagnostics](../DIAGNOSTICS.md#examples) has an
example of each.

| Code | What it means | What to do |
|---|---|---|
| `FORMA_E_HYDRATE_NODE` | An element or a text stands where the page draws another | Say the same on both sides: [What both sides have to say the same](first-response.md#what-both-sides-have-to-say-the-same). A component that is written as an `impl` describes what the server wrote while `context.adopting()` is true |
| `FORMA_E_HYDRATE_MARKER` | A mark that a server writes around a part of the HTML is missing, or is another | The same |
| `FORMA_E_HYDRATE_STRUCTURE` | The elements are not the ones that the page draws | The same |
| `FORMA_E_HYDRATE_VALUE` | A text, an attribute or what a field holds says something else than the page draws | The same |
| `FORMA_E_HYDRATE_LIST_COUNT` | A list has another number of rows than the page draws | The same |
| `FORMA_E_HYDRATE_KEY` | The rows of a list have other keys than the page gives them | The same |

## A request that the server refuses

The server answers such a request with an HTTP status and a code, and no run starts. On the page the outcome has
both. It is `busy` for `THREAD_BUSY`, `TOO_MANY_RUNS` and `TOO_MANY_REQUESTS`, and `failed` for every other code.

A page that opens without all of its thread asks for the thread, and then for the screen as it is now. When either is
refused with one of those three codes, the page waits and asks again. After `THREAD_CHANGED` it waits too, and begins
again with the thread, up to five times. After any other code it does not ask again: the outcome is `behind`, or
`missing` when a surface that the server drew is not live.
[A page that opens while the agent works](conversation.md#a-page-that-opens-while-the-agent-works) has the times.

These are the codes of `forma-ag-ui` and `forma-a2ui`. A code of your own sign-in or proxy reads as its status alone.

### Who asks, and from where

| Code | Status | What it means | What to do |
|---|---|---|---|
| `NO_OWNER` | 401 | The server does not know whose request this is. The person has to sign in, or the session is over. | Send the person to your sign-in. `tellPerson` says that they are signed out, also after every other answer with the status 401 |
| `REDIRECTED` | Below 404, or none | The request was redirected and got no run there, as with a sign-in that has ended. With a status, that is the answer of the other address. Without one, no answer came that a page may read: a browser refuses a redirect to another origin. Have the agent's route answer 401 and not a redirect. | As the sentence says. Until then `tellPerson` reads it as signed out, which is what it most often is. Without a status the redirect led to another origin, where no page can follow, or nothing answered at the new address. The page knows of it because it [asks once more](security.md#who-somebody-is), without the request and without following. If such a redirect has no code, and the person reads that the assistant did not get it, a service worker or a `fetch` of your own stands between. In the worker hand on the request as it is, `fetch(event.request)`, or leave it alone. In your `fetch` hand on `redirect`, and do not throw for an answer of the type `opaqueredirect` |
| `CROSS_SITE` | 403 | The browser says that the request came from another site. The page and the agent must have one origin. | Name your public origin in the `Setup` as a browser writes it, from your configuration. Behind a proxy it is the origin that the person sees |
| `THREAD_NOT_YOURS` | 403 | The request names a thread of another person. The page was opened under another sign-in: the person has to load it again. | The same after a server that kept its threads in memory was started again. The person loads the page again, and a store that outlives the server spares them that |

### Not now

| Code | Status | What it means | What to do |
|---|---|---|---|
| `THREAD_BUSY` | 409 | Another run is open on this thread. Try again in a moment. | Nothing: `conversation` gives `busy`, and a page that opens waits and asks again. The browser writes a red 409 into its console each time, every few seconds, and that is normal. By hand, ask again and wait longer each time, up to five seconds |
| `THREAD_CHANGED` | 409 | Another run changed the thread in the meantime. Try again. | The outcome is `failed`, and nothing of the request was done. The person reads `The assistant did not get that. Try again.`, with the button that loads the page again, and sends it again. A page that opens begins again by itself, and has `behind` after the fifth time: then it has to be loaded again |
| `TOO_MANY_REQUESTS` | 429 | The person made more requests than the server takes in a minute. | The answer says when the next one is taken, in `Retry-After`, and `tellPerson` reads it out. The endpoint sets how many a person may make |
| `TOO_MANY_RUNS` | 429 | The person has as many runs open as the server allows. An answer counts as open until the page has read it to its end. | Wait for one of them to end. A page that is written by hand reads every answer to its end, or cancels it. [What it may cost](security.md#what-it-may-cost) has the limits |
| `BUDGET_SPENT` | 429 | The person has used what the server allows for now. | The budget of the endpoint is yours to set: [What it may cost](security.md#what-it-may-cost) |

### A page of another release, and a thread that cannot be read

| Code | Status | What it means | What to do |
|---|---|---|---|
| `A2UI_CATALOG_MISMATCH` | 422 | The server has none of the page's catalogs. After a release the person has to load the page again. | Nothing on the server. A server that holds a conversation says the same to a page with another version of one of your catalogs: [An older page and a newer server](components.md#an-older-page-and-a-newer-server) |
| `STATE_UNREADABLE` | 500 | The thread holds a state that this release of the application cannot read. The server took nothing, so nothing was saved over it. | Give every member that is new in `State` a default, so that a state of the release before still reads. Your log has what could not be read |
| `STORE_FAILED` | 503 | The server could not read or write the thread. | Look at your `ThreadStore`, and at the database under it. Your log has its error |

### An answer to a question

| Code | Status | What it means | What to do |
|---|---|---|---|
| `INTERRUPT_ANSWERED` | 409 | The question was answered already, and with another answer. | The form goes, and the person reads that the question is not open any more. By hand, send what waited behind the question again without the answers |
| `INTERRUPT_NOT_PENDING` | 409 | The server has no such question open. Another tab may have answered it. | The same |
| `INTERRUPT_EXPIRED` | 409 | The time for the answer is over. The question can still be cancelled. | The form leaves only the button that sends a no. Give a question more time with `expires_at`, or none |
| `INTERRUPT_UNCOVERED` | 409 | The agent waits for an answer to each of its questions, and this request leaves one out. | Answer every question that is open in one request. `askPerson` and `resume` do |
| `INTERRUPT_REPEATED` | 409 | One question is answered twice in the request. | One entry for each question |
| `INTERRUPT_STATUS` | 409 | An answer has a status that is neither "resolved" nor "cancelled". | Send `resolved` or `cancelled` |

### A state, and the result of a tool

| Code | Status | What it means | What to do |
|---|---|---|---|
| `STATE_REFUSED` | 422 | The server does not take the state that the page sent. | With `Conversation` a page sends no state. By hand, allow the state in the trust policy of the endpoint, and check it |
| `TOOL_RESULT_REFUSED` | 409 | The server does not wait for the result of this tool call. | A result is taken once, for a call that the server made on this thread |
| `TOOL_RESULT_INVALID` | 422 | The result of the tool call is not what the agent asked for. | Return from the tool of the page what the server says a result has to read as: [A tool of the page](questions.md#a-tool-of-the-page) |

### The request itself

A page of the packages does not cause these. They are for a client of your own, and for a proxy in between.

| Code | Status | What it means | What to do |
|---|---|---|---|
| `BODY_TOO_LARGE` | 413 | The request is larger than the server takes. The history is the server's, so the page need not send all of it. | Send the latest messages alone: what the person said last and all that follows it. A tool of the page returns an address or a part in place of a whole file |
| `TOO_COMPLEX` | 400 | The request nests too deep, or holds too many values. | Send less, or flatter |
| `BODY_TOO_SLOW` | 408 | The request took longer to arrive than the server waits. | Look at the connection, and at what a proxy buffers |
| `BODY_UNREADABLE` | 400 | The connection broke before the whole request was there. | The same |
| `METHOD_NOT_ALLOWED` | 405 | A run is asked for with POST, and this request had another method. | Send a POST |
| `NOT_JSON` | 415 | The content type of the request is not application/json. | Send `Content-Type: application/json` |
| `MALFORMED_JSON` | 400 | The body of the request is not JSON. | Send JSON |
| `INVALID_INPUT` | 422 | The server could not read the request. | Send what the standard calls a `RunAgentInput`. The message of the answer names the member |
| `RUN_ID_USED` | 409 | A run had this id before. Each request needs a new one. | Make a new `runId` for every request, also for one that is sent again |
| `MESSAGE_ID_USED` | 409 | Another message of the thread has this id. Each new message needs its own. | Make a new id for every message |

## A run that ends with an error

The run began, and the agent may have done a part of what was asked. The outcome on the page is `failed`, with the
code. The person reads `The assistant could not finish. Look at the page before you try again.`, and after
`STATE_NOT_KEPT` and `TOO_LARGE` the sentence that the row of each has. A code of your own agent stands here too:
whatever `reply` returns as an error ends the run with `REPLY_FAILED`, and the reason goes to your log and to no page.

| Code | What it means | What to do |
|---|---|---|
| `REPLY_FAILED` | The code of the agent gave an error. The server's log has the reason. | Read `failed` in your log. The same code says that the page lacks a catalog that the screen needs: the log then lists the catalogs that both sides have |
| `STATE_NOT_SHOWN` | The agent changed the state of the thread and did not show it, so it was not saved. The server's log says the same. | End every path of `reply` that changes `turn.state` with `turn.show().await?` |
| `STATE_NOT_KEPT` | The state does not read back from the JSON that it was written as, so it was not saved and nothing was sent | Give a member that is left out when it is empty a `default`, and keep numbers that are not finite out of the state. It comes as `failed` or as `refused`, as `TOO_LARGE` does, and the person reads `That cannot be done from this page right now.` |
| `TOO_LARGE` | The state, or a surface with all of its data, is larger than a page reads. The server kept what it had before. | Show fewer rows, and keep what is large in your database and not in the state. It comes as `failed` when `reply` passed the error of `turn.show()` on, and as `refused` when it went on after it. The person reads `That is more than fits here. Nothing was changed.` |
| `THREAD_NOT_SAVED` | The run ended, and the server did not keep it. | Look at your `ThreadStore`. The person may have seen an answer that the thread does not have |
| `RUN_TOO_LARGE` | The run would have sent more than a page reads of one response, so the server ended it. The page and the thread have what came until then. | Send less in one run: fewer rows, or a surface in place of many messages |
| `KEPT_TOO_LARGE` | The run kept more under one name than a thread keeps, so nothing of the run was saved. | Keep less with `Run::keep`: a name holds 400,000 values and 4,194,304 bytes of JSON. With a conversation the log has the name, under `REPLY_FAILED`. The page gets the thread as it is with its next request |
| `RUN_ABANDONED` | The code of the agent ended without closing the run. | A bug in the agent, or a panic. By hand, end every run with `finish` or `fail` |

## What the page says of a request

These three are on an outcome and come from no refusal.

| Code | What it means | What to do |
|---|---|---|
| `PRESS_REFUSED` | The person pressed a button that the thread does not offer any more, as on a tab that is older than its thread. The outcome is `refused` | Nothing: the page has been sent the screen as it is, and the person reads that the page was out of date. In `reply`, act only on what `turn.said()` and `turn.pressed(..)` give |
| `NOT_FINISHED` | The outcome is `done`, and an earlier answer never came to its end, as when its page was loaded again. What it had said so far stands there, and a surface that it began to write was taken away | Nothing: the person reads that an earlier answer was not finished, and asks again if they still need it |
| `TOOL_ROUNDS` | An agent called the tools of the page eight times in a row for one sentence, and the page stopped it. The outcome is `failed`, with no `outcome.result` | Have the agent end its run without a call once it has what it needs. The person is told to look at the page first: the agent may have acted |

### A page that cannot hold a conversation

`reportError`, and with it the console, has one line that begins with `conversation:`. A build for development says
the cause in words, and a page in production has its number alone, as `conversation: 2`. At 1 to 4 the person reads that
this cannot be used right now, and nothing is sent. Two causes give two lines.

| Number | What it means | What to do |
|---|---|---|
| 1 | `place` is no element | Call `conversation` when the element is on the page, and look at the selector |
| 2 | The place names no thread, and `threadId` is not given | `Conversations::serve` writes the thread into the place. Without it, pass `threadId` |
| 3 | `threadId` is not the thread that the server wrote into the place | Leave `threadId` out: the place has it |
| 4 | The place arrives drawn, and nothing takes over what the server drew | Pass `hydrate: hydrateWhenReady` of `@getforma/a2ui/adopt` |
| 5 | `tell` is no function | Pass one, such as `tellPerson(element)`. Until then the page works, and nobody is told what became of a request |

## A run that the page could not read

`result.failure.kind` of a run, and of an outcome that has a `result`. Only `http` and `network` say that the agent
did not get the request.

| Kind | What it means | What to do |
|---|---|---|
| `http` | The server answered with something else than an event stream. Its status and its code say why. | Find the code in the sections above |
| `network` | The request did not reach the server, or was not allowed to: the address must be on the page's own origin. | Serve the agent from the origin of the page. Without a network the person reads that, and that what they typed is still there |
| `timeout` | Nothing came for longer than the page waits. | `failure.limit` names which wait is over: `idleTimeoutMs`, 30 seconds with nothing, or `responseTimeoutMs`, five minutes for the whole answer. A server with `forma-ag-ui` sends a sign of life by itself, so after a silence look at a proxy that buffers. Work of more than five minutes belongs on a task of its own, and its result [into your records](conversation.md#a-lost-connection). `limits` sets both times |
| `limit` | The stream is larger than the page reads. "limit" names the cap, which createAgUiClient takes under limits. | Send less in one run, or raise the cap that it names. No cap can be removed |
| `malformed` | An event, or the request, is not what the standard describes. The message names the place. | A server with `forma-ag-ui` does not cause it. Look at a proxy that rewrites or buffers the stream |
| `protocol` | The events came in an order that the standard does not allow. "rule" names it, and the last event before the end is the one before the fault. | The same. By hand, open and close each message, step and tool call in its order |
| `run-error` | The agent sent RUN_ERROR. The message and the code are the agent's. | Find the code under [A run that ends with an error](#a-run-that-ends-with-an-error) |
| `internal` | Code of the page threw while the run was read. | A family or a hook of yours threw, or the file that runs the tools of the page did not come. `reportError` has what was thrown |

## Only in your log

`failed` of your `Conversation` hears these, and no page gets them. It also hears, with the reason, eight codes of
the sections above: `STORE_FAILED`, `STATE_UNREADABLE`, `TOO_LARGE`, `STATE_NOT_KEPT`, `PRESS_REFUSED`,
`STATE_NOT_SHOWN`, `REPLY_FAILED` and `A2UI_CATALOG_MISMATCH`.

| Code | What it means | What to do |
|---|---|---|
| `SCREEN_FAILED` | `screen` gave an error, or put a surface into a place that the page does not have. The page comes with its place empty, and its script asks for the screen | Read the reason. A place has to be one of `places` in your `Setup` |
| `NOT_DRAWN` | The screen could not be written into the first HTML: a surface with a mistake in it, one that is larger than a document may hold, a handler that set another language than `locale`, or too many pages that are drawn at once. The page is sent without it and asks for the screen | Read the reason. Let `serve` set the language, and show fewer rows: [When the screen cannot be drawn](first-response.md#when-the-screen-cannot-be-drawn) |
| `NOT_ENTERED` | `turn.entered.set` named a surface that the screen does not make, or one that does not return its data. What was set does not reach the field | Build that surface with `send_data_model()`, and name one that `screen` makes |

Why a press was not taken is one of five codes. `turn.refused()` has it, the reason of `PRESS_REFUSED` in your log
names it, and so does [the record](questions.md#the-record-who-approved-what). The page gets `PRESS_REFUSED` alone.

| Code | What it means | What to do |
|---|---|---|
| `ACTION_NOT_ISSUED` | The server never sent a component with this action, or has replaced it since. | Nothing: the page was older than the thread, and has been sent the screen as it is |
| `ACTION_REPEATED` | The server took this press before. | Nothing: the first one counted |
| `ACTION_CONTEXT` | The context of the action has not the entries that its component names. | A page of the packages sends what the component names. Look at what sent the request |
| `ACTION_MALFORMED` | What the page sent for a press is not what the standard describes. | The same |
| `ACTION_CATALOG_NOT_FOUND` | The server does not have the catalog of the component that was pressed. | Name the catalog in `catalogs` of the server |

## A message that the page refuses

The page checks every message of A2UI before it draws, and the server checks the same before it sends. So a page
sees these when an agent writes messages that no check of the server saw, and a model kit sends them back to the
model. They are the report codes of the standard, and `onReport` of the processor, the inspector and a test with
`drawSurface` have them with the place in the message.

| Code | What it means | What to do |
|---|---|---|
| `VALIDATION_FAILED` | The agent sent something that the standard or the catalog does not allow at this place. The message was not applied. Compare the value there with what the catalog asks for. | The place names the setting, such as `/components/0/colour`. Look for it in your agent |
| `UNKNOWN_COMPONENT_TYPE` | The catalog has no component of this type, so nothing is drawn in its place. | Write the name as the catalog has it, and name the catalog of a component that is not of the surface's own, with `@catalogId` |
| `CATALOG_NOT_FOUND` | The page was not built with the catalog that the message names. Compare its id with the ids that the page has. | Name the catalog in the three places: the server, the build and the script of the page |
| `CATALOG_ERROR` | The page could not read one of its own catalogs. | Look at the catalog that the page was given. One of your own comes from its `generated` folder, as the build wrote it |
| `INTEGRITY_ERROR` | The message does not fit what is on the page: a surface or a component that is not there, is there twice, or was named and never sent. | Send `createSurface` once and first, give every component one id, and send every component that another one names |
| `UNALLOWED_PARENT` | The catalog does not allow this component inside the one that names it. | Put the component where `allowedParents` of its declaration says |
| `UNALLOWED_CHILD` | The catalog does not allow this child here. | The same, for `allowedChildren` |
| `CYCLIC_REFERENCE` | A component is inside itself, so it is not drawn there again. | Take the id out of its own children |
| `DATA_ERROR` | A path into the data cannot be read or written. | Mind the slash: `/draft` begins at the top of the data, and `name` is read from the row that the component stands in |
| `EXPRESSION_ERROR` | A template with ${...} cannot be read. | Close every `${` with a `}`, and write `\${` for one that is meant as text |
| `INVALID_FUNCTION_CALL` | A function was called with arguments that the catalog does not allow, or where it may not be called. | Give the function the arguments that the catalog names |
| `UNKNOWN_FUNCTION` | No catalog of the page has a function of that name. | The Basic Catalog has 14. One of your own is declared in your catalog |
| `INVALID_ACTION` | What a component does when it is pressed cannot be sent. | Give the button an `event` with a name, or a function that the catalog has |
| `INVALID_RESERVED_KEY` | A name that starts with "@" is one that the standard does not have. | Write `@path`, `@catalogId`, `@accessibility` and `@metadata` as they are, and give no setting of your own such a name |
| `RECURSION_LIMIT_EXCEEDED` | Something is larger or deeper than a surface may be, so it was not drawn, or not applied. | Show fewer rows, and nest less deep |
| `EXECUTION_ERROR` | Code of the page threw: a component, a function of a catalog, or a listener. What it threw is under "detail". | Read what it threw, in the inspector. Register `onError` of `@getforma/core` for what a component throws later |

A pattern that could take a browser very long is refused before anything is matched. The report is an
`EXPRESSION_ERROR`, and its reason is one of these words. No field is held to such a pattern.

| Code | What it means | What to do |
|---|---|---|
| `PATTERN_TOO_LONG` | The pattern is refused: it is longer than 256 characters | Write a shorter pattern, or check the value in `reply` |
| `UNSUPPORTED_SYNTAX` | The pattern is refused: it is not in the dialect of A2UI, which has no back-reference, no lookbehind, no lookahead inside a lookahead, no named group, no `\p` and no flag | Write it without those |
| `NESTED_QUANTIFIER` | The pattern is refused: it repeats a part that holds a repeat or can match nothing | Repeat a plain part: `[a-z]+` in place of `([a-z]+)*` |
| `OVERLAPPING_ALTERNATION` | The pattern is refused: it repeats a choice where two branches can start with the same character | Let the branches of a choice begin with different characters |
| `ADJACENT_OVERLAP` | The pattern is refused: two repeats after each other can take the same characters, or it has to go back too often | Put something between the two repeats that neither of them can take |
| `INVALID_EMAIL` | The value of a field that a rule holds to `email` is no address. The code is in what the function gives back | Nothing. It is the result of a rule, and the person reads the sentence of the field |

## A warning of the reader

The client leaves out what it cannot use, goes on, and says so: in the inspector, and in `store.warnings()` after
the request. They point at a family that the page did not name, at another server than `forma-ag-ui`, or at a proxy
in between.

| Warning | What it means |
|---|---|
| `unreduced-event` | No event family of the page reads this event, so it had no effect. Add its family to createAgUiClient, or read it in onEvent. |
| `patch-not-applied` | A change did not fit what the page holds, so the page has another state than the agent. The next run should send all of it. |
| `stripped` | A member that the standard does not have was removed from an event. |
| `dropped-event` | An event of a type that this version does not know was left out. |
| `newer-version` | The agent speaks a newer version of AG-UI. What is new in it was left out. |
| `unreadable-version` | The agent names a version of AG-UI that cannot be read. |
| `not-an-activity` | An event changes an activity that the page does not have. |
| `not-a-text-message` | An event adds text to a message that is no text message. |
| `not-an-assistant-message` | A tool call names a message that is not the agent's. |
| `metadata-too-deep` | Metadata nests too deep and was left out. |
| `metadata-not-placed` | Metadata belongs to nothing that the page has. |
| `reopened-otherwise` | A tool call came again with another name or another message. |
| `tool-call-not-kept` | Arguments came for a tool call that the page does not have. |
| `content-too-deep` | The result of a tool nests too deep. |
| `result-without-a-call` | A result came for a tool call that the page does not have. |
| `already-answered` | The tool call has a result already. |
| `not-the-result-of` | A message with the id of the result is something else. |

## A code that is not here

A code that no row has is your own: what `turn.refuse("LIST_FULL")` said, the code of an error of your agent, or one
of your sign-in. Give each of them a sentence in `codes` of `tellPerson`, or the person reads only that it was not
done.

## Where to go from here

- [What became of it: the outcomes](conversation.md#what-became-of-it-the-outcomes) has the sentence that a person
  reads for each outcome, and whether a button stands with it.
- [Testing](testing.md#the-inspector) has the inspector, which shows a code with the message and the place.
- [Security](security.md) says which of the refusals protect you, and what is still yours.
- [The index](README.md#the-guides) lists the guides.
