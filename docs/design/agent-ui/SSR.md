# Server-rendered surfaces: what the first HTML holds, and how the page takes it over

FORMA-507, for whoever builds FORMA-508 to FORMA-513 and for whoever decides at gate G5.
The modules are in [ARCHITECTURE.md](ARCHITECTURE.md), sections 5, 8 and 10. This file holds their exports for P5, and the rules that the server and the page must both follow.

Neither standard says anything about HTML from a server, and no official A2UI renderer writes any. So almost every rule here is ours. Each rule carries a mark:

| Mark | Whose rule |
|---|---|
| S | The standards' own text or suites, under `spec/vendor/` |
| C | A Forma contract that exists: strict adoption in `@getforma/core`, the walker and its value rules ([parity-rules.md](../../parity-rules.md)), the response of `forma-server` |
| F | Ours, decided here |

Numbers have two sources. *Spike*: the scratch code of FORMA-463, one surface of 33 elements. *Measured*: a prototype of `./adopt` over the kernel of this branch, on 2026-12-24 in Chrome 159, under a strict policy with Trusted Types. Neither is merged. Section 8 has both measured again with the parts as built, on their own and in the example.

## 1. The decision

**A served surface is a full paint that arrives in the document.** (F)

1. The server writes the surface as HTML, and beside it the one message that paints it. The page applies the message, takes the nodes over, and goes on as after any full paint in a run that finished ([BRIDGE.md](BRIDGE.md) 2.3 and 2.7).
2. **The first HTML is the page's own tree at one moment**: the served state, drawn while `RenderContext.adopting()` is true. Whatever the page cannot know or compute at that moment is left out on both sides, and comes when the page has taken over. (F)
3. **The page's tree is the judge.** Core adopts a tree whole and without one write, or refuses it (C). It does not judge three things: an attribute that the page does not describe, rows of a list that stand in another order than the page's, and rows that all lack their keys. The gate of FORMA-513 holds those. On any refusal the page mounts its own drawing in place of the server's. So a person never keeps a screen that the page would not have drawn itself.
4. Server rendering is chosen page by page. A page that does not import `@getforma/a2ui/adopt` pays nothing for it.

**Cost if wrong.** All of it sits behind one entry of the package and the Cargo features `ssr` and `server`. Without them a page draws from the stream, as before.

## 2. What the first HTML holds

```html
<section class="a2ui-surface" data-a2ui-surface="orders" aria-label="Assistant">
  <p class="a2ui-surface-label">Assistant</p>
  <div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;"><!--f:l0--><div data-forma-key="Card:root" data-a2ui-id="root">…</div><!--/f:l0--></div>
  <script type="application/json">{"v":1,"messages":[…],…}</script>
</section>
```

| What | In the first HTML | Whose | Cost if wrong |
|---|---|---|---|
| The frame and its label | The three elements that `renderer/mount.ts` makes, written by `ssr.rs`. The label is the server's setting. A page with another `label` writes its own: one text and one attribute | F, AS-12 | Another label for a moment. The same for a surface with a label of its own (`Options::label_of`, `labelOf`) that only one of the two sides knows (FORMA-629) |
| A component that is drawn | Its one element, from its compiled view, written by the walker under the seven value rules. On it: `data-forma-key` with the kernel's key (D14), and `data-a2ui-id` | C for the HTML, F for the key | A refusal: the page mounts |
| A text that an agent wrote as Markdown (FORMA-622) | What the page draws for it (D60 in [ARCHITECTURE.md](ARCHITECTURE.md)). Words alone, which the reader makes one paragraph of: that paragraph's words as one text between the markers of its place, as the view writes any text. Anything else: the elements as they stand, `<h2>Your order has shipped</h2>`, with no marker, in the place of the text. In a component whose children take no block, such as a Button, the words of each block on a line of their own, with their emphasis and code. The notes of the Basic Catalog say that its Text is read so (`markdown`), a declaration says which components take no block (`phrasing`), and the reader is the page's, line for line: `src/markdown.rs`, held to `basic/markdown.ts` by `spec/agent-ui/corpus/markdown` and by random texts. The page describes each element and each text to core while it takes over, and goes on from those nodes when the text grows | F | A page that draws a text otherwise refuses the frame and draws the surface itself. A page with `plainText` does so for every text with a sign, unless its server says `Views::plain("Text")` |
| An empty text | Nothing, between the two markers of its place. Where the walker writes a page it puts U+200B there. That would take the room of a line, and the stylesheet hides an error or a hint that is `:empty`. The page puts a text node there before core looks (D50 in [ARCHITECTURE.md](ARCHITECTURE.md)) | F | A surface that looks otherwise than the page draws it, or a refusal |
| A child position | A keyed list: `<!--f:l0-->`, the rows, `<!--/f:l0-->`. Adoption matches a marker by kind and place, never by number (C, spike), so `0` is right everywhere | C | |
| A template | One row for each item the list holds when the page is written. Its key ends in `:<path>/<index>`, or in the value of the key hint | F | |
| Pending, unknown type, cyclic, too deep | Cannot occur. The server draws only what `Surface::paint` takes: every strict rule, and whole (AS-3). A component that nothing names is a mistake in a surface that the application builds. In one that is made of messages an update may have left it behind, so there it is let through, and is not in the HTML. A surface that is still being written is not served, and the page gets it by the stream. Neither is one of more than 12 levels of components, where the page draws 51: each level takes stack of the thread that answers (D46) | F | A page that waits for what could have been drawn |
| Failed | Cannot occur on the server: a view computes nothing. A walk that passes a limit refuses the whole surface. A component that throws in the page while it takes over makes core refuse, and the mounted tree has its `a2ui:failed` row | F | |
| A component with no view (`browserOnly`) | An empty `<div hidden>` with the mark and the key `~<key>`. The page draws the same row while `adopting()`, and the component afterwards: one element replaced (spike) | F | A hole until the page runs |
| A replaced `impl` (`createBasicCatalog`) | The generated view, as [DEFINITION.md](DEFINITION.md) section 9 says, with the notes of its declaration. The `impl` describes the same while `adopting()`, and draws its own afterwards. The Text of the Basic Catalog is such an `impl`, and what it describes is the row above | F | An `impl` that describes something else: a refusal, and the page mounts |
| State, `keyIn`, `when` | A state has its first value. The two rules are computed from `server.json`. So the first tab is open, and only its panel is in the tree (S, `tabs_switch_content`). A Modal is closed | S, F | |
| An `inPage` value | Its `first` value, or for `missing` the sentence of the row "Checks". An Icon has no path and a DateTimeInput is empty until the page runs ([DEFINITION.md](DEFINITION.md) sections 8 and 9). **An Image has no description until then**: the server writes `alt=""`, which tells a screen reader that the picture means nothing | F | Those two appear late. With scripts off, a person who does not see the page is not told of a picture. What it says has to stand in a text too |
| `weight` | `style="flex-grow: 2;"` on the instance's element, in the text a browser gives that style. Only for a number of at most six decimals that is not negative and has no exponent. Any other is left to the page | F | See below |
| `@accessibility` | The attributes of the table in D33 of [ARCHITECTURE.md](ARCHITECTURE.md), held to the rows of `packages/a2ui/tests/fixtures/accessibility.json`: `rows` for the table, `sent` for what an agent may send. A text is trimmed, an empty one is none, and a number is its text. **A label that says the same as the frame's is not written**, whatever its case, its width and its signs, because the page does not take away what a server should not have written. `live` and `hidden` go on the component's element, `label` and `description` on the element with `data-control` in its own markup, if there is one. A server only adds attributes, and only where the view itself writes none of that name: one that stands in the view comes first in the HTML, where a browser keeps it, and one that the view binds is compared by the page that takes over. So the `alt` of a picture stays the view's. A label that is not ASCII, or beside a frame whose label is not, is left to the page as well: to tell whether it says the same as the frame takes the tables of Unicode, which the crate does not have (D46 in [ARCHITECTURE.md](ARCHITECTURE.md)). Where a row takes one away, the page does it: then it also joins the error of a field to the description, and reads the words on a control that a label leaves out | F | A second writer of one small table, held by G5 |
| DOM ids | `domId`: the prefix `a2ui-<surfaceId>`, then the way from the root, each part as `encodeURIComponent` writes it. A served surface always has that prefix. Where the way has more than 1,024 characters the page puts a number, which depends on the order of drawing, so `render` refuses such a surface | F | |
| Checks | `invalid`, `error` and `hint`, as the page computes them at its first draw. A Button that a check holds is off in the first HTML, with its reason. **No field is marked as wrong, and an empty one has the sentence of the first check that fails** (FORMA-681, D89 in [ARCHITECTURE.md](ARCHITECTURE.md)). It is the line that is read with the field and never by itself, and the first value of `quiet` ([DEFINITION.md](DEFINITION.md) section 8). A value that is late (section 3) counts as nothing until the page has it. Then the page says the sentence as of a value, in the line of an error. The sentence under a field that holds something is the page's: how it is said depends on what the person has done in it, so `wrong`, `problem` and `advice` begin with nothing | S for what a check is, F | The sentence of a value that came wrong comes when the script runs, and what stands under it moves down by a line |
| Focus | None is set. Focus that a person gives a field before the page takes over stays, with its caret (measured) | C | |
| Left out | Handlers. Fallbacks and status placeholders (FORMA-497), which are the application's code. The package's own words, whose places are hidden or closed at first: the page writes them. Whatever a late function gives (section 3) | F | |
| Not served at all | Markup from an agent, and components that an agent defines. A surface holds only components of a catalog that was loaded at startup. Untrusted markup has its own route: FORMA-239, FORMA-240 and FORMA-241. A response that is sent in parts, so that a surface could follow the page, is FORMA-226. Today a response is complete when it leaves (C) | C, F | |

