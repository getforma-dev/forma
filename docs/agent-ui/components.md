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

The build is told of the catalog in `admin/build.ts`. It adds the Basic Catalog to every list, so you name only your
own file:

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

The server gets it in `src/main.rs`, as the document that the build writes:

```diff
 mod agent;
+/// The document of the club's catalog, as the build of the page writes it.
+const CLUB: &str = include_str!("../admin/src/catalogs/club/generated/catalog.json");
@@
-        catalogs: &[basic::CATALOG],
+        catalogs: &[basic::CATALOG, CLUB],
```

Now an agent can write the component. To see it at once, put it above the bill of the starter, in `src/agent.rs`. If
your list has the `hint` of the quickstart in it, leave it there:

```diff
-        .add("root", Column::new().children(["each", "sum", "line", "amount", "tip", "people", "split"]))?
+        .add("root", Column::new().children(["roof", "each", "sum", "line", "amount", "tip", "people", "split"]))?
+        .component("roof", "Goal", json!({
+            "@catalogId": "https://example.com/catalogs/club/v1/catalog.json",
+            "label": "A new roof",
+            "raised": 1250,
+            "target": 5000,
+        }))?
```

Build the page, and then the server, which carries what that build wrote:

```bash
cd admin && npm run build && cd ..
cargo run
```

Load the page. Above the bill a person sees **A new roof**, and under it `1250 of 5000 euros`. After each change on
this page, the same two lines show what it did.

| In the two files | What it is for |
|---|---|
| `defineComponent({ description, props })` | One component. `description` is what a model reads about it |
| `label: [bound(string), '...']` | A setting is a pair: what it holds, and a sentence for the model. Without the sentence the build stops |
| `bound(string)` | The agent writes the text, or the path of a place in the data, and the view follows that place |
| `target: [number, '...']` | Not bound: the agent writes a number and nothing else |
| `catalogId` | The name of the catalog, which carries its version. It looks like an address, and nothing is fetched from it |
| `components: { Goal }` | The name that an agent writes, and that the view's file has |
| `props: GoalProps` | A type that the build wrote. A bound setting is `undefined` while its place in the data is empty |
| `{() => props.label}` | A function, so that the text follows the setting. A setting that is read without one is read once |

A mistake in the declaration stops the build, with the file and the line of the call that is wrong. These are the
words for a setting, all of `@getforma/a2ui/define`:

| In `props` | An agent writes | The view gets |
|---|---|---|
| `string`, `number`, `integer`, `boolean`, and `date`, `time`, `dateTime` | A value of that type. A date and a time are texts in the form of ISO 8601 | The value. A date and a time come as they were sent, so send `14:00` where nobody should read seconds |
| `choice('euros', 'hours')` | One of these words | The word |
| `listOf(string)`, `object({ ... })` | A list of values, or an object with these fields and no other | The same |
| `rows('id', { ... })` | A list of objects. The first argument names the field that tells two rows apart | The rows, for `createList`: [a list in a view](#a-list-in-a-view) |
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

The field and the button are there when the agent gives `give`. In `src/agent.rs` the component gets two settings more:

```diff
             "target": 5000,
+            "amount": { "@path": "/gift" },
+            "give": { "event": { "name": "give", "context": { "amount": { "@path": "/gift" } } } },
```

A person types `20` and presses **Give**. The data has 20 at `/gift`, the place that the agent bound `amount` to, and
the agent gets the event `give` with `{ "amount": 20 }`.

`input` and `click` hear those events anywhere in the markup of this component. There are nine: `click`, `change`,
`input`, `focusin`, `focusout`, `mousedown`, `pointerup`, `keydown` and `close`. `set` writes the place in the data
that the agent bound the setting to. What a view writes there is yours, whether it is a number that a person typed or
the key of the row that they pressed in a table of your own, so a model that drew the component reads that a press
brought it, and not what it is ([a press, as a model is told it](models.md#a-change-to-a-screen-that-is-up)).
`raise` runs what the agent put into `give`, and with `'once'` a double click is one press. A handler also gets `props`,
the settings as they are now, and `key`, the nearest `data-key` in the markup, for a view with rows.

`createShow` draws the field and the button only when the agent gave `give`. `data-control` marks the element that a
person uses, and a label that an agent gives the component goes there.

If the agent wrote a value for `amount` and no path, there is no such place. Then what was typed is lost, and a page
that was built with `npm run dev` reports a warning.

Handlers write only what is bound and raise only what is declared: `set('label', ...)` is right, and
`set('target', ...)` and `raise('take')` are mistakes. Your editor marks them, and `npm run check` in `admin` refuses
them. The build does not check types, so it takes both without a word.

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
+      <progress class="goal-bar" max="100" value={() => props.filled} aria-label={() => props.label} />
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
`"unit": "hours"` the line ends in `hours`, and the field moves by 1. The bar is a `progress`, the element of HTML for
how far something is: a screen reader says it as a progress bar with the name of the goal, and 25 percent.

| Rule | What it gives | Who works it out |
|---|---|---|
| `when('unit', { euros: 5, hours: 1 })` | One value for each value of a setting | The page and the server. So `step` is in the first HTML |
| `keyIn('selected')` | For each row of a list, whether the setting holds its key. Its name has the list in it, as in `'rows.current'` | The page and the server |
| `inPage(0)` | What a function of yours returns, which the view's file exports under `derive` | The page alone |
| `inPage(missing('amount'))` | The same, for the hint under a field of your own: [below](#the-hint-under-a-field-of-your-own) | The page. Until it runs, the server has written what a rule of the agent says, if `amount` is empty |

Take a rule where one fits. A function is for what no rule can say, such as a sum or a text in the language of the
page. The server does not run it, and writes the value in the brackets of `inPage`, but for `missing`. So the bar is
empty in the first HTML until the script of the page has run.

The view itself works nothing out. The server draws it too, and runs no script of yours, so a view reads settings and no
more: `hidden={() => !props.give}` stops the build with [`BUILD-610`](troubleshooting.md#when-you-build). What is worked
out is a rule or a function of `derive`, and what is there or not is a `createShow`. A `createShow` takes an action or a
yes or no. So for a text that may be missing, such as a setting `thanks`, work the yes or no out:
`thanked: inPage(false)` under `derive`, `thanked: ({ thanks }) => !!thanks` in the view, and
`createShow(() => props.thanked, ...)`. With `() => props.thanks` in its place the build stops with
[`BUILD-615`](troubleshooting.md#when-you-build). Such a text is not in the first HTML, as nothing is that `inPage`
works out, but for `missing`.

### The hint under a field of your own

With `checks: true` beside its `props`, a component takes rules from the agent, as the fields of the Basic Catalog do.
Its view then has `props.error`: the sentence of the first rule that fails, or an empty text. Take a component
`Question` with a setting `answer` and a hint `needs`. The hint is one line in each file:

| File | Line |
|---|---|
| `catalog.ts`, with `missing` from `@getforma/a2ui/define` | `derive: { needs: inPage(missing('answer')) },` |
| `Question.tsx` | `export const derive: QuestionDerive = { needs: ({ answer, error }) => (answer ? '' : error) };` |

In the first HTML `needs` is the same as `error` while `answer` holds nothing: no value, `""`, `false` or an empty
list. 0 is a number. While it holds something, `needs` is empty until the script runs. Every rule counts that the
server can work out, such as `required` or `email`. Your function has to give the same sentence for an empty field
that nobody was in, as this one does for a text. For a list ask for its length, because an empty one counts as
something in JavaScript: `({ picked, error }) => (picked?.length ? '' : error)`. Otherwise the line changes when the
page takes over.

## A list in a view

A view draws rows with `createList`, which gets three things: the list **as a function**, the field that tells two rows
apart, and what one row draws. Here the last gifts stand under the line. In `admin/src/catalogs/club/catalog.ts`:

```diff
-import { action, bound, child, choice, defineCatalog, defineComponent, inPage, number, optional, string, when } from '@getforma/a2ui/define';
+import { action, bound, child, choice, defineCatalog, defineComponent, inPage, number, optional, rows, string, when } from '@getforma/a2ui/define';
@@
     note: [optional(child), 'One component under the bar, such as a Text that thanks the last giver.'],
+    gifts: [optional(bound(rows('id', {
+      id: [string, 'What tells two gifts apart, such as "g17".'],
+      name: [string, 'Who gave it.'],
+      amount: [number, 'How much it was.'],
+    }))), 'The last gifts, the newest first.'],
   },
```

And in `admin/src/catalogs/club/Goal.tsx`:

```diff
-import { createShow, h } from '@getforma/core';
+import { createList, createShow, h } from '@getforma/core';
@@
       <p>{() => props.raised} of {() => props.target} {() => props.unit}</p>
+      <ul class="goal-gifts">
+        {createList(() => props.gifts, gift => gift.id, gift => (
+          <li>{() => gift.name}: {() => gift.amount} {() => props.unit}</li> as HTMLElement
+        ))}
+      </ul>
```

In `src/agent.rs` the setting is bound to a place in the data, and two gifts stand there:

```diff
             "give": { "event": { "name": "give", "context": { "amount": { "@path": "/gift" } } } },
+            "gifts": { "@path": "/gifts" },
@@
         .data("/people", json!(bill.people))?
+        .data("/gifts", json!([{ "id": "g2", "name": "Ben", "amount": 20 }, { "id": "g1", "name": "Ada", "amount": 50 }]))?
```

Under the line a person sees `Ben: 20 euros`, and then `Ada: 50 euros`. The server draws the rows too, so they are in
the first HTML. When an agent leaves `gifts` out, the list is empty.

Read the fields of a row in functions too, as in `{() => gift.amount}`. They then follow the data when the agent
changes it, and the row itself stays.

These stop the build with [`BUILD-610`](troubleshooting.md#when-you-build): a list that is no function, as in
`createList(props.gifts, ...)`, a `createList` without the field that tells two rows apart, and `props.gifts.map(...)`.
A key that is no field of the row, as in `gift => gift.id + gift.name`, stops it with
[`BUILD-612`](troubleshooting.md#when-you-build), and a row that is not one element with
[`BUILD-613`](troubleshooting.md#when-you-build).

### A row that looks different

A row that looks different from the others has a yes or no of its own among the fields of `gifts`, such as
`late: [boolean, 'Whether it came late.']`. Write it into an attribute, `<li data-late={() => gift.late}>`, and style
`[data-late="true"]`: for a no the attribute is not there. To draw a part only for some rows, put
`createShow(() => gift.late, ...)` inside the row.

What a rule works out for each row has the list in its name on both sides, as in
`'gifts.mark': when('gifts.late', { true: 'late', false: 'in time' })` under `derive`. The row reads `gift.mark`.

### A row that a person presses

The button of a row has `data-key={() => gift.id}`, and the handler gets that as `key`. To tell the agent which row it
was, give the component a bound setting for it, and an action that brings it:

- `picked: [optional(bound(string)), 'The id of the gift that was pressed. Bind it.']`
- `pick: [optional(action('pick', { gift: 'picked' })), 'Raised when a person presses a gift.']`

The handler writes first and raises then, because `raise` takes no value. In `Goal.tsx` a press on a row is a press on a
button too, so `click` takes `key` and `set` as well, `click({ event, key, set, raise })`, and begins with
`if (key) { set('picked', key); raise('pick'); return; }`. The agent binds `picked` to a path, such as `/picked`, and
`reply` reads the id with `press.text("gift")` of `turn.pressed("pick")`.

## A component inside another

`note` above is a `child`: the agent writes the id of another component into it, and the view puts what that one
drew into its markup, with `{props.note}`. It can be of any catalog that the page has, such as a `Text` of the Basic
Catalog. `children` takes a list of ids, or one component for each item of a list in the data, and the view places
`{props.children}`. `allowedParents` and `allowedChildren` of `defineComponent` name what a component may stand in
and hold, and a model is told.

In a list, one component is drawn for each row, and the agent has to know which one was pressed. Give the component a
setting for that, bind it to the id in the row, and let the action bring it. So `action('give', { amount: 'amount' })`
becomes `action('give', { amount: 'amount', fund: 'fund' })`, and the agent binds `fund` to `path("id")`.

The two files as they are now stand in
[`e2e/agent-ui/guides/components`](../../e2e/agent-ui/guides/components/src/catalogs/club/catalog.ts).

## On the server

The build wrote five files into `generated`. `catalog.json` is the catalog as a document of the standard, and
`server.json` has the rules of `derive` for the server. `types.ts` is for your views, `page.ts` for the script of the
page, and `instructions.md` for a model. Commit them. The build also compiled each view for the server.

Of the list in `src/main.rs`, the first catalog is that of every surface. A component of another one names its own,
which is the `@catalogId` in the JSON above. A server whose list has a catalog that the build did not name does not
start, and says which views are missing.

JSON is checked when the screen is made. With builders the compiler checks it, and they write the `@catalogId`
themselves. They are written when the server is built, by a file `build.rs` beside `Cargo.toml`:

```rust
fn main() -> std::io::Result<()> {
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap_or_default());
    forma_a2ui::build::write_builders("admin/src/catalogs/club/generated/catalog.json", out.join("club.rs"))
}
```

`Cargo.toml` gets the crate once more for that script: `forma-a2ui = { version = "=0.1.0", features = ["build"] }`
under `[build-dependencies]`. And `src/agent.rs` brings the file in:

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

A setting that the catalog does not have is no method. A required one that was forgotten does not compile either:
without `.target(5000)` the compiler says that `Goal` is no component yet. `GoalGive::new()` is the event that the
catalog declared. It binds its `amount` to the place that the setting `amount` is bound to, so nobody writes that
path twice. A choice is an enum with the name of the component and of the setting: `.unit(GoalUnit::Hours)`. `path` is
of `forma_a2ui::typed`.

`reply` takes the press as any other, with `turn.pressed("give")`. The catalog says that `amount` is a number, and the
conversation holds a press to that: a text in its place is refused before `reply` is called. Which number is a gift is
still yours to say. The whole agent is [`components.rs`](../../crates/forma-a2ui/tests/guides/components.rs), where
tests run the Rust of this page.

## What a model reads

A model is told of your catalog with the text that the build wrote, `generated/instructions.md`. The kit takes it beside
the document, with `with_catalog`, as in
[a model draws the screen](models.md#a-second-catalog-a-table-from-your-records). This is all that the text says of the
component:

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
  gifts?: {
    id: string  // What tells two gifts apart, such as "g17". No two rows share it.
    name: string  // Who gave it.
    amount: number  // How much it was.
  }[] | DataBinding | FunctionCall  // The last gifts, the newest first.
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
- **Keep it short.** The text goes out with every request to the model: for this catalog it is 2,978 bytes, of
  which the component is 983.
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

`plainText` shows a text as it is written, where the Text of the package reads Markdown. Tell the server the same, with
`plain: &["Text"]` in the `Options` of its `Setup`, as
[the first response](first-response.md#what-both-sides-have-to-say-the-same) has it. Without that it writes headings
into the first HTML, and the page draws the surface again without them. A whole component of your own in place of one of
the 18 is written against the layer below:
[a catalog without the Forma build](by-hand-page.md#a-catalog-without-the-forma-build).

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
| `derive` | No. It is in `server.json` and in the script of the page, and not in the document |

Two commands of `@getforma/cli` read the folder. `forma catalog check` is made for CI, and writes nothing. It finds
generated files that are out of date, and a published catalog that changed. It also finds a file in `published` that
was edited or deleted since the last commit. `forma catalog diff` compares the last release with what you have now.
After a new choice and a better sentence it says, among other lines:

```text
for a page and for a model:
  Goal.unit can now be "days" (an older page may refuse it)
for a model only:
  Goal.raised the sentence was "What came in so far." and is "What came in so far, in the unit."
an older page may refuse what a server with the newer document sends
```

### An older page and a newer server

After a release with `v2`, a tab that was opened before still has the page of `v1`. It names its catalogs in every
request, so the server sees that the page has another version of the club's catalog than it draws with. It refuses
each request of that page with
[`A2UI_CATALOG_MISMATCH`](troubleshooting.md#a-page-of-another-release-and-a-thread-that-cannot-be-read): a sentence, a
press, an answer to a question, and what a page asks for when it opens. `reply` is not called, and nothing of the thread
changes. The person reads `This page is out of date.`, with the button that loads the page again, and what they typed is
still in its field. Then they have the page of `v2`, with the thread as it was. Your log has `A2UI_CATALOG_MISMATCH`,
with the version that the page has and the id that the server draws with.

A page that has no catalog at all in common with the server is refused in the same way, and its person reads the
same. A page that names no version of the club's catalog is not refused: it may be a page of yours that was built
without it. [The first response](first-response.md#what-both-sides-have-to-say-the-same) has what such a page gets.

## What does not work yet

- **A server draws with one version of a catalog.** Nothing builds the views and the builders of `published/v1.json`
  beside those of `v2`, so a page of the version before has to be loaded again, as above.
- **`forma catalog check` and `diff` stop at a `build.ts` that names `'@getforma/a2ui/basic'`**, also beside your own
  file. That is why the change at the top of this page takes the name out. The build itself takes both.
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
