# Components of your own, and the versions of a catalog

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

The standard's Basic Catalog has 18 components, and none of them knows your application. This page writes one that
does: the bar of a sports club that collects for a new roof, with a field and a button to give. It begins with the
smallest component that works and adds one thing at a time. Then it says where a catalog of your own is named, what a
model reads of it, and what you can still change once pages with it are in use.

You have read [A conversation](conversation.md). The paths are those of the starter of the
[quickstart](quickstart.md), whose page is the folder `admin`.

## The smallest that works

A component is two files in one folder of the page, here `admin/src/catalogs/club`. The first says what an agent may
write:

```ts
// src/catalogs/club/catalog.ts
import { bound, defineCatalog, defineComponent, number, string } from '@getforma/a2ui/define';

const Goal = defineComponent({
  description: 'How far a collection is: what came in, of what is needed. One for each thing that is collected for.',
  props: {
    label: [bound(string), 'What is collected for, such as "A new roof".'],
    raised: [bound(number), 'What came in so far.'],
    target: [number, 'What is needed. More than 0.'],
  },
});

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/club/v1/catalog.json',
  title: 'Club',
  description: 'What the pages of a sports club can draw.',
  components: { Goal },
});
```

The second draws it. The file and its function have the name of the component:

```tsx
// src/catalogs/club/Goal.tsx
import { h } from '@getforma/core';
import type { GoalProps } from './generated/types';

export function Goal(props: GoalProps) {
  return (
    <div class="goal">
      <strong>{() => props.label}</strong>
      <p>{() => props.raised} of {() => props.target} euros</p>
    </div>
  );
}
```

The build is told of the catalog in `admin/build.ts`. An application with a catalog of its own has the Basic Catalog
already, so the file stands in place of that name:

```diff
-  catalogs: ['@getforma/a2ui/basic'],
+  catalogs: ['src/catalogs/club/catalog.ts'],
```

`npm run build` now writes a folder `generated` beside `catalog.ts`. `Goal.tsx` imports its types from there, so your
editor knows them after the first build. The page gets the catalog in `admin/src/assistant.ts`:

```diff
 import { basicCatalog } from '@getforma/a2ui/basic';
+import { catalog as club } from './catalogs/club/generated/page';
@@
-  catalogs: [basicCatalog],
+  catalogs: [basicCatalog, club],
```