**`weight` is written, for the Basic Catalog and Forma Data, which changes the earlier plan.** The plan was that the server leaves it out. Then every Row with weights changes its proportions when the page takes over, and G5 could not say "the same DOM". Core takes an attribute on a served element that the page's tree does not describe (measured: 139 of 139 nodes kept, no write). It is a number and never an agent's string, so AS-12 holds. A page whose policy forbids style attributes ignores it, and sets the property when it takes over.

With scripts off, the surface can be read, but for the description of a picture. It cannot be used: a button does nothing, and a field keeps what is typed to itself.

Where the parser does not leave a `div` in its place, a child position cannot be served: core refuses and the page mounts. The parser looks at every element around the place, not only at the parent: a `div` in a `span` in a `p` is moved too. So `Views` looks at all of them, and refuses at startup a view whose module shows a child position inside one of these, at any depth (tried in Chrome 159, Firefox 157 and WebKit 27.2):

| Inside | Unless one of these stands between |
|---|---|
| `p` | `button`, `object`, `td`, `th`, `caption`, or one of the next row |
| `svg`, `math` | Where HTML begins again: `foreignObject`, `desc` and the `title` of an `svg`; `mi`, `mo`, `mn`, `ms` and `mtext`; `annotation-xml` with an HTML `encoding` |
| `table` | `td`, `th`, `caption` |
| `textarea`, the `title` of HTML, and `select`, where older browsers drop the `div` | None |

A `button` or a `span` moves nothing by itself: HTML's rules for authors allow no `div` there, but the parser keeps it. The compiler refuses the same fault in a view's own markup (BUILD-618, and its rule for `p` is this one), but it cannot see what will stand in a child position. What only the agent's arrangement brings about, such as a Button inside a Button, cannot be seen at startup. The parser takes the two apart, and the page mounts.

### Values the server cannot know

| Value | Rule | Whose |
|---|---|---|
| The language | The page's `locale` option, else the document's `lang`. The server draws with one language and writes it in the block. FORMA-512 writes the same in `<html lang>`, which `forma-server` fixes to `en` today | F |
| The time zone | The server's `Options::time_zone`, which it writes in the block. A page that names no `timeZone` takes it, for that surface and for those that come later (FORMA-639). Without one on either side, a date is shown as it is written (S) | S, F |
| The direction of the text | The application's. No language sets it: without a word of the application an Arabic surface has `lang="ar"` and stands at the left. `RenderCtx::with_dir("rtl")` of `forma-server` writes `<html dir>` (FORMA-596). For a part of a page write `dir` on an element around the place. The surface follows either, on the server and in the page | F |
| The clock | Nothing that is drawn reads it. Only the `timestamp` of an action does | F |
| Where media may come from | `mediaOrigins`. A browser loads an image while it reads the HTML, before any code of the page runs. So the server's list is the only check at that time, and it has no default (AS-11). The page's list starts as its own origin, so a server whose page sets none names the application's public origin. A complete address is written only in a form that every browser reads as it stands: printable ASCII, a host of letters, digits, hyphens and dots that is no number, a path without `.` and `..` parts. A relative address continues the address of the page, which the application gives as `Page::address`. Without it a relative address is left out. What the server leaves out for the form of the address, such as `/shop/../a.png`, the page leaves out too while it takes over. If its own list allows the address, it writes it afterwards (D50 in [ARCHITECTURE.md](ARCHITECTURE.md)) | F |
| The browser's own language data | Cannot be known. Section 3 | F |
| The size of the window | Nothing in the tree reads it. Layout is CSS | F |

The page compares the language, the time zone and the media list with its own: the first two as text, the lists as sets of texts, so order and repeats do not matter. If one differs it does not adopt, and mounts its own drawing. A time zone that only one side names is no difference: a page that names none takes the server's (FORMA-639).

**The words of a page in another language (FORMA-652).** A server writes two sentences by itself, where a rule did not pass and the agent gave none: what the function `email` says of a text that is no address, and what stands at a rule that could not be worked out. `Views::messages` takes the application's words for them, as the text of the JSON file that the page gives as `messages`, and `Options::messages` of a conversation hands it to the views of every catalog. They are no setting of the block: a page with other words than its server finds another text where it draws its own, which is the refusal `html` of section 4.2, as for a Text that only one side reads as Markdown. Every other sentence of the package is the page's alone: what holds it is empty, hidden or closed in the first HTML.

## 3. Where the values come from (FORMA-508)

| Step | Rule | Whose |
|---|---|---|
| A binding | `@path`, relative paths and `@index`, as `engine/dynamic.ts` resolves them | S |
| The type | Every resolved value is brought to its declared type before a view gets it: the table of [DEFINITION.md](DEFINITION.md) section 7. A row that is no object, has no key or repeats one is left out | S for the conversions, F for what is absent |
| The text of a value | A number as ECMAScript prints it (rule 2). An object as compact JSON with its keys in the order of `JSON.stringify`: whole numbers first, ascending. The spike's page was refused for this | C |
| A function | Computed or late, by the table below | F |

| Functions | On the server | Why |
|---|---|---|
| `required`, `length`, `numeric`, `email`, `and`, `or`, `not`, `formatString` | Computed | The answer depends on the arguments alone |
| `regex` | Computed, by a port of the match in `basic/regex.ts`, over what `src/regex.rs` reads. No class of the dialect needs a table of Unicode: `\w`, `\d` and `\s` are fixed sets, and there is no `\p` and no flag. If the shared corpus cannot hold it on three browsers (FORMA-534), it becomes late. A page reads a pattern with a file that it loads later, and has to have it before it takes over (4.2) | The one at risk |
| `formatNumber`, `formatCurrency`, `formatDate`, `pluralize` | **Late** | They ask `Intl`, and its answer depends on the language data of each browser. A page reads the pattern of a date with a file that it loads with its first date (D60), and `hydrateWhenReady` waits for that one too, so the date stands there in the turn of the takeover |
| A function of an application's own catalog | **Late** | It is JavaScript |
| `openUrl` | Fails on both sides while drawing: it needs a gesture (S) | |

**A late function gives nothing until the page has taken over.** (F) A binding is a call with its arguments. One that reaches a late function stands for `null`, on the server and in the page while `adopting()` is true, and makes no report. A check rule that reaches one is passed over. **A call is late as soon as its catalog is found to have the function, before its arguments are looked at** (D40). A call that nobody may make while a surface is drawn, such as `openUrl`, fails instead. Only functions of the Basic Catalog are computed: one of the same name in another catalog is late. When the page has taken over, each such binding is computed: one write of a text or an attribute for each.

- The block names the functions that were computed. So a server that learns one more needs no new version of the page, and a function that cannot be held to the browser is taken off the list.
- **Cost.** A figure or a date that goes through one of the four is blank in the first HTML, and the page shifts when it comes. An application that wants it there writes the formatted text into the data, in its own code and language.
- The other way is choice B in section 9.

### How much work a drawing may ask for

A few hundred bytes can ask for minutes: a template whose every row reads one large text ([SECURITY.md](SECURITY.md) section 6). In a browser that costs one person's tab. On a server it costs everyone, at each load. So the evaluator holds the page's caps, and `render` holds the sum. (F)

| Cap | Number | Counted | Past it |
|---|---|---|---|
| Of one binding, or of one check rule: calls and pattern work, nesting, the template it reads, the text it writes | 1,000; 100; 10,000; 100,000 | As `engine/dynamic.ts` does, with everything inside it included | The binding is `null`, or the rule has failed, on both sides: it depends on that binding alone |
| **Of one drawing**: characters that functions work on | 10,000,000 | As the page does (`Budget.input`): across all bindings and all check rules | `render` refuses the surface |
| Of one drawing: characters of text that properties hand to views, or that calls make on the way there | 10,000,000 | As the page does (`MAX_TEXT`), which gives back what a call made once its property is handed on. Here it stays counted. An entry of a list and a failed rule are one at least | The same |
| Of one drawing: rows that the lists in settings hold | 10,000 | As the page does (`MAX_ROWS`), which leaves out what does not fit | The same |
| Of one drawing: JSON values that are resolved, brought to a type or judged as a rule | 1,000,000 | As the page does (`Budget.values`, FORMA-565), which leaves out one text that is brought to its type: there are no more of those than settings. Each value counts 1, a step of pattern work 10, a formatter or a pattern that is made and kept 50, and each member of a check result that the standard does not name 1. Only the server counts more for what the table after this one names | The same |
| Of one DOM id: characters of the way from the root | 1,024 | As the page does (`MAX_PATH`, FORMA-565), which goes on with a number | The same |
| Of one drawing: places in the data that are read | 100,000 | As the page counts what it listens to (`MAX_SUBSCRIPTIONS`): a path of up to four parts is one place, each two parts more one more, and so each 128 characters. The page counts a place once for a setting, and leaves out what comes after. Here every read counts, and the list of a template is one | The same |
| Of one surface: levels of components, the root included | 12 | Only here: the page draws 51 | The same |

Four things take a server time and count for nothing, or for less, in the page. So only the server adds to the values:

| What | Values more |
|---|---|
| A path | 1 for each 128 bytes |
| What a template writes | 1 for each 1,000 characters |
| What is read before it is known whether a call may be made: the names of its arguments, the entries of a list among them, and the names in the calls that stand there. A late call and one that fails cost nothing else | 1 for each 128 bytes of names, where each name, argument and entry is 8 more, and an `@index` in the offset of another 56 more: each one is read through several rows of the schema table |
| Work on a pattern | A quarter of it for each 1,024 characters of the value: a move goes over all of it |

