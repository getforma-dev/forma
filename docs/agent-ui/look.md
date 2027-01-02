# How it looks, and how it sounds to a person who does not see the page

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

What an agent draws stands in your page, so it has to look like your page. An agent cannot set a colour, a font or a
size: the look is your stylesheet, and this page says which names it reads. Its example is the front desk of a guest
house, whose page is the colour of paper, with green for what can be pressed and headings in a serif. The second
half is what nobody sees: what a screen reader says of a surface, where the focus goes when the agent changes the
screen, and what is left for you to check.

You have done the [quickstart](quickstart.md), whose fourth change set one colour. The files here are those of its
starter: `admin/src/app.css`, and the list `cssEntries` of `admin/build.ts`.

## The smallest that works

A surface reads five names of your page. Set them once, each for a light page and for a dark one:

```css
/* src/app.css */
:root {
  color-scheme: light dark;
  --bg: light-dark(#fbf7ef, #1c1a17);
  --fg: light-dark(#2a241c, #efe9dd);
  --muted: light-dark(#6b6155, #b3a998);
  --accent: light-dark(#2f5d46, #9fd3b6);
  --border: light-dark(#ded5c4, #3a352d);
}

body {
  background: var(--bg);
  color: var(--fg);
  font: 1rem/1.5 system-ui, sans-serif;
}
```

The screen of the agent now stands on paper, in the font of the page. Its main button is green with white words.
On a dark page the button is pale green, and its words are black. The colour of the words is worked out from the
colour under them, so you set one and not two.

The build joins two stylesheets into one, in `cssEntries` of `admin/build.ts`: `basic.css` of the package first,
then yours. Without `basic.css` everything is there and can be used, and nothing is arranged.