An agent can now write `{ "id": "roof", "component": "Goal", "label": "A new roof", "raised": 1250, "target": 5000 }`,
and a person sees **A new roof**, and under it `1250 of 5000 euros`.
[On the server](#on-the-server) has the third place where the catalog is named, and the lines that draw this.

| In the two files | What it is for |
|---|---|
| `defineComponent({ description, props })` | One component. `description` is what a model reads about it |
| `label: [bound(string), '...']` | A setting is a pair: what it holds, and a sentence for the model. Without the sentence it does not compile |
| `bound(string)` | The agent writes the text, or the path of a place in the data, and the view follows that place. `target` is not bound: the agent writes a number and nothing else |
| `catalogId`, `components: { Goal }` | An address that carries the version of the catalog, from which nothing is fetched. And the name that an agent writes, which is the name of the view's file |
| `props: GoalProps` | A type that the build wrote. A bound setting is `undefined` while its place in the data is empty |
| `{() => props.label}` | A function, so that the text follows the setting. A setting that is read without one is read once |

A mistake in the declaration stops the build, with the file and the line of the call that is wrong. These are the
words for a setting, all of `@getforma/a2ui/define`:

| In `props` | An agent writes | The view gets |
|---|---|---|
| `string`, `number`, `integer`, `boolean`, and `date`, `time`, `dateTime` | A value of that type. A date and a time are texts in the form of ISO 8601 | The value |
| `choice('euros', 'hours')` | One of these words | The word |
| `listOf(string)`, `object({ ... })` | A list of values, or an object with these fields and no other | The same |
| `rows('id', { ... })` | A list of objects. The first argument names the field that tells two rows apart | The rows, for `createList` of `@getforma/core` |
| `media` | The address of a picture, a sound or a film | The address, after the page has checked where it leads |
| `child`, `children` | The id of another component, or a list of ids | What that component drew, to put into the markup |
| `action('give', { ... })` | An event of that name, with what it brings | `true` when the agent gave one. A handler raises it |
| `bound(...)` around one of them | The value, a path into the data, or a call of a function | The value that is there now |
| `optional(..., fallback)` around one | Nothing, if it likes | The fallback. Without one, a value is `undefined` |

## What a person does

A view never listens itself. What a person does is heard by the functions that its file exports as `on`. First the
catalog gets two settings, in `admin/src/catalogs/club/catalog.ts`:

```diff
-import { bound, defineCatalog, defineComponent, number, string } from '@getforma/a2ui/define';
+import { action, bound, defineCatalog, defineComponent, number, optional, string } from '@getforma/a2ui/define';
@@
     target: [number, 'What is needed. More than 0.'],
+    amount: [optional(bound(number)), 'What the person is about to give. Bind it: typing writes it.'],
+    give: [optional(action('give', { amount: 'amount' })), 'Raised when a person presses the button.'],
   },
```

Then the view gets a field and a button, and the two functions, in `admin/src/catalogs/club/Goal.tsx`:

```diff
-import { h } from '@getforma/core';
-import type { GoalProps } from './generated/types';
+import { createShow, h } from '@getforma/core';
+import type { GoalHandlers, GoalProps } from './generated/types';
@@
       <p>{() => props.raised} of {() => props.target} euros</p>
+      {createShow(() => props.give, () => (
+        <p class="goal-give">
+          <input type="number" min="1" value={() => props.amount as number} aria-label="Gift" data-control />
+          <button type="button">Give</button>
+        </p> as HTMLElement
+      ))}
     </div>
   );
 }
+export const on: GoalHandlers = {
+  input({ event, set }) { set('amount', (event.target as HTMLInputElement).valueAsNumber); },
+  click({ event, raise }) { if ((event.target as Element).closest('button')) raise('give', 'once'); },
+};
```

A person types `20` and presses **Give**. The data has 20 at the place that the agent bound `amount` to, and the
agent gets the event `give` with `{ "amount": 20 }`.

| In a handler | |
|---|---|
| `input`, `click` | The event that it hears, anywhere in the markup of this component. There are six: `click`, `change`, `input`, `focusout`, `keydown` and `close` |
| `set('amount', value)` | Writes the place in the data that the agent bound the setting to. Where the agent wrote a value and no path, there is no place, and nothing happens |
| `raise('give', 'once')` | Runs what the agent put into the setting `give`. With `'once'` a double click is one press |
| `event`, `props`, `key` | The event of the browser, the settings as they are now, and the key of the row that was touched: the nearest `data-key` in the markup |
| `action('give', { amount: 'amount' })` | Gives the event its name, and says that it brings the value of the setting `amount`. A model is told both, and so are the builders of the server |
| `props.give`, `props.amount as number` | Whether the agent gave the setting: `createShow` of `@getforma/core` draws the field and the button only then. And a bound setting that may still be nothing, for an attribute that takes a number |
| `data-control` | Marks the element that a person uses, where that is not the element of the component. A label that an agent gives the component goes there |

Handlers write only what is bound and raise only what is declared: `set('label', ...)` compiles, and
`set('target', ...)` and `raise('take')` do not.

## A value that is worked out

Some of what a view shows is no setting, and follows from the settings. Say it under `derive`, and the view gets it
as one more value. In `admin/src/catalogs/club/catalog.ts`, with a setting for what is counted and one for a child:

```diff
-import { action, bound, defineCatalog, defineComponent, number, optional, string } from '@getforma/a2ui/define';
+import { action, bound, child, choice, defineCatalog, defineComponent, inPage, number, optional, string, when } from '@getforma/a2ui/define';
@@
     target: [number, 'What is needed. More than 0.'],
+    unit: [optional(choice('euros', 'hours'), 'euros'), 'What is counted: money, or hours of work that members give.'],
@@
     give: [optional(action('give', { amount: 'amount' })), 'Raised when a person presses the button.'],
+    note: [optional(child), 'One component under the bar, such as a Text that thanks the last giver.'],
   },
+  derive: { step: when('unit', { euros: 5, hours: 1 }), filled: inPage(0) },
 });
```

And in `admin/src/catalogs/club/Goal.tsx`:

```diff
-import type { GoalHandlers, GoalProps } from './generated/types';
+import type { GoalDerive, GoalHandlers, GoalProps } from './generated/types';
@@
-      <p>{() => props.raised} of {() => props.target} euros</p>
+      <svg class="goal-bar" viewBox="0 0 100 4" aria-hidden="true">
+        <rect width={() => props.filled} height="4" />
+      </svg>
+      <p>{() => props.raised} of {() => props.target} {() => props.unit}</p>
@@
-          <input type="number" min="1" value={() => props.amount as number} aria-label="Gift" data-control />
+          <input type="number" min="1" step={() => props.step} value={() => props.amount as number} aria-label="Gift" data-control />
           <button type="button">Give</button>
         </p> as HTMLElement
       ))}
+      {props.note}
@@
 }
+export const derive: GoalDerive = {
+  filled: ({ raised = 0, target }) => Math.min(100, (100 * raised) / target),
+};
 export const on: GoalHandlers = {
```

Above the line there is now a bar that is a quarter full, and the arrows of the field move by 5. For a goal with
`"unit": "hours"` the line ends in `hours`, and the field moves by 1.

| Rule | What it gives | Who works it out |
|---|---|---|
| `when('unit', { euros: 5, hours: 1 })` | One value for each value of a setting | The page and the server, from the catalog. So `step` is in the first HTML, because a rule is data |
| `keyIn('selected')` | For each row of a list: whether its key is what the setting holds, or is in the list that it holds. Its name has the list in it, as in `'rows.current'` | The page and the server |
| `inPage(0)` | Whatever a function of yours returns. The view's file exports it under `derive` | The page alone. The server writes the value in the brackets, so the bar is empty in the first HTML until the script of the page has run |

Take a rule where one fits. A function is for what no rule can say, such as a sum or a text in the language of the
page. Its third argument has that language and the time zone.

The view itself works nothing out. The server draws it too, and runs no script of yours, so a view reads settings
and no more: `hidden={() => !props.give}` stops the build with `BUILD-610`. What is worked out is a rule or a
function of `derive`, and what is there or not is a `createShow`.

## A component inside another

`note` above is a `child`: the agent writes the id of another component into it, and the view puts what that one
drew into its markup, with `{props.note}`. It can be of any catalog that the page has, such as a `Text` of the Basic
Catalog. `children` takes a list of ids, or one component for each item of a list in the data, and the view places
`{props.children}`. `allowedParents` and `allowedChildren` of `defineComponent` name what a component may stand in
and hold, and a model is told. The two files as they are now stand in
[`e2e/agent-ui/guides/components`](../../e2e/agent-ui/guides/components/src/catalogs/club/catalog.ts).

## On the server

The build wrote five files into `generated`: the catalog as a document of the standard (`catalog.json`), `types.ts`
for your views, `page.ts` for the script of the page, the rules of `derive` for the server (`server.json`) and the
text for a model (`instructions.md`). Commit them. It also compiled each view for the server.

The server names the document beside the one of the Basic Catalog, in the `Setup` of `src/main.rs`. `CLUB` is its
text: `include_str!("../admin/src/catalogs/club/generated/catalog.json")`.

```rust
Conversations::new(Club, Setup { catalogs: &[basic::CATALOG, CLUB], ..setup })
```

The first catalog of the list is that of every surface, and a component of another one says so by itself. A server
whose list has a catalog that the build did not name does not start, and says which views are missing.

A screen could write the component as JSON. With builders the compiler checks it. They are written when the server
is built, by a file `build.rs` beside `Cargo.toml`:

```rust
fn main() -> std::io::Result<()> {
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap_or_default());
    forma_a2ui::build::write_builders("admin/src/catalogs/club/generated/catalog.json", out.join("club.rs"))
}
```

`Cargo.toml` gets the crate once more for that script, under `[build-dependencies]`, with its feature `build`.
And `src/agent.rs` brings the file in:

```rust not-run="the file is written by the build script of an application"
mod club {
    include!(concat!(env!("OUT_DIR"), "/club.rs"));
}
```

Then the screen of the collection is a function like any other, with `Goal` and `GoalGive` of that module:

```rust
/// The screen of the collection: a heading of the Basic Catalog, and the club's own component under it.
fn fund(raised: u64, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
    let roof = Goal::new().label("A new roof").raised(path("/raised")).target(5000);
    let roof = roof.amount(path("/gift")).give(GoalGive::new()).note("thanks");
    let mut surface = Surface::new("fund", catalogs)?;
    surface
        .add("root", Column::new().children(["title", "roof"]))?
        .add("title", Text::new().text("## What we collect for"))?
        .add("roof", roof)?
        .add("thanks", Text::new().text("Every gift is on the board in the hall."))?
        .data("/raised", json!(raised))?
        .data("/gift", json!(10))?;
    Ok(surface)
}
```

A setting that the catalog does not have is no method, and a required one that was forgotten does not compile
either: without `.target(5000)` the compiler says that `Goal` is no component yet. `GoalGive::new()` is the event that
the catalog declared. It binds its `amount` to the place that the setting `amount` is bound to, so nobody writes that
path twice. `path` is of `forma_a2ui::typed`.

`reply` takes the press as any other, with `turn.pressed("give")`. The catalog says that `amount` is a number, and
the conversation holds a press to that: a text in its place is refused before `reply` is called. Which number is a
gift is still yours to say. The whole agent is
[`components.rs`](../../crates/forma-a2ui/tests/guides/components.rs), where tests run the Rust of this page.

## What a model reads

A model is told of your catalog with the text that the build wrote, `generated/instructions.md`. The model kit of
`forma-a2ui` takes it beside the document, with `with_catalog`. This is all that the text says of the component:

```text
// How far a collection is: what came in, of what is needed. One for each thing that is collected for.
Goal {
  label: DynamicString  // What is collected for, such as "A new roof".
  raised: DynamicNumber  // What came in so far.
  target: number  // What is needed. More than 0.
  unit?: "euros" | "hours" = "euros"  // What is counted: money, or hours of work that members give.
  amount?: DynamicNumber  // What the person is about to give. Bind it: typing writes it.
  give?: Action  // Raised when a person presses the button.
  note?: Child  // One component under the bar, such as a Text that thanks the last giver.
}
// Write "give" as {"event": {"name": "give", "context": {"amount": {"@path": <the path "amount" is bound to>}}}}.
```

So a model reads your sentences, the names, the types and the defaults, and nothing else. It never sees the view,
the rules of `derive` or a word of your markup. What follows for the sentences:

- **Say what the value is, and in which unit.** `What came in so far.` does not say whether 1250 is euros or cents.
  The name of a setting is read too, so call it `raised` and not `value`.
- **Give one example where the form is not plain**, as `such as "A new roof"` does.
- **Say what a person can do with it.** `Bind it: typing writes it.` tells a model to bind `amount` to a path.
- **Say in the description when to take the component, and how many.** A model chooses by that sentence.
- **Keep it short.** The text goes out with every request to the model: for this catalog it is 2,735 bytes, of
  which the component is 740.
- **Say what holds for the whole catalog** in `instructions` of `defineCatalog`, such as which component is the root.

## A part of the Basic Catalog in your own way

Two parts of the Basic Catalog have a door. `createBasicCatalog` makes the catalog with them, in place of
`basicCatalog`:

```ts
// src/basic.ts
import { createBasicCatalog, plainText, type IconDerive } from '@getforma/a2ui/basic';

// The path of an icon by its name, on a grid of 24 by 24. An empty one is drawn from the set of the package.
const path: IconDerive['path'] = ({ name, svgPath }) => svgPath ?? (name === 'home' ? 'M4 11l8-7 8 7v9H4z' : '');
export const basic = createBasicCatalog({ components: { Text: { impl: plainText }, Icon: { later: { path } } } });
```

`plainText` shows a text as it is written, where the Text of the package reads Markdown. Tell the server the same,
with `plain: &["Text"]` in the `Options` of its `Setup`, or it writes headings into the first HTML and the page draws
the surface again without them. A whole component of your own in place of one of the 18 is written against the layer
below: [the README of the package](../../packages/a2ui/README.md#parts-of-the-basic-catalog-in-your-own-way).

## Versions of a catalog

Pages are cached, and a tab stays open over a release. So a catalog that pages were built with never changes: its id
carries its version, and a change is a new id.

1. Until the first release, change what you like. Nobody has the catalog yet.
2. When you release it, copy `generated/catalog.json` to `published/v1.json` beside `catalog.ts`, and commit it.
3. From then on the build refuses any other document under that id, a better sentence included. It says
   `Goal.raised.description was "What came in so far." and is "What came in so far, in the unit."`, and the id to
   give the changed catalog: the same address with `v2`.

| What you change | A new id? |
|---|---|
| A setting, a choice, a type, a default, a sentence, a component, `allowedParents` | Yes. All of it is in the document |
| The markup of a view, its stylesheet, a handler | No. But a page draws with the views that it was built with, and the server with those of its own build: release both together |
| `derive`, `state` | No. They are in `server.json` and in the script of the page, and not in the document |

Two commands of `@getforma/cli` read the folder. `forma catalog check` writes nothing, and finds generated files
that are out of date, a published catalog that changed, and a file in `published` that was edited or deleted since
the last commit. It is made for CI. `forma catalog diff` compares the last release with what you have now. After a
new choice and a better sentence it says, among other lines:

```text
for a page and for a model:
  Goal.unit can now be "days" (an older page may refuse it)
for a model only:
  Goal.raised the sentence was "What came in so far." and is "What came in so far, in the unit."
an older page may refuse what a server with the newer document sends
```

### An older page and a newer server

After a release with `v2`, a tab that was opened before still has the page of `v1`. It names its catalogs in every
request, and the server draws only with catalogs that both have. So it cannot draw the goal for that page. A press
or a sentence there ends with an error, and nothing is changed. The person reads
`The assistant could not finish. Look at the page before you try again.`, with the button that loads the page again,
and then has the page of `v2` with the thread as it was. Your log has `REPLY_FAILED`, with the ids that both sides
name. A page that has no catalog at all in common with the server is refused with `A2UI_CATALOG_MISMATCH`, and its
person reads `This page is out of date.`, with the same button.

## What does not work yet

- **A server draws with one version of a catalog.** Nothing builds the views and the builders of `published/v1.json`
  beside those of `v2`, so a page of the version before has to be loaded again, as above.
- **`forma catalog check` and `diff` stop at a `build.ts` that names `'@getforma/a2ui/basic'`**, as the starter's
  does before the change at the top of this page. With your own file in its place they work.
- **A view that the server cannot draw stops the build.** Change the view, or declare the component with
  `browserOnly: true`: the server then leaves its place empty, and the page draws it.

## Where to go from here

- [Testing](testing.md#a-component-by-itself) draws this component with no agent and no server, and presses its
  button.
- [How it looks](look.md#a-component-of-your-own) has the names of the colours and sizes that a view of yours can
  use, and what a person hears of it.
- [How a component and a catalog are declared](../design/agent-ui/DEFINITION.md) is the design, with two components
  in full: a table with rows that can be selected, and the ChoicePicker of the Basic Catalog.
- [The index](README.md#the-guides) lists the other guides.