- **Why the surface and not the binding.** The page gives `null` to whatever comes after its shared cap is spent. Which binding that is depends on the order of drawing, and two sides cannot be held to one order. A refused surface is not served. Its place stays empty, and the page starts like one that draws in the browser only: with a request of its own.
- **How it is held.** `render` makes one `Budget` for each surface, and every `Evaluation` borrows it. When it is spent, whatever is still asked for is `null` at once, and `render` returns `TooLarge`. Nothing of the surface is written to the response. The places that were read are counted in the `Budget` too, without a cap of its own, and `render` holds them to the page's number.
- A character is a UTF-16 code unit, as in `length` of a JavaScript string. An argument that reaches a late function costs the same on both sides, because both stop there.
- The page starts its own budget with the takeover, so what the server could draw, it can. The late bindings are computed in the same turn and share what is left, as they would in a page that only mounts.
- The two caps on characters let through a template of 9,000 rows with a thousand check rules in each, or with a list of a thousand numbers in each: nothing in them is text. That is what the last cap is for. The page holds the same number, and leaves out what comes after it where the server refuses the surface. The number is chosen: a surface of 10,000 components with ten settings each takes a tenth of it. The dearest drawings that we found to pass are in the table below. None takes a second, so the number stays.
- The cap on the HTML does not replace these. Work that ends in `true`, or in a text that no view writes, adds nothing to it.

**The dearest drawings.** A template repeats one component up to 9,999 times. Measured on 2026-12-24 in a release build on an Apple M-series that other work kept busy, the fastest of five: `cargo run --release -p forma-a2ui --features eval --example dearest_drawing`. The two rows with `@index` are the time of the thread alone, because the machine was busier then. The first pattern took 600 to 626 ms by that count.

| Each row has | Rows that pass | ms |
|---|---|---|
| Ten bindings of a short text, for comparison | 9,999, all | 12 |
| A call that fails before 1,155 `@index`, each 21 deep | 71 | 608 |
| The pattern `^.{0,1000}` on 1,000 characters | 9,718 | 591 |
| The pattern `^.{0,4094}` on 4,096 characters | 1,241 | 408 |
| A template of 31 `@index`, each 20 deep | 1,024 | 366 |
| The pattern `a{65536}` on 4,096 characters | 1,241 | 364 |
| The pattern `(?:a{1}\|b){4096}` on 4,096 characters | 346 | 304 |
| A hundred settings, each by a path of 1,000 characters | 1,250 | 294 |
| A late call with 94,000 arguments | 62 | 186 |
| The text of an object of 100,000 numbers | 24 | 159 |
| A thousand calls in one `and`, then a list of 180,000 booleans | 69 | 150 |
| A template that writes 100,000 characters too many | 9,615 | 148 |
| A thousand calls in one `and` | 239 | 134 |
| A template with 1,201 arguments in one call | 829 | 133 |
| Repeats eight deep around a `\b`, on 4,095 characters | 2,398 | 132 |
| A call that fails before one with 94,000 arguments | 98 | 123 |
| A thousand check rules | 500 | 40 |
| A list of 40,000 numbers | 24 | 9 |

## 4. How the page takes over (FORMA-511)

### 4.1 The block

One `<script type="application/json">`, a direct child of the frame, after the content. (F)

| Member | Holds | Used for |
|---|---|---|
| `v` | `1` | With any other number the page reads nothing else |
| `messages` | What draws the surface in a fresh renderer (S, [BRIDGE.md](BRIDGE.md) 2.3): one `createSurface` with its components and data, from `Surface::paint`. A component that an update left behind is among them, although nobody sees it: no message can delete one, so a page that was not loaded again still has it, and a later update may name it by its id alone. Without it that update would name a child that this page never got (FORMA-603) | The page's engine |
| `computed` | Names of functions of the Basic Catalog | Section 3 |
| `locale`, `timeZone`, `mediaOrigins` | What the server drew with. `timeZone` may be absent | Compared with the page's own. A time zone that only one side names is no difference: a page that names none takes the block's |
| `messageId`, `shows` | Only from `PageSurfaces::serve`: the activity the paint belongs to, and the run state it was drawn from. No `shows` when the server keeps the state to itself | `SurfaceBridge.served`; the state of the first request (4.4) |

| Question | Answer |
|---|---|
| How is it found? | A frame is a `section[data-a2ui-surface]` that is a direct child of the element the application gave for that surface id. A frame anywhere else is not looked at, and neither is a block that is no direct child of its frame. When `host` is a function, the page looks at every such `section` in the document, in order, and keeps those whose parent is `host(id)`, with the id that the frame names. The block is a direct child of the frame. Nothing an agent draws stands in either place: its components are inside the content element |
| How far is it trusted? | As far as a stream is (B2 in [SECURITY.md](SECURITY.md)). At most 1,048,576 bytes on both sides, the size of one event. The messages go through `processMessages`, with every check and cap. The three settings are only compared. `computed` can only make the page compute less at first, and a member that is no text is left out. `messageId` and `shows` are claims, which the server checks when they come back ([BRIDGE.md](BRIDGE.md) 4.1) |
| How many? | An engine holds 32 surfaces. It refuses the paint of a 33rd frame as it would in a stream, so that frame stays, inert (`messages`) |
| Why not the state block of the islands? | Its envelope is closed, and each entry is typed by a compiled props schema (C). A surface is open JSON that a catalog judges. So this is a second block, under the same rules: inert, bounded, `<` written as `\u003c` |

### 4.2 `hydrateSurfaces`

```ts
// adopt/surfaces.ts, exported from @getforma/a2ui/adopt only: `renderSurfaces` for a page that arrives drawn
export function hydrateSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Element | ((surfaceId: string) => Element | undefined),
  options?: Omit<MountOptions, 'idPrefix'>,    // the ids in the HTML are written: always a2ui-<surfaceId>
): { view(surfaceId: string): SurfaceView | undefined; readonly served: readonly Served[]; dispose(): void };
export interface Served {
  readonly surfaceId: string;
  readonly refusal?: 'repeated' | 'block' | 'version' | 'messages' | 'settings' | 'html';   // absent: every served node was kept
  readonly why?: string;                       // in a build for development, after a refusal or a tree that failed later: what happened and what to do, as the console was told (FORMA-639)
  readonly shows?: unknown;                    // the run state it was drawn from: there whenever the block could be read and names one, also after a refusal (4.4)
  readonly paint?: Paint;                      // there when the page now shows exactly what the server painted, and the block named an activity
}
export interface Paint { readonly messageId: string; readonly messages: readonly unknown[] }
// bridge/index.ts gains one member, and writes the shape of a paint out: it imports nothing of the renderer (D1). The application hands the paint over
interface SurfaceBridge { served(paint: Paint): void }             // a full paint that came in the document. Before the first input()
// engine/dynamic.ts gains one member
interface Evaluation { readonly computed?: ReadonlySet<string> }   // while it is set, every other function is late. A member is `<catalog id> <name>`: the block's names are of the Basic Catalog, and the same name in another catalog is late
```

An application calls it once for a processor, in place of `renderSurfaces`. For each served frame, in this order, before the page opens its first run:

1. An earlier frame of this call has the same surface id, whatever became of it: `repeated`. Else read the block. It cannot be read, or `v` is not 1: `block` or `version`.
2. Give `messages` to the processor in one call. It reports an error, as it does for a surface it already has (S): `messages`. A server judged the paint, so what its root does not reach is not reported at the end of the next run, as it is not on a page that was there when the update left it behind.
3. Where the page names no time zone, take the block's, for every surface of the processor. Compare the three settings with the surface's `environment` and the options: `settings`. A time zone that only the page names is no difference.
4. Take out what a person typed (4.4). Put a text node into the place of each empty text (section 2). Hand the kernel's tree to core's `hydrateIsland`, in a root of its own, with `adopting()` true. Core refuses: `html`.
5. Set `adopting()` false. Now late bindings are computed, and `inPage` values, components without a view, replaced `impl`s and fallbacks are drawn. Then the edits are typed again, and `renderer/focus.ts` is told where the person is: it goes by events, and those were before the page ran.
6. From here on it is `renderSurfaces`: a later surface is mounted, and a full paint puts a surface back where it stood.

**A page that draws again says why, in a build for development** (FORMA-639). After each refusal the console gets one warning for the frame, and `Served.why` has the same sentences: what happened, then what to do. For `settings` it names each setting that differs, with both values and where each side sets it. For `html` it has what core found where it expected something else, as far as core says it, and the two usual reasons: a script of another build than the server's views, and a script that changed the HTML before. The inspector shows the sentences at the surface, whose components it counts as built anew. A surface that was taken over and has to be drawn again later (4.3) has such a warning too, and `Served.why` without a `refusal`: something in it failed, the error that core wrote before says what, and the two usual reasons are a script that changed the HTML after the takeover and a component of the application's own. The sentences are `adopt/why.ts`, which `surfaces.ts` names only where `process.env.NODE_ENV` is not `production`, as the other words for a developer in this package are: a production bundle has none of them, and `packages/a2ui/e2e/drawn-again.spec.ts` reads one.

**A surface with a pattern needs one file first, and `hydrateWhenReady` waits for it.** (F) The server works out `regex`, so what it wrote hangs on the answer: a Button that the rule holds back is written held back, with the reason. A page reads a pattern with a file of its own, which it loads with its first pattern (D57 in [ARCHITECTURE.md](ARCHITECTURE.md)). Until that is there the call is late, the page describes something else, and core refuses the HTML. So `./adopt` has a second function, and it is the one that an application calls:

```ts
// The same arguments, and the same answer when it settles
export function hydrateWhenReady(processor, host, options?): Promise<ReturnType<typeof hydrateSurfaces>>;

const surfaces = await hydrateWhenReady(processor, place, { label: 'Assistant' });
```

It looks through the messages in the blocks for each function of the page's catalogs that has a file of its own (`FunctionEntry.load`), asks for those files, waits until each is there or is given up, and calls `hydrateSurfaces`. It finds a call as `@call` and inside a template, by the one rule that the engine has for a message (`loadCalled` in `engine/check.ts`). A message that nests deeper than the engine takes is not looked through: its frame is refused (`messages`), and the others are taken over.