In an application of your own, `import '@getforma/a2ui/basic.css';` in the script of the page does the same. The build
links it to the page before your stylesheet, so yours has the last word. Beside Tailwind one more line says in which
order the two count: see [below](#beside-tailwind).

## The names

The five names are those of any Forma page. A surface has more, which are the names of the standard's own web
renderers. It reads each of them first, and the five only where you did not set one:

| Name | What it sets | Without it |
|---|---|---|
| `--a2ui-color-background`, `--a2ui-color-on-background` | The surface and its text. Set both | `--bg` and `--fg` |
| `--a2ui-color-primary`, `--a2ui-color-on-primary`, `--a2ui-color-primary-hover` | A main button, a chosen option, the open tab, the words on them, and the button under the pointer | `--accent`, and white or black |
| `--a2ui-color-secondary`, `--a2ui-color-surface` | An ordinary button, and a Card. Each has an `on-` name for its text, and the button a `-hover` | Tints of the text colour |
| `--a2ui-color-input`, `--a2ui-color-on-input` | A field, and the text in it | The background of the surface, and its text colour |
| `--a2ui-color-border`, `--a2ui-border-width`, `--a2ui-border-radius` | Every line, edge and corner | `--border` for a line that divides, 1 pixel, and half a rem |
| `--a2ui-color-muted`, `--a2ui-color-error`, `--a2ui-color-focus` | A caption and a hint, a rule that failed, the ring of the focus | `--muted`, a red, and the text colour |
| `--a2ui-grid-base`, `--a2ui-spacing-xs` to `-l` | Space. The base is the middle step, and the others halve and double it | Half a rem |
| `--a2ui-font-size`, `--a2ui-font-scale`, `--a2ui-font-size-s` to `-2xl` | The size of text, the step from it to a caption and to a heading, and each size by itself | The size of your page, and 1.2 |
| `--a2ui-font-family-title`, `--a2ui-line-height-headings`, `--a2ui-line-height-body`, `--a2ui-font-family-monospace` | The family and the lines of a heading, the lines of a text, and the family of code | Those of your page, 1.2, and a monospace family |
| `--a2ui-top` | The height of a header that stays at the top of your page. The label of a surface stays in sight below it | 0 |
| `--a2ui-text`, `--a2ui-accent` and five more | Nothing: a surface sets them, for [a component of your own](#a-component-of-your-own) to read | |

Some pages use `--accent`, `--border` or `--muted` for something else: a length, or a pale background, as
`--muted` and `--accent` are in shadcn/ui. A caption or a borderless button would then be too faint to read. Set
`--a2ui-color-primary`, `--a2ui-color-border` and `--a2ui-color-muted`, which are read first.

The desk wants square corners, less air between the parts, and headings in a serif:

```css
/* src/app.css */
:root {
  --a2ui-border-radius: 2px;
  --a2ui-grid-base: 0.375rem;
  --a2ui-font-family-title: Georgia, "Times New Roman", serif;
}
```

Space is how dense a screen is: with a smaller base the same form is shorter, and nothing in it is smaller. Text has
no name for its size because it has the size of your page. A person who made their text larger has a larger surface
too: a button grows with its words, and is never lower than 24 pixels.

## Dark and light

A surface has the scheme of your page. Declare `color-scheme: light dark` on `:root`, as above, and it follows what
the person chose in their system. A page that is dark by its own colours and declares nothing gets white surfaces:
declare `color-scheme: dark`.

The class `a2ui-dark` or `a2ui-light`, on a surface or on anything around it, fixes the scheme of what is inside.
The five names are not read under such a class, because your page wrote them for its own scheme. Give such a surface
its colours with the `--a2ui-color-` names.

## The frame, and its label

Every surface stands in a frame with a label, here **Front desk**. The frame and the label are the page's own. They
say which part of the page an agent drew, and no agent can change them, cover them or take the name for something of
its own. The label stays in sight at the top of the window while any of its surface is, so a long screen never
scrolls away from its name. Only a film that a person makes as large as the screen stands over it, until they leave:
[what to do if you want none](security.md#a-film-on-the-whole-screen).

| Class | What it is |
|---|---|
| `a2ui-surface` | The frame. It is a `section` with the label as its name |
| `a2ui-surface-label` | The label, a line at the top of the frame |
| `a2ui-surface-content` | The box that everything of the agent is in. Nothing that an agent draws leaves it |
| `a2ui-surface-notice` | A sentence of the page under what the agent drew, when a part is missing. It is there and empty before |
| `a2ui-placeholder` | The room that is kept for a part that has not come |
| `a2ui-surface-layer` | The box around an open dialog, over the rest of its surface |
| `a2ui-questions`, `a2ui-questions-text` | What the agent stopped to ask, and its sentence. Each question in it is an `a2ui-surface`. It is there and empty when nothing is asked |
| `a2ui-status`, `a2ui-status-text` | One sentence while a screen is being made, on a page that draws it: [a page by hand](by-hand-page.md#the-bridge-and-its-requests) |
| `a2ui-media-notice`, `a2ui-count` | The line of a player, whose sentence is hidden while there is something to play. And how many options the filter of a ChoicePicker leaves |
| `a2ui-surface-news` | The line that is only heard. It hides itself, so leave it alone |

A component that the agent hid from a screen reader is drawn and cannot be used. It matches
`[data-a2ui-id][inert][aria-hidden="true"]`, and `basic.css` gives the controls in it the look of a button that does
nothing. In one element the surfaces come first, then what is being made, then what the agent asks, each with a
margin above it but the first. If the element has a `gap`, take the margin away:
`.a2ui-surface, .a2ui-status, .a2ui-questions { margin: 0; }`.

The label is `label` of the `Setup` on your server. Style it as you like, and leave it there: a person who cannot
tell your words from an agent's has no reason to trust either.

## Your own stylesheet over ours

All of `basic.css` is in one cascade layer, `a2ui`. A rule of yours that is in no layer wins over it, whatever its
selector, and needs no `!important`. The desk writes its label in small capitals, and gives one component of one
screen a look of its own, by the id that the agent gave it:

```css
/* src/app.css */
.a2ui-surface-label {
  font-variant-caps: all-small-caps;
  letter-spacing: 0.06em;
}

[data-a2ui-id="total"] {
  font-size: 1.5rem;
}
```

**If your page has a reset**, such as `* { margin: 0; padding: 0; border: 0 }`, put it into a layer. In no layer it
wins over all of `basic.css`, and fields and buttons lose their edges. The first line that names a layer gives it its
place, so that line has a file of its own, which stands first in `cssEntries`:

```css
/* src/layers.css */
@layer reset, a2ui, app;
```

And the list in `admin/build.ts`:

```diff
-  cssEntries: [{ input: ['node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css'], outfile: 'app.css' }],
+  cssEntries: [{ input: ['src/layers.css', 'node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css'], outfile: 'app.css' }],
```

The build joins the files in their order, and a reset that is a file of its own stands in this list too.
`basic.css` matches only what the package draws: a surface, and the questions and the status that the package can put
beside one. It changes nothing else of your page.

### Beside Tailwind

Tailwind 4 has its reset in a layer, `base`. Unless the order is said first, that layer wins over all of `basic.css`:
fields and buttons have no edge and no padding, and headings have the size of the text. For a page that imports
`basic.css` the build warns of that with [`BUILD-828`](troubleshooting.md#when-you-build), and gives the lines for your
files. With `tailwind: true` the build reads one file. Begin that file with
`@layer properties, theme, base, a2ui, components, utilities;`, then `@import "tailwindcss";` and
`@import "@getforma/a2ui/basic.css";`. A page that imports `basic.css` in its script puts that first line, and nothing
else, in a file of its own, and imports it in the line before: `import './layers.css';`, and then
`import '@getforma/a2ui/basic.css';`.

`properties` is a layer of Tailwind's own, its lowest. In older versions of Safari and Firefox it resets the
variables behind shadows and the like, and named later than here it would take them away from your utilities.

### A component of your own

A view of yours has your class names, and `basic.css` knows nothing of them. On a surface it can read the colours
that the surface worked out, by seven names. They are right on a light and on a dark page, under a class that fixes
the scheme, and on paper, where the names of your page are not:

| Name | What it is |
|---|---|
| `--a2ui-text`, `--a2ui-text-quiet` | The text, and text of less weight, such as a caption |
| `--a2ui-accent`, `--a2ui-on-accent` | The accent, and the colour of words on it: white or black, whichever can be read |
| `--a2ui-line` | A line that divides |
| `--a2ui-surface` | What is behind the component: the surface, or the Card that it stands in |
| `--a2ui-error` | What is wrong |

A surface sets these and reads none of them, so setting one yourself changes nothing of a surface. This is the `Goal`
of [Components](components.md), with its bar, its field and its button:

```css
/* src/app.css */
.goal-bar {
  display: block;
  inline-size: 100%;
  accent-color: var(--a2ui-accent);
}

.goal-give button {
  border: var(--a2ui-border-width, 1px) solid var(--a2ui-accent);
  background: var(--a2ui-accent);
  color: var(--a2ui-on-accent);
}

.goal-give button,
.goal-give input {
  min-block-size: 24px;
  font: inherit;
}
```

The last rule is for a finger. Without it a browser draws the button in its own small font, and lower than 24 pixels.

## What moves, and what holds still

| What | How it moves | For a person who asked for less motion |
|---|---|---|
| The room that is kept for a part that has not come | It breathes, once in about three seconds | It holds still |
| A line along the top of a frame, while a request of the page is on its way | It comes after half a second, so a fast answer shows nothing, and breathes | It comes, and holds still |
| A button, a tab or an option under the pointer | Its colour changes in an eighth of a second | At once |
| A part that arrives | It appears in its place, and what is there is not drawn again | The same |

Nothing slides, and nothing fades in. The line along the top is
`[data-forma-working] > .a2ui-surface > .a2ui-surface-label::after`. If your page shows work in another way, give it
`display: none` and write a rule of your own for `[data-forma-working]`.

## A telephone, large text, and the other ways to read a page

| Where | What a surface does |
|---|---|
| A narrow window | Nothing in a Row is narrower than its longest word. Where its parts have a `weight`, what does not fit side by side goes to the next line. A Row without one scrolls sideways |
| Large text | Every size is in the unit of the text, so a surface grows with it. What a person presses in one of the 18 components is at least 24 pixels high. In a component of your own, that is [your rule](#a-component-of-your-own) |
| Right to left | Space and direction are logical: with `dir="rtl"` on your page a surface is mirrored |
| A forced palette, as in the high-contrast modes of Windows | Backgrounds are gone, so lines and system colours carry every state: the focus, a chosen tab, a button that is off |
| Print | Dark on white, whatever your page is and whatever colours it names. All of a row, of a list and of a long text in a field is on the paper, also what stood out of sight. What only a press makes sense of is not: a button, a tab that is not open, the field that filters a choice, the player of a sound, whose description stays |

On paper a surface reads none of your colours, and the seven names of
[a component of your own](#a-component-of-your-own) are black, grey and white there. What is around the surface is
your page, and prints as your stylesheet says.

In a Row with a `weight`, each child counts with its longest word. A picture, a player, a slider, tabs and a field
count with `8rem`, and so does a text without a weight, unless it is shorter. Anything else without a weight, such as
a Column or a Card, counts with its full width, each text in it on one line: give it a weight if it holds a long text.

## In another language

What the package says itself is English: `Part of this could not be shown.`, the button that closes a dialog, what is
wrong with an entry in the form of a question. A page in another language gives it words of its own, in one file of
JSON. `messages.json` in the folder of `@getforma/a2ui` lists every sentence by its name. Copy it, write your words
behind each name, and keep what stands in braces, such as `{label}`.

| Who | Gets the file as |
|---|---|
| The page | `messages` of `conversation`. The surfaces and the forms of `askPerson` are drawn with it |
| The server | `messages` in the `Options` of its `Setup`, as `Some(include_str!("../admin/src/words.json"))`. It writes two of the sentences into the first HTML |

A name that the file leaves out is said in English, and marked as English for a screen reader. So is an icon without a
word under `icons`, where it is all that a button has. A page that was built with `npm run dev` says on the console
which names those are. Only `working` has no such mark, because it stands in an element of yours. Nothing but
[`showTalk`](conversation.md#what-a-person-says) says it, so a page without that can leave it out, and the console
names it all the same. Your words are read in
the language of the page around them. Only where they are in another one, add a line for it, such as `"lang": "de"`.

Three functions take words of their own, as an argument and not from the file: `tellPerson`, `askPerson` for its two
sentences, and `askYesOrNo`. So does `createDataCatalog` of `@getforma/a2ui-data`. What an agent writes is in the
language that your agent writes in. A page from right to left needs `dir="rtl"` and nothing else.

## What a person hears

A person who does not see the page finds the surface by its frame. It is a region with your label as its name, and the
only one that an agent's screen adds to the page. What is inside has its names from the agent and its roles from the
components. A field is a field with its label, its hint and its error, and a Tabs is a list of tabs. A button that an
agent turned off says why.

| When | What is said |
|---|---|
| The agent puts something new on a screen | `Front desk: new content`, with your label. Once, when it has been quiet for a second |
| It goes on changing the screen | Nothing for five seconds after an announcement. An agent that never pauses is heard once in 30 seconds |
| A text or a number changes in its place, such as a total | Nothing, unless the agent made that component a live region |
| Many small changes come in a row in a live region | The first, and then what the region says when it is quiet. Fifty updates are one or two announcements, of 1,000 characters at most |
| A person types while the agent answers | Nothing talks over their letters |
| A request of the page is on its way | Nothing: a press is confirmed by what comes back. A page that wants a sentence writes one from `talk.client.store.status()` |
| The agent asks a question | That the assistant is waiting for an answer, also to a person who is in a field. The question itself stands in the form, and is not read out. The focus goes to it from a button of a surface, and never out of a field. When nothing more is asked, it goes back to where the person was. When their yes took away the row with the button that they had pressed, it stays at the place of the question |
| A part could not be drawn | The sentence under the surface, `Part of this could not be shown.` |

**The result of a press.** A person presses a button, the total changes, and nothing is said. So make the component
with the result a live region, with one line of its builder:

```rust
/// The total. Whoever does not see the page hears each new one.
fn total() -> Text {
    Text::new().text(path("/total")).accessibility(Accessibility::new().live(Live::Polite))
}
```

`Accessibility` and `Live` are of `forma_a2ui::typed`. Do it for the one line that answers the press, and not for a
whole screen: everything that changes in a live region is read out.

**Headings.** A `Text` draws a heading for a `#` in its Markdown. Your page has the first heading, so tell a model
to begin with `##`, and begin there yourself.

**The focus.** When the agent paints a screen again, a person stays in the control that they were in, with the
cursor where it was. If that control comes a little later, the page waits five seconds for it. If it does not come
back, the focus rests on the nearest part around it that is still there, or on the frame. It never goes to another
control, because the next key that the person presses would be for the wrong one.

**The keyboard.** Everything that can be pressed can be reached with the Tab key, and used with the keys that its kind
has. These are the arrows in a Tabs and on a Slider, and the space key on a CheckBox. Escape closes a dialog, and gives
the focus back to what opened it.

**An agent can add** a label, a description, a live region or `hidden` to any component, with `accessibility` of
its builder. It cannot hide a control that can still be used: what is hidden cannot be pressed either.

## What is yours to check

The package holds its own colours to the contrast that can be read, and its tests read what a browser tells a screen
reader. Four things it cannot know:

- **Your colours.** `--fg` on `--bg`, and `--muted` on `--bg`, need a contrast of 4.5 to 1, and the words on
  `--accent` too. The dark half of each `light-dark` is a second palette to check.
- **Your label.** It is read out with every announcement, so keep it short, and give two surfaces that stand on one
  page two labels.
- **Your own components.** Name each control with a `label`, and put `data-control` on the element that a person
  uses.
- **What it sounds like.** No test hears a page, so listen to yours once, as below.

### Listen to your page

On a Mac, Command and F5 turns VoiceOver on and off. VO below is Control and Option together. Look away from the
screen, and write down where you had to look. If only links and fields take the Tab key in Safari, turn on
`Press Tab to highlight each item on a webpage` in its settings, under Advanced. Without it Tab passes over your
buttons, and that is no fault of your page.

1. **Find the surface.** Press VO and U, and choose Landmarks with the arrow keys. Your label is in the list.
2. **Go through the fields with the Tab key.** Each says its label, and then its hint or its error. While you type you
   hear your letters, and nothing else.
3. **Press a button and wait.** You hear what came of it. If you hear nothing, the component with the result is no live
   region. The next Tab goes on from where you were.
4. **Open a dialog, if you have one.** You hear its name. Tab stays inside, and Escape brings you back to the button
   that opened it.
5. **Do the same with each component of your own.** Every control says what it is for.

The package has a check of its own, for its components and before a release:
[Listening to a surface](../design/agent-ui/A11Y-CHECK.md).

## While a screen arrives, and when a part cannot be drawn

| What happens | What a person sees |
|---|---|
| A request of the page is on its way | After half a second, the line along the top of each frame |
| A part of a screen has not come yet | Nothing, or the room that the agent asked to keep for it |
| The run ends, and a part never came or could not be drawn | `Part of this could not be shown.`, in the frame under what the agent drew. The rest of the screen can be used |
| Nothing of a screen could be drawn | `This could not be shown.` |
| A picture, a sound or a film has no address that the page may load | Its place, and for a player a sentence that it is not available |

Why a part is missing is never on the page. It is in the inspector, and the reason of the server is in your log.

## What does not work yet

- **A dialog that is open prints as it stands on the screen**, in its box. What does not fit into the box is not on
  the paper: close the dialog, or print what opened it.
- **A film prints with the controls of the browser**, which may cover a part of its picture. They are a part of the
  player, and no stylesheet reaches them in every browser.
- **No component of the package draws a link**, so there is no address to print: a `Text` shows a link as its words.
  A link of a component of your own prints with its address after it.

## Where to go from here

- [Components](components.md) writes the view whose bar is styled above.
- [Testing](testing.md#the-inspector) has the inspector, which says why a part is missing.
- `npm run gallery -w packages/a2ui` in the repository shows every component in each state, light, dark and from
  right to left.
- [The index](README.md#the-guides) lists the other guides.