| | |
|---|---|
| What it costs | The takeover waits for one request, of 2,823 bytes gzip: 170 ms at 150 ms for each request, and about 590 ms on what Chrome calls "Slow 4G" (section 9.3 there). Until then the page is the server's: it can be read and typed in, what is typed is kept, and a press is lost, as it is before any takeover (4.4). A page without a pattern asks for nothing, and its surfaces are taken over in the same turn |
| All surfaces of the call wait | Also one without a pattern. |
| `hydrateSurfaces` alone | For a page whose surfaces never have a pattern, and for a caller that needs the answer at once. While the file is not there a surface with a pattern is refused with `html`: the page draws it itself and shows the same once the rule is known. What a person typed before is lost, and a button that the rule leaves free is held back for that time. Core's `FORMA_E_HYDRATE_VALUE` on the console does not name this cause |
| The file does not come | `load` gives up after ten seconds at the latest, and never rejects. The page then takes over a rule that could not run. It says the rule's own sentence, which is what the server wrote if the rule had failed there |
| A build without `codeSplitting` | The file is part of the page's script, and is there one turn after it was asked for. The wait costs nothing then, and is still needed |

Steps 1 to 3 run for every frame before any is taken over, so the engine holds all the paints when the first tree is described. Steps 4 and 5 then run for one surface after the other, in one task. Nothing that step 5 writes is announced: the page starts to listen for news when it is done (D33 in [ARCHITECTURE.md](ARCHITECTURE.md)).

### 4.3 When adoption refuses

| Refusal | Cause | What the person sees |
|---|---|---|
| `repeated` | Two frames with one surface id. The first one wins, because `view(id)` and the DOM ids can stand for one only. `PageSurfaces` and `renderSurfaces` never make two | The later frame is removed. The first is handled as if it were alone |
| `block`, `version` | No block, no JSON, too large, another `v` | The served surface stays and gets the attribute `inert`: it can be read and not used. When the surface arrives by the stream, it takes that frame's place |
| `messages` | The engine refused the paint: a catalog the page was not built with, or a surface that is already live | What the engine holds, mounted in the frame's place. If it holds nothing, as above. The bridge is not told, so the next request asks for a full paint |
| `settings` | Another language or media list, or a time zone where both sides name one and they differ | The page's own drawing in the frame's place, in the same task: nothing is painted in between |
| `html` | Core refused: a value, a key or a structure differs (`FORMA_E_HYDRATE_*`) | The same. Measured with a page one change behind its block: refused with no write, mounted, and the next message wrote one text |
| Later, while live | Something in the tree failed: a hand-written component described what core cannot adopt, or a script of the page took a marker away. Core then lets go of the whole tree | That surface is mounted again in its place, in the next microtask. Core tells the page's `onError` and not which tree it was, but an effect that `adopt/surfaces.ts` made inside the tree ends with it (D45 in [ARCHITECTURE.md](ARCHITECTURE.md)). A build for development names the surface in a warning (4.2) |

- A mount in place of adoption loses focus, caret, scroll and what was typed before it, in that surface. Nothing else.
- **An inert surface must be asked for.** Nothing else brings it: a person cannot press in it, and a page that arrived drawn has no reason to start a run. So when `served` has a refusal and `view(surfaceId)` gives nothing, the application asks for a paint, once for all of them: `input({ paint: true })` of the bridge, which is `forma.paint` ([BRIDGE.md](BRIDGE.md) 4.2). Every surface that the request does not name then comes whole.
- **The paint is of the state in the request, so the request carries the served one (4.4).** Without it, a server that leaves the state to the page draws the surface of an empty state. After `messages` the block has named the state. After `block` or `version` it has not. The paint is then right only if the server keeps the state itself, or if the page has the state from its store or from another served surface of the same thread.
- **As built (FORMA-512, D49 in [ARCHITECTURE.md](ARCHITECTURE.md)): the page asks for its thread first, and for a paint only if that brought no surface.** `input({ replay: true })` gives the state and every surface as the server has them ([BRIDGE.md](BRIDGE.md) 4.5), which is what a page without server drawing does when it opens. So it is right after `block` and `version` too, where the page has no state to send, and when the server could draw nothing and the place is empty. A thread that has had no run brings none, and then the paint of the state there is, which is the empty one, is the right one. Tried on the example with a block of another version and a list of two rows: a paint alone drew an empty list.
- In every other case, and on a page without an agent endpoint, the application offers the person to load the page again. It does not do so by itself: a stored script that stays old would load the page without end. `hydrateSurfaces` cannot do this, because it knows no bridge (D1). The example of FORMA-512 shows both.
- A refusal is in `served`, and core writes its code to the console. It is the page's own matter and never goes to the agent.
- **Whole or not at all** (C). Public adoption cannot rebuild one component, as FORMA-511 was filed. That needs a change to core's strict contract, and none is planned.

### 4.4 Fields, and a surface that goes on

| Case | Rule | Evidence |
|---|---|---|
| A person typed before the page took over | Core refuses a tree with an edited field that a binding reads (`FORMA_E_HYDRATE_INPUT_TARGET`). So, in three rounds over all fields of the frame: read every edit; set every edited field back to what the server wrote; and after adoption give each its value again, with an `input` and a `change` event, so the component's handler writes the data. For text, text areas, sliders, dates, checked boxes, radio buttons and selects. What a select was served with is read from a copy of it, which a browser makes without the person's choice. **Of a radio group only the button that the person chose is replayed.** Field by field in one round the choice is lost: setting the served button back unchecks the chosen one before it is read. **An edit is a value other than the one the browser makes of the server's.** A slider without a value stands in the middle, and one above its range at the end of it; a field of one line drops a line break; of several radio buttons that the server marked in one group the last is checked. Nobody chose any of these, so none is written into the data | Measured for text: 139 of 139 nodes kept, and the text, the focus and the caret are where they were. No change to core. Tested for each kind of field (`packages/a2ui/e2e/adoption.spec.ts`): the field is the node that the person used, and a radio group writes one choice |
| The person is in a field, or has scrolled a box | Both are kept, also across a later full paint, and when the agent takes the field away and brings it back. The page gets a `focusin` on the element that has the focus and a `scroll` on each one that is scrolled, after the edits are typed again | Tested with a person who does nothing more after the page took over |
| A composition is under way (an input method) | It is cut when the field is set back. The letters that it had stay in the field and in the data, as text. Lost: the composition itself, so the input method cannot turn those letters into another word any more, and the next key starts a new one | Tested in Chrome with `Input.imeSetComposition`. The browser fires no `compositionend` for it |
| A press before the page took over | Lost. The person presses again, as during a run ([BRIDGE.md](BRIDGE.md) 3.1) | The gap is 330 to 600 ms on the slow profile of section 8 |
| The first request of the page | It carries the served state as `state`: see below. It names no surface, because the page's store has no activity yet that a change could be made to (D45 in [ARCHITECTURE.md](ARCHITECTURE.md)). So the first run paints in full, and the bridge keeps the nodes by the last row. From the second request on the page names the surface | Tried with the example server of `forma-a2ui`, with milk and eggs served and a press that adds bread. With the state: all three, and a change of one row. With `forma.surface.shows` alone: bread, and the others are gone. `packages/a2ui/tests/bridge/served.test.ts` holds the first run and the second |
| The thread has more than the document shows: a run is open or was cut, or a question waits for an answer | The handler says so on the page, and the page asks for the thread once after the takeover, before it sends anything else: see below | `e2e/agent-ui/served.test.mjs`: a second tab and a reload in the middle of a run, and a question after a reload |
| The agent went on while the page loaded | The page shows the served state, and its first request says so. A server that has a later state draws the new surface from that one and the old surface from the request, and sends the later state and what changed since | [BRIDGE.md](BRIDGE.md) 4.1 |
| Events arrive before `hydrateSurfaces` ran | The processor has the surface already, so step 2 refuses and the live surface is mounted in the frame's place | By the rule |
| The first run brings a full paint all the same | The bridge keeps the live surface, under the keep rule of [BRIDGE.md](BRIDGE.md) 2.3, because `served` made it sure. The nodes stay | By the rule |

**The run state starts from the served one.** (F) A page that arrived drawn has an empty run store, and the store sends only what it holds. Where the page holds the state, the server builds the new surface from the request's `state`, and `forma.surface.shows` serves only to find the difference. So a first press without `state` would throw the served state away. Only the application knows both the takeover and the client, so it hands the state over:

```ts
const { served } = await hydrateWhenReady(processor, host);
const drawnFrom = served.find(({ shows }) => shows !== undefined)?.shows;   // one thread has one state, so any of its surfaces names it
for (const { paint } of served) if (paint) bridge.served(paint);
// for each run
const held = selectState(client.store);
await client.run({ ...(held === undefined && { state: drawnFrom }), ...request, ...await bridge.input(asks) }, bridge.hooks(client.store));   // a `state` in `request` wins
```

- **With each request until one has started a run**, and not with the first alone. The store adopts the state of a request at `RUN_STARTED`. A request that fails before that leaves the store empty, and the next one needs the state as much. After it the store sends what it holds, and `drawnFrom` is old.
- Until then `drawnFrom` is also what the surface was drawn from. A first request that is about another state, such as Undo, gives it to the bridge as `shows`.
- The state is a claim, like any state that a page sends. The server's policy judges it.
- **A server that keeps the state to itself gives `serve` no `shows`.** Its policy takes no state and refuses a request that has one. Nor can such a request say what the page shows, so that server paints in full, and the page keeps its nodes by the last row above.

**The document shows the last run that ended, and not all that the thread has.** (F) A run that is open is not in it, nor what is left of one that was cut, nor a question that the agent waits with. A page that took such a surface over looks ready. Its next press would send the old state and save over what the open run did, or would be answered with the question alone.

| Who | Does |
|---|---|
| The page handler | Marks the page when `thread.is_cut()` or `thread.interrupts()` is not empty: an attribute of the application's own, such as `data-behind` on its `main`. `Conversations::serve` writes `data-more` into the place, for more than these two: see below. **It saves nothing while the thread is cut**, because the open run could then not save its end. When the surface offers something that the thread has not recorded, the page leaves without it |
| The page | On that mark, after the takeover: `input({ replay: true })`, once, and again while the answer is `THREAD_BUSY` ([BRIDGE.md](BRIDGE.md) 4.5). The same for the `paint` after it. Until it has the answer it sends no press and no words, and says that it waits. The nodes stay, and after a refusal with a status from 400 to 499 the bridge is as sure of them as before ([BRIDGE.md](BRIDGE.md) 2.7). After any other failure before the first run it is told of the served paints again. |
| After the answer | The page has the state, the surfaces and the open questions of the thread. A run that was cut may have left half of a surface, so then it asks for a paint, unless a question is open |
| Without an answer: no agent, or another failure | The page has only the old state. It asks for no paint, which would send that state, and stays closed: it sends nothing and says that it has to be loaded again |

A page without the mark makes no request.

**Where the state is the server's, the document carries none, and the place carries the thread.** (F) `Conversations::serve` of `forma-a2ui` ([ARCHITECTURE.md](ARCHITECTURE.md) D55) writes the surfaces without `shows`, and after them one inert element into the conversation's own place:

```html
<template data-forma-thread="shopping.c1e2d79d7014b3baea2585a47034f633" data-label="Assistant" data-more></template>
```

| | |
|---|---|
| `data-forma-thread` | The id of the thread: the name that the page's handler gave it, and a digest over the owner and that name. The page sends it with each request, and the agent's route works the digest out again |
| `data-label` | The label that the server drew the frames with, so the page cannot have another. Those that `Options::label_of` gave to single surfaces are not in it: the page has `labelOf`, which it needs for the surfaces that come later too |
| `data-more` | The thread has more than the document shows: a run is open or was cut, a question waits, words were said, something that was entered into a surface and sent stands in the thread and not in the document (D92), a surface is on it that the screen does not make, such as one that a model wrote, or a surface of the screen could not be put into the document. Absent otherwise |
| The page, `conversation` of `@getforma/a2ui/conversation` | Takes the frames over (with `hydrate: hydrateWhenReady`, and nothing goes out before that is done), and on `data-more` asks for the thread, waits while a run is open, and then asks for the screen as it is: what the thread has of a surface is its last run's, and the data of the application may have moved on. While a question is open it asks for no screen. Meanwhile a press or a sentence is not sent, and the person is told |
| Without an answer | The page says that it may not show everything. It is not shut: the state is the server's, so its next press acts on the thread as it is, and the page is then sent all of it. A field that nobody touched takes nothing from what was typed there before the page was loaded ([BRIDGE.md](BRIDGE.md) 3.3) |
| The first request | Carries no state and names no run, so it is painted in full, and the bridge keeps the nodes |

A template element is inert: a browser parses what is in it and shows none of it. Both values are escaped as the walker escapes an attribute.

**What a person sees in each moment of a conversation, when the page is loaded again (FORMA-597).** (F) A reload, Back and a second tab of the same person are the same thing to the server: a document for the thread as it is. Back is no return to the old page, because the response is `no-store` and a browser keeps no copy of it. The assistant of [`examples/agent-ui/assistant`](../../../examples/agent-ui/assistant/README.md) asks before it acts, writes a second surface with `Turn::write`, and takes long, and each cell below is held in Chromium by `e2e/agent-ui/examples.test.mjs`.

| The moment | After a reload or Back in the tab that asked | In a second tab |
|---|---|---|
| A question is open | The document has the screen as the thread has it, and nothing is done yet. The page asks for the thread, and the question is there again with its buttons | The same. The answer of one tab is the answer. The other tab still shows the question, because no page is told of another. A tab that was open before the question knows of none: what is said there brings the question, and stays in the field. The same answer from it is taken and does nothing a second time: the agent gets it as a repeated answer, and the tab is shown the screen as it is. Another answer is refused (`INTERRUPT_ANSWERED`), and the person is told that the question is not open any more |
| A second surface is being written | **The run ends with the page that asked**: the connection of its request is the run. What was written of the surface is the thread's, and nothing on it can be used. The page asks for the thread and then for the screen, and that request takes the half away. The person sees the first screen and their sentence, is told that an earlier answer was not finished, and asks again | Its document has the first screen. The run of the other tab is open, so the page waits and says so, and sends nothing that is typed meanwhile. When the run has ended it has all of the second surface |
| The second surface is written | **It is not in the document.** It is the thread's and not the screen's: the screen is what the application makes of its state, and this is what an agent wrote once. The page asks for the thread, because the document says that the thread has more than it shows, and the surface comes back whole, after the first one. With scripts off it is not there | The same |
| The agent is silent for long | The run ends with the page that asked, as above. The sentence stands without an answer | It waits and says so, for as long as the run is open, and then has what the agent said |

- **A second surface that must be in the first response is part of the screen.** `Conversation::screen` gives two surfaces, from the state, and both are drawn into the document and saved with each `show`. A surface that a model writes once is not that: to draw it again from nothing, the server would have to ask the model again or keep the answer as its state.
- **Half a surface is never shown as a whole one.** A page that is loaded after a run was cut gets the half with the thread and loses it with its next request, before a person can press anything on it. Until `Turn::written` nothing on such a surface can be pressed either.
- **A person hears that an answer broke off with their reload where a surface was being written or words were being said** (`forma.conversation.not_finished`, [BRIDGE.md](BRIDGE.md) 4.4). Where the agent had only been silent nothing says it: their sentence is there and no answer follows, and a page that was loaded after its own run ended has no outcome for it. The tab that waits is told, and so is the tab whose request was cut while it stayed open (`cut`).
- **While an agent is silent, the page that asked knows only that its request is open.** The example says "The assistant is working on it." for as long as a run of its own is open, which it reads from the client's store: after a sentence and after a press, and also when a second sentence was not sent meanwhile. `tellPerson` has no sentence for that time, because it hears of a request when it has ended.

## 5. What it shares with every server-drawn page

| Concern | The one owner | How a surface uses it |
|---|---|---|
| Writing HTML, escaping, the seven value rules | The walker in `forma-ir` (C) | Each component is one walk of its compiled view. Through the walker, `ssr.rs` adds attributes to a root and to the element with `data-control`, and fills the child positions (FORMA-509, D41 in [ARCHITECTURE.md](ARCHITECTURE.md)). It writes the frame's label and the block with `forma-ir`'s own escapers, and has none of its own |
| The marker vocabulary | [parity-rules.md](../../parity-rules.md) (C) | `f:l`, `f:t`, `f:s` and `data-forma-key`. No new marker. `data-a2ui-id` and `data-a2ui-surface` are marks that adoption does not read |
| Taking nodes over | Strict adoption in `@getforma/core`, through the public `hydrateIsland` (C) | `adopt/surfaces.ts` holds no adoption code. The tree it hands over is the one that `mountSurface` mounts (D14) |
| The response | `PageResponse`: `no-store`, the nonce, the policy (C) | Unchanged. The block is data and needs no nonce |
| HTML that a handler made | `RawHtml::trusted`, on the application's list of raw entries (C) | An application never calls it for a surface. `SurfaceHtml` can only be made by `ssr.rs`, and the helper vouches for it in one place |
| A place for it in a compiled page | The outlet of native navigation: one literal empty element outside every island, checked again in the rendered markup (C) | The same shape under a name of its own, because an owner has one outlet: `<div data-forma-place="orders"></div>`, filled by `RenderCtx::with_place`. A second surface for one place stands after the first. The application gives that element to `hydrateWhenReady` as the host. A page that does not have the place once, empty and outside every island, is not sent (`RENDER-106`). **Inside a navigation group a full document has its places filled, and the answer to a navigation has them empty**: that markup may hold no script, no style attribute and no media, on the server and in the page's reader. A page that is reached without a full load draws its surface from a request, with the code that the group's one script bundles |
| A script for the page | The entry of a page without an island is never sent. Its route may name scripts after it, each an entry with `ssr: false` (class `page-script`, FORMA-617) (C) | The page is taken over from such a script, by `conversation` or by `hydrateWhenReady`, and needs no island. A build with `codeSplitting` keeps what few pages need out of the script (D57 in [ARCHITECTURE.md](ARCHITECTURE.md)): the example has 63,058 bytes gzip of agent UI code, of 68,500, and would have about 67,500 if it also drew the agent's questions with `@getforma/a2ui/approvals`. In one file they would be about 72,000 and 76,400, which stops the build. Of `@getforma/core` it has 24,355. An island beside the surface is allowed. The page's entry is then sent too, and the two share one copy of core: about 28,600, where a page with agent UI code may have 31,000 and every other page 28,420 (FORMA-599). Without `codeSplitting` each has a copy of its own, about 52,500 together. A page with a place for a surface and no script is named in a warning of the build: D49 in [ARCHITECTURE.md](ARCHITECTURE.md) |
| Modules known before the server listens | "The server loads every declared SSR module, binds its schema to the Rust props type and finalizes the route set before listening." (C, [ARCHITECTURE-3.0.md](../../ARCHITECTURE-3.0.md)) | **Two of the three hold as written, and one by our reading.** A view is loaded at startup, by its integrity in the manifest, and no route is added. But a view has no Rust props type to be bound to. It is checked against its catalog document instead, also at startup. So this is a second door beside `pages.bind`, and it changes nothing for what goes through the first. Only the arrangement and the data come with a request. Confirmed on 2026-12-24: the contract of a page does not change |
| Which build a page belongs to | `data-forma-build` and core's verdict (C) | Not asked again. A page names the scripts of its own build, and what still differs is a refusal |

**What must not become a second way:** an HTML writer or escaper; a marker of our own; adoption code outside core; a way to hand the page a string as HTML; a check of the build; a schedule for starting. The one second thing is the block (4.1).

**Who calls `hydrateWhenReady`** (tried with the prototype, for a surface that is adopted and for one that is refused; the rows that work, and the last one, are tests of `adoption.spec.ts`):

| Caller | |
|---|---|
| A script of the page | Works |
| An island elsewhere on the page, from a `ref` or an effect | Works |
| An island elsewhere, in its body | **Wrong.** While core adopts the island, `h()` gives descriptions and not elements. A surface that has to be mounted then shows the text `[object Object]`, and stays that way. An adopted one works, so the fault shows only on a refusal |
| An island on the host element, or around it | **Wrong.** Its component would have to describe the served frame. Core refuses the island, and the call is never made |

## 6. Versions

| Case | What happens | Why no wrong screen |
|---|---|---|
| The page's script knows another `v` than the server wrote | `version`: the served surface is inert, and the application asks for a paint or offers to load the page again (4.3) | Nothing is taken over that the page cannot read |
| The crate and the package are of different versions, and a key, a placeholder or a view differs | `html`: the page mounts its own | Strict adoption compares every node |
| The catalog changed | Its id carries its version. A page that lacks the new one gets `messages`, and asks for a paint (4.3). That request is refused with 422 `A2UI_CATALOG_MISMATCH`, which asks the person to reload ([BRIDGE.md](BRIDGE.md) 6). Within one build it cannot happen | The engine draws only from its own catalogs (AS-2) |
| A view changed and its catalog id did not | The server's view and the page's are of one build, listed in one manifest. If they are not: `html` | As above |
| A function moved between computed and late | The block says which it is. No refusal | |
| A page that was stored against `no-store`, or that a browser restored | It holds its own state, block and script addresses, so it takes itself over. Its first request carries the old state it was drawn from, and the server answers with the changes or a full paint | What the page shows and what it says it shows are one state. Where the page holds the state, the run goes on from there, as in a tab that stayed open |
| A tab that stayed open across a release | Not a matter of this file: [BRIDGE.md](BRIDGE.md) 6 | |

## 7. Security

The server is the only guard of the first HTML. A browser shows it before any code of the page has looked at it, and for good when scripts are off.

| Where an agent's text lands | Rule | Held by |
|---|---|---|
| A text | The walker escapes it. Nothing writes a string as markup: `ssr.rs` has no raw entry, and `adopt/surfaces.ts` no HTML sink (AS-1) | FORMA-510, for every string setting of every component. The source guard of FORMA-459 covers `./adopt` |
| A text that is read as Markdown | An element comes from the reader and never from the text: one of 14 names that the walker itself holds (`MarkupPiece::ELEMENTS` of `forma-ir`), closed again by the walker, with no attribute but the `start` of an ordered list, which is up to nine digits. Every word between them is escaped as every other text. A link and a picture are their words, and no address of one is written. HTML in the text is text. The reader takes time in proportion to the text and nests 8 deep; a text of more than 100,000 characters is not read; each element counts for 1,000 characters of the drawing's room, and counts as a node of the walk | FORMA-622: `tests/ssr/text.rs`, `tests/markdown.rs`, and the tests of `MarkupPiece` in `forma-ir` |
| A marker | A marker is a comment, and `<` in a text is escaped, so a text cannot make one. No marker is written inside `textarea` or `title` (C) | The walker's own tests |
| An attribute | Only through the walker's attribute writer, which holds the rule for addresses too. The name of an attribute never comes from a message. No agent string reaches `style` or `class` (AS-12): `weight` is a number, written by one function | FORMA-510, with the test of AS-12 run on server HTML too |
| An address of media | Left out unless AS-6 and the server's `media_origins` allow it, because the page cannot check before the browser loads it (AS-11) | FORMA-510 |
| An id | A component id stands in `data-a2ui-id`, in `data-forma-key` and, percent-encoded, in DOM ids under the surface's prefix. All are values of attributes. `adopt/surfaces.ts` compares ids as text and builds no selector from one | FORMA-510, FORMA-511 |
| The block | JSON from `serde_json` with every `<` as `\u003c`, so that neither `</script` nor `<!--` can stand in it. Its type is never run, and the page's policy allows no inline script either (C) | FORMA-510 |

| Requirement | What P5 adds |
|---|---|
| AS-2, AS-3 | The server draws only what `Surface::paint` takes, with every strict rule. A remote agent's surface passes the `Validator` first (AS-25). The page validates the block's messages again |
| AS-5 | The caps on the evaluator's work, in section 3. Two on size: the block, 1,048,576 bytes; the HTML of one surface, 2,097,152 bytes. Measured: 3,006 components are 323,506 bytes. FORMA-508 and FORMA-510 bring a test for each, and the rows and the enforcer's name in [SECURITY.md](SECURITY.md) section 6 |
| AS-10 | `PageSurfaces::serve` records what the surface offers before the response leaves, as `show` does. Without it, a press on a served button is refused |
| AS-15 | The block holds the whole data model, drawn or not, as a full paint in a stream does |
| What a stored page would hold | One person's data, in the HTML and once more in the block. `PageResponse` always sends `no-store`, and `with_surface` puts a `SurfaceHtml` into nothing else. Its text is public all the same (`as_str`), for a server that does not use `forma-server`. Such a server must send `Cache-Control: no-store` itself, and the doc comment of `as_str` says so. Forma's service worker answers no navigation |

The tests are named in [SECURITY.md](SECURITY.md) section 8 and in [acceptance-matrix.md](acceptance-matrix.md), M-21 to M-26.

## 8. What it costs

Measured on one surface: a Card, a Column, a List from a template (each row a Row of two Texts), a field and a Button. Medians of five loads. "Slow" is a processor four times slower and a script that comes 300 ms late. Three passes on a busy machine agreed within 15%.

| Components (nodes) | 36 (139) | 306 (1,129) | 3,006 (11,029) |
|---|---|---|---|
| The surface's HTML: bytes, gzip | 4,054, 464 | 32,849, 1,283 | 323,506, 9,494 |
| The block: bytes, gzip | 1,302, 516 | 4,267, 1,004 | 35,724, 5,844 |
| The document, gzip: served, drawn in the browser only | 1,056, 608 | 2,460, 1,108 | 16,265, 5,995 |
| First paint, slow: served, browser only | 84, 428 ms | 76, 444 ms | 120, 624 ms |
| Ready for a press, slow: adopted, mounted over, browser only | 413, 384, 390 ms | 436, 394, 400 ms | 721, 560, 544 ms |
| The script's own work, not slowed: adopted, mounted over, browser only | 10.4, 6.6, 6.5 ms | 19.6, 12.2, 11.4 ms | 78.7, 39.9, 43.3 ms |
| Nodes made, and nodes written, by adoption | 0, 0 | 0, 0 | 0, 0 |

- **Measured again with the entry as built** (FORMA-511, in the page of its tests, not slowed, medians of five loads in two passes): the script's own work for adopted, mounted over and browser only is 4.0, 3.7 and 2.6 ms at 36 components, 14.1, 10.2 and 8.1 ms at 306, and 103, 83 and 50 ms at 3,006. So adoption takes 1.5 to 2.1 times the work of mounting, as the prototype did. A refusal costs more than it did there: the tree is described and compared up to the difference, and then mounted.
- **On the slow profile a served page paints five times sooner, and is ready for a press a little later.** Adoption checks every node, and takes 1.6 to 2 times the work of mounting. Server rendering buys the first paint, the kept nodes, focus and typing. It does not buy an earlier press.
- **Nodes made** does not count the text node that the page puts into the place of each empty text since FORMA-513: it is empty, and nobody sees it. A button has two such places, and a field up to three.
- The rows are alike, so gzip is kind to them. Unpacked, the HTML is three to nine times the block.
- On the server (spike): 36 µs for 14 components, 1.42 ms with 200 rows. No module is loaded for a request.
- On the server as built (FORMA-510), in a release build on an Apple M-series, the fastest of 200 drawings of the surface above, on a machine that other work kept busy: 147 µs for 36 components, 0.70 ms for 306 and 6.7 ms for 3,006, with 5,812, 42,058 and 407,224 bytes of HTML and 1,280, 4,226 and 35,492 bytes of the block (`cargo run --release -p forma-a2ui --features ssr --example served_cost`). That is `render` whole: the strict check of the paint, the block, every value and the walk. `Views::new` checks the 18 views of the Basic Catalog once, in 1.7 ms.

**On the example (FORMA-512).** `e2e/agent-ui/served-page` is a whole application: a `forma-server` page with a heading, a plain form and the list, and one script, under the server's own policy with Trusted Types, and an agent on the same server. Its surface is a Column with a picture, a List from a template, a field and a Button. Three pages of the same list: the document as the server writes it; the same with one attribute left out, so that the page refuses it and mounts its own drawing; and the same with the place empty, as without server drawing, where the page asks for its thread and draws what comes. Medians of five loads, the mean of two passes on a machine that other work kept busy, with a debug build of the server (`node e2e/agent-ui/served-page/measure.mjs`). "Slow" is as above. The last component counts as painted at the first frame after it is in the document.

| Components (elements) | 36 (50) | 306 (320) |
|---|---|---|
| The surface's HTML: bytes, gzip | 7,909, 1,464 | 54,612, 4,688 |
| The block: bytes, gzip | 1,904, 662 | 10,676, 2,042 |
| The document, gzip: served, without server drawing | 2,099, 716 | 5,604, 715 |
| The surface is painted, slow: adopted, mounted over, without server drawing | 140, 110, 550 ms | 157, 102, 701 ms |
| Ready for a press, slow: adopted, mounted over, without server drawing | 545, 532, 580 ms | 650, 572, 757 ms |
| The surface is painted, not slowed: adopted, without server drawing | 83, 129 ms | 127, 136 ms |
| All work of the main thread until then, not slowed: adopted, mounted over, without server drawing | 49, 58, 54 ms | 70, 70, 62 ms |

- **On the slow profile the served list is painted about four times sooner**. The prototype said five times. Not slowed, and on a busy machine, the passes differ by more than the pages do at 306 components.
- **A served page is ready for a press 35 to 105 ms sooner here**, and not a little later as on the prototype's page. The two passes differed by up to 106 ms for one page, so this is a direction and not a size. That page had its messages in the document. A real page without server drawing asks the agent for them, and that request is what the served page saves.
- The times of a script alone cannot be told apart on this page: what the page without server drawing does is spread over the answer of the agent. The row above is everything the main thread did: reading the HTML, the script, style and layout.
- **Refused loads: none.** Every load of the document as the server writes it was taken over with every node: 20 loads of the measurement, and each load of `e2e/agent-ui/served.test.mjs`, also after a reload, Back and Forward, and in a second tab.
- **The route's script** is 87,835 bytes gzip, with the worker 89,647 of the 139,858 that such a route may have: 63,069 of the agent UI packages (of 68,500, with `./adopt` and `./conversation` in it), 24,353 of `@getforma/core` (of 31,000), and the rest of the application. The page has no island (section 5). Three files more, 10,900 bytes together, come only when a page asks for one of them.

| Script | gzip, the prototype | gzip, as built (FORMA-511) | Allowance |
|---|---|---|---|
| `@getforma/a2ui/adopt`, with 4.4 in it | 1,116 | 1,572, added to a page that has everything else. 1,957 today, with the form of an address and the places of empty texts (D50) and what a person typed meanwhile | **2,000**, with a ratchet of its own. Not in the 68,500 |
| Core's strict adoption, on a page that has no island | 14,198 | 14,444 | Core is not counted. A page with an island has it already |
| `Evaluation.computed`, in `engine/` | under 100 | 52 in the entry `./engine` | In the engine's line |
| The rest of what a page pays that does not import `./adopt` | not counted | 139 more on the page of the gate, which grows by 191 in all: the frame that `mount.ts` takes in place of making one, the kernel's second look at what a server left out, the mark of a component without a view, a late binding that computes again, and `SurfaceBridge.served` | From the reserve of the 68,500 |

## 9. Three choices

**A. What travels beside the HTML.**

| | The paint, in the block (chosen) | A digest, and the page asks for the paint |
|---|---|---|
| Bytes in the document | The data a second time: 1,004 gzip at 306 components, 5,844 at 3,006 | About 100 |
| Before the first press | The script | The script, and one request to the run endpoint |
| Offline, or the endpoint fails | The surface is live | The surface is dead |
| The state moved in between | Cannot be: the block is of the same response | The paint is of a later state: a refusal, a mount, a visible change |
| The server keeps | Nothing | That state, or the means to paint it again |
| Without AG-UI | Works | Does not |

The paint. **Cost if wrong:** documents that are too large. Then one setting leaves a surface past a size to the stream.

**B. Values that need the browser's language data.**

| | Late (chosen) | The server formats with ICU4X, and adoption compares |
|---|---|---|
| Figures and dates in the first HTML | Blank | There |
| The same answer as the browser | By construction | As far as two sets of language data agree. Browsers differ among themselves by a space or a mark, and one difference refuses the whole surface for everyone on that browser |
| On the server | Nothing | The `icu` crates with their data for each language, and four functions written a second time |
| When the page takes over | One write for each, and a shift | Nothing, or a mount |
| To decide otherwise later | Add the names to `computed` | Take them out |

Late. **Cost if wrong:** a dashboard whose first paint has its labels and no figures. The way back is cheap in both directions, because `computed` travels in the block. FORMA-534 can measure how far the two agree on three browsers before anyone decides again.

**C. How the page makes the served HTML its own.**

| | Adopt, and mount over on a refusal (chosen) | Always mount over |
|---|---|---|
| Served nodes kept | All | None |
| Focus, caret, scroll, a video that plays, an image that is loaded | Kept | Lost, or loaded again. What was typed could be typed again |
| Work at 306 and at 3,006 components | 19.6 and 78.7 ms | 12.2 and 39.9 ms |
| Script | 1,116 bytes, and core's 14,198 on a page with no island | Next to nothing |
| Can fail | Yes, into the other column | No |
| What holds the server and the page together | Every load: a difference is a refusal, and it is counted | Only G5. A difference is a flicker that nobody reports |

Adopt. **Cost if wrong:** refusals in use that G5 did not find. Each is still a right screen, and `served` counts them. A third way, to adopt each component by itself, needs a new contract in core.

## 10. The tickets

```
FORMA-508 eval ─────┐
FORMA-509 walker ───┼─▶ FORMA-510 ssr ──┬─▶ FORMA-512 helper, example ─▶ FORMA-513 G5
FORMA-511 adopt ────┴───────────────────┘
```

508, 509 and 511 are built side by side. 511 does not wait for 510: its tests take the HTML that the kernel itself gives, as `packages/a2ui/e2e/adoption.spec.ts` does today. 510 needs 508, 509 and the views of FORMA-492.

```rust
// crates/forma-ir/src/walker/arrangement.rs (FORMA-509, D41 in ARCHITECTURE.md): added to the crate, and nothing of a page changes
pub fn walk_children(limits: ArrangementLimits, fill: impl FnOnce(&mut Children<'_>) -> Result<(), IrError>) -> Result<WalkOutput, WalkFailure>;   // one child position: `<!--f:l0-->`, a row for each component, `<!--/f:l0-->`
#[non_exhaustive] pub struct ArrangementLimits { pub max_output_bytes: usize, pub max_nodes: usize, pub max_child_positions: usize, pub max_list_iterations: usize }   // each for the whole arrangement. `Default`: 8 MiB, 100,000, 50,000, 50,000. Depth is a page's: 64 levels
#[non_exhaustive] pub struct Component<'a> { pub module: &'a IrModule, pub slots: SlotData, pub key: &'a str, pub attributes: &'a [(&'a str, &'a str)], pub child_slots: &'a [u16], pub marked: Option<(&'a str, &'a [(&'a str, &'a str)])>, pub holds_empty_texts: bool }
impl<'a> Component<'a> { pub fn new(module: &'a IrModule, slots: SlotData, key: &'a str) -> Self; }   // then set what differs
pub struct Children<'w> { /* private: an open child position */ }
impl Children<'_> { pub fn component(&mut self, component: Component<'_>, fill: &mut dyn FnMut(ChildPosition<'_>, &mut Children<'_>) -> Result<(), IrError>) -> Result<(), IrError>; }
#[non_exhaustive] pub struct ChildPosition<'a> { pub slot_id: u16, pub value: &'a SlotValue }   // `value`: what the slot holds there, which only the caller reads
pub fn text_slots(module: &IrModule) -> Result<Vec<TextSlot<'_>>, IrError>;   // before the server listens: where a module writes each slot as text
#[non_exhaustive] pub struct TextSlot<'m> { pub slot_id: u16, pub source: Vec<&'m str>, pub ancestors: Vec<&'m str> }   // `source`: ["tabs", "child"]. `ancestors`: the elements around it, outermost first
pub fn escape_text(out: &mut String, text: &str);   pub fn escape_attribute(out: &mut String, text: &str);
// IrError gains NodeLimitExceeded { max }, ChildPositionLimitExceeded { max }, InvalidChild { row, reason }, InvalidChildPosition { slot_id }

// crates/forma-a2ui/src/eval/, feature `eval` (FORMA-508): the names of engine/, in snake case
pub struct Evaluation<'a> { pub data: &'a Value, pub catalogs: Scope<'a>, pub path: &'a str, pub index: Option<usize>, pub budget: &'a Budget }   // data: `SurfaceState::data`, made once for a drawing
pub struct Budget { /* private: counters in `Cell`s */ }   // what one drawing of a surface may still spend (section 3). One binding's own caps are kept inside
impl Budget { pub fn new() -> Self; pub fn is_spent(&self) -> bool; }
pub enum Resolved<'a> { Nothing, Json(&'a Value), Made(Value), List(Vec<Resolved<'a>>), Object(Vec<(&'a str, Resolved<'a>)>) }   // what comes from the message or the data is borrowed (D40)
impl Resolved<'_> { pub fn to_text(&self) -> Cow<'_, str>; pub fn to_boolean(&self) -> bool; pub fn to_json(&self) -> Value; }
pub fn resolve_dynamic<'a>(value: &'a Value, evaluation: &Evaluation<'a>) -> Resolved<'a>;       // a binding that failed or is late, or that comes after the budget is spent, is `null`
pub fn try_resolve_dynamic<'a>(value: &'a Value, evaluation: &Evaluation<'a>) -> Result<Resolved<'a>, Unresolved>;   // Late, Failed(Failure { code, message }) or Spent: for whoever records what was late
pub fn evaluate_checks<'a>(rules: &'a Value, evaluation: &Evaluation<'a>) -> CheckResults<'a>;   // is_valid, and validation_results: message, severity, failure
pub const UNCHECKED: &str;                 // what a page says of a rule that failed without a sentence of its own
pub const COMPUTED: &[&str];               // what the block names
pub struct Field { pub name: String, pub kind: Kind, pub default: Option<Value> }   // a declared type: Text, TextThat(passes), Number, Integer, Boolean, Choice, List, Rows { key, fields }, Object, Child
pub fn fit(value: &Resolved<'_>, field: &Field, budget: &Budget) -> Option<Value>;  // DEFINITION.md section 7. `None` is absent
pub fn derive(notes: &Value, props: &mut Map<String, Value>);                       // the states and the derived values. `notes`: the component's entry in server.json

// crates/forma-a2ui/src/ssr/, feature `ssr` (FORMA-510; D46 in ARCHITECTURE.md)
pub struct Views { /* private */ }         // the compiled views of one catalog, made before the server listens
impl Views { pub fn new(catalog: Arc<Catalog>, server: &Value, modules: Vec<(String, Vec<u8>)>) -> Result<Self, Vec<ViewError>>; pub fn catalog_id(&self) -> &str; }
#[non_exhaustive] pub struct ViewError { pub component: String, pub message: String }   // one sentence about the view of one component
pub struct Page { pub locale: String, pub time_zone: Option<String>, pub media_origins: Vec<String>, pub label: String, pub address: Option<String> }   // address: where the page is, which a relative address of media continues
pub fn render(surface: &Surface, views: &[Views], page: &Page) -> Result<SurfaceHtml, RenderError>;
pub struct SurfaceHtml { /* private: only this module makes one */ }
impl SurfaceHtml { pub fn as_str(&self) -> &str; pub fn surface_id(&self) -> &str; pub fn locale(&self) -> &str; }   // as_str: one person's data. Without `server`, whoever sends it sends `Cache-Control: no-store`
#[non_exhaustive] pub enum RenderError { Surface(Vec<Problem>), View { component_id: String }, TooLarge }   // never a word of the surface (AS-8). TooLarge: a cap on size or depth, or the budget is spent
pub const MAX_HTML: usize = 2_097_152;   pub const MAX_BLOCK: usize = 1_048_576;
// with `agui` too: the same HTML, and it records what `show(None, new)` records. `shows`: the state as the page is to send it back, or `None` when the server keeps it to itself (4.4)
impl PageSurfaces { pub fn serve(&mut self, new: &Surface, shows: Option<&Value>, views: &[Views], page: &Page) -> Result<SurfaceHtml, RenderError>; }
// crates/forma-a2ui/src/surface.rs gains one constructor, for a surface that a model wrote
impl Surface { pub fn from_messages(messages: &[Value], catalogs: &[Arc<Catalog>]) -> Result<Self, Vec<Problem>>; }   // one createSurface, then updateComponents and updateDataModel for it. Refuses `sendDataModel` and `metadata`
// crates/forma-ir/src/walker/arrangement.rs gains one reader (FORMA-510), beside text_slots
pub fn elements(module: &IrModule) -> Result<Vec<MarkupElement<'_>>, IrError>;   // before the server listens: every element of a module's own markup. The first is its root
#[non_exhaustive] pub struct MarkupElement<'m> { pub tag: &'m str, pub attributes: Vec<(&'m str, &'m str)>, pub bound: Vec<(&'m str, u16)> }   // what it writes as it stands, and what it binds, each with its slot

// crates/forma-a2ui/src/server.rs, feature `server`: turns on `ssr`, depends on forma-server (FORMA-512; D49 in ARCHITECTURE.md)
pub fn views(manifest: &str, catalog: Arc<Catalog>, read: impl Fn(&str) -> Option<Vec<u8>>) -> Result<Views, ViewsError>;   // at startup. `manifest` is the text of manifest.json: the modules and `server.json` are its, under the catalog's id (D42). `read` gives the bytes of an embedded file, and each is held to its digest
#[non_exhaustive] pub enum ViewsError { Manifest(String), Views(Vec<ViewError>) }   // the manifest cannot be read or lists nothing for the catalog; a file is missing or changed, or `Views::new` refuses a view
pub fn with_surface(ctx: RenderCtx, place: &str, html: SurfaceHtml) -> Result<RenderCtx, OtherLanguage>;   // adds to the place, after what is there, and sets `lang`. A page has one: another than the page has already is an error
#[non_exhaustive] pub struct OtherLanguage { pub page: String, pub surface: String }
// crates/forma-a2ui/src/agui.rs gains two, for a page handler, which has the thread and no run
impl PageSurfaces { pub fn of_thread(thread: &Thread) -> Self; pub fn keep_in(&self, thread: &mut Thread); }   // save the thread before the response leaves
// crates/forma-ag-ui/src/store.rs: two functions become public
impl Thread { pub fn keep(&mut self, name: &str, value: Value); pub fn is_cut(&self) -> bool; }   // as `Run::keep`, outside a run; and whether the page has to ask for the rest (4.4)
// crates/forma-server/src/render.rs (FORMA-512): added, and a page that names neither keeps every byte
impl RenderCtx { pub fn with_place(self, name: impl Into<String>, html: RawHtml) -> Self; pub fn with_lang(self, lang: impl Into<String>) -> Self; pub fn lang(&self) -> Option<&str>; pub fn with_dir(self, dir: impl Into<String>) -> Self; }
// RenderError gains Place { route, place, message }, `RENDER-106`: a page that does not have the place once, as one empty div outside every island, is not sent
```

| Ticket | Builds | Corrections to its text |
|---|---|---|
| FORMA-508 | `eval/` as above, the types and texts of section 3, its caps, `keyIn` and `when`. The shared corpus marks each entry computed or late. FORMA-510 makes the `Field`s of a component from its document | Not "the 15 functions": nine are computed and four are late. The corpus fixes the language and the time zone for the page's half, which computes the late ones too. Add the text of a value and the order of keys. Reading `server.json` is FORMA-510's |
| FORMA-509 | In `forma-ir` alone: a walk of one component for a caller that arranges. The caller gives attributes for the root, and for the element with a mark, and names the slots that are child positions; the walker writes nothing for such a slot and asks the caller. All walks of one surface share one budget. The two escapers are exported, and `text_slots` finds the slots of the child positions and the elements around them, for the check of `Views` at startup | The walker composes as it is (spike). No token is put into finished HTML and replaced: a text equal to the token would be replaced by a child. No change to the compiler. The ticket's design check is answered in section 5: the contract of a page does not change |
| FORMA-510 | `ssr/` as above: the frame, the tree, the block, the two caps on size, the `Budget` of each drawing, `Views` with its check at startup | `weight` is written. Add the block, `PageSurfaces::serve`, the placeholder, `@accessibility` and the caps. It needs FORMA-495 too. A surface that a model wrote needs a `Surface` made of its messages: `Surface::from_messages`. As built (D46 in [ARCHITECTURE.md](ARCHITECTURE.md)): `Page` has the address of the page, `Views::new` holds each view to the document by the values that its module declares, and `forma-ir` gains `elements` |
| FORMA-511 | `adopt/surfaces.ts`, `SurfaceBridge.served`, `Evaluation.computed`, `RenderContext.adopting()` | `hydrateSurfaces(processor, host, options)`, not `hydrateSurface(root, appliedOperations)`. A mismatch mounts the whole surface and names no component. It depends on FORMA-507 and FORMA-492, not on FORMA-510 |
| FORMA-512 | `server.rs` in `forma-a2ui`, and in `forma-server` only `RenderCtx::with_place(name, RawHtml)`, which adds to what the place holds, `with_lang` and `lang`. An example that saves its `PageSurfaces` before it answers, gives each `Served.paint` to the bridge and the served state to its requests (4.4), and asks for a paint when a surface was refused and nothing is drawn (4.3) | The helper is in `forma-a2ui`: a published crate cannot depend on one that is not. The headers are those of `PageResponse`, and nothing is set. It records the three times of section 8, not one. As built (D49 in [ARCHITECTURE.md](ARCHITECTURE.md)): `views` takes the text of the manifest, because `AssetManifest` is a public struct that an application may build by hand, and a new member would break that code. An application with no catalog of its own names `'@getforma/a2ui/basic'` in the build's `catalogs`. The two digest tests are in `crates/forma-a2ui/tests/server.rs`, where they call `views`: `forma-server` cannot, because no coordinated crate may depend on one of the experimental line, also not for its tests. `forma-server` gains one error beside the three functions, `RENDER-106`. The example is `e2e/agent-ui/served-page`, in the workspace of the e2e lanes, because it embeds a build |
| FORMA-513 | For every entry of the gallery's corpus: the server's HTML against the page's tree while `adopting()`, node by node; every node kept and none written; and the page after it took over against a page that only mounted | Three comparisons, not one. It also records, for each component, what was late |
| FORMA-570, before FORMA-512 | With `ssr`, the build writes one compiled module for each view and lists it in the manifest, with `server.json` (D42 in [ARCHITECTURE.md](ARCHITECTURE.md)). The package ships the modules of its 18 views as `./views.json` | FORMA-500 was built without it. FORMA-510's own tests compile the views themselves |

**Published code that P5 changes**, all of it added and none of it changed: `forma-ir` (FORMA-509), `forma-server` (the place, `lang` and `RENDER-106`), `@getforma/build` (the modules of the views, and the name `'@getforma/a2ui/basic'` in `catalogs`). Existing pages keep every byte. `@getforma/core` does not change.

**For G5.** The gate is zero differences in the three comparisons of FORMA-513. It passed: [CONFORMANCE.md](CONFORMANCE.md#gate-g5) has the counts and what came late. Beside it, whoever decides reads three numbers from the example of FORMA-512: how many loads were refused, the times of section 8, and how much of the gallery was late. The first two are in section 8, "On the example": no load was refused, and the list is painted about four times sooner on the slow profile. The third is in CONFORMANCE.md.

### What the spike left open

| Open after FORMA-463 | Closed by |
|---|---|
| Dates and the language | Section 3: late |
| A token put in and replaced, or a child position as a prop type (its change 1) | Neither: the walker asks its caller, FORMA-509 |
| A view's module with no page entry, in the manifest (2) | FORMA-570 |
| A place inside a compiled page (3) | `with_place`: FORMA-512 |
| Text typed before adoption (4) | 4.4: measured, and no change to core |
| Core tells its caller of a refusal (5), attributes on a described root (6) | Workarounds in `adopt/surfaces.ts` and `element.ts`, each named for FORMA-541: an effect inside the tree tells of a refusal, at once and later, and `dress` adds to a description. FORMA-571 is the ticket for core. Two more wishes came with FORMA-511: a list that took nodes over hands out no comment to start from, which `describeView` works around, and only core knows that a child of an element is a text that is nothing yet |
| One component rebuilt on a mismatch (7) | Not taken: 4.3 |
| A second door beside `pages.bind` | Section 5: it adds to the contract and changes nothing in it |
| Selects, radio buttons, text areas, input methods; a Modal; a page under the policy of `forma-server` | The tests of FORMA-511; FORMA-490; FORMA-512 |
| A long template under a stream, and one cell in a long table | FORMA-493 |
