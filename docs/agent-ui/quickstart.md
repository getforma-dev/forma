# Quickstart: a tip calculator, and five changes to it

**Experimental, and not published yet.** Until the first release the packages come from a clone of the repository.
One section below has those lines, apart from the rest.

You start with an empty folder. At the end an application runs on your machine in which an agent splits a bill, and
you have changed five things about it, one edit each. Plan ten minutes, most of them for the first build. You need no
key and no account.

## What you need

- Rust 1.85 or later, with Cargo.
- Node 24.22 or a later 24, with npm. The repository asks for it, and until the first release you build in it.
- A browser.

## Get the starter

The starter is a small application: a server in Rust, a page, and an agent that works by rules.

### Before the first release

The starter is not offered by `create-app` yet, and no package is on a registry. So you build the packages once, from
a clone, and take the starter out of it. For this you also need git.

```bash not-run="the test runs in the clone that these lines make"
git clone https://github.com/getforma-dev/forma.git
cd forma
npm ci --ignore-scripts
npm run build
cd ..
```

Then, in the folder that now holds `forma`:

```bash
node forma/e2e/agent-ui/take-starter.mjs tip-calculator
cd tip-calculator
```

That makes two folders. `tip-calculator` is your application. The name is yours to choose, and it goes into its
`Cargo.toml`, `admin/build.ts` and README. `archives` beside it holds the packages and crates of the clone, packed as
a registry will have them. Your application names them by their path, so leave `archives` where it is.

An application of your own installs the same files, and commits them. It does not need the starter: these lines pack
them from the clone. Begin in the folder that holds `forma`, and write the name of your application for `my-app`:

```bash not-run="the last line asks the registry, and a test runs the ones before it"
mkdir -p my-app/vendor
cd forma
npm pack --pack-destination ../my-app/vendor -w packages/ag-ui -w packages/a2ui
cd ../my-app
npm install @getforma/core ./vendor/getforma-ag-ui-0.1.0.tgz ./vendor/getforma-a2ui-0.1.0.tgz
```

`@getforma/core` 3.2 or later stands beside the two packages. For tables and figures, `@getforma/a2ui-data` is a third:
add `-w packages/a2ui-data` to the line that packs, and `./vendor/getforma-a2ui-data-0.1.0.tgz` to the line that
installs. A page that a server draws, and a catalog of your own, need `catalogs` in the build, which the released
`@getforma/build` does not have: install the archives of the build and of the compiler too, from the same commit. They
are `-w packages/build -w packages/compiler` in the line that packs, and go in with `npm install --save-dev`. Whoever
took the starter has all of them in `archives/npm` already.

npm cannot install one folder of a git repository, so a git address does not work here. Whoever wants
`@getforma/ag-ui` alone packs that one: `npm ci` needs the whole repository, and `npm run build -w packages/ag-ui` is
enough of a build.

The crates come from the clone too, by their path. In the folder of your application, which has a `Cargo.toml`:

```bash
cargo add --path ../forma/crates/forma-a2ui --features basic,conversation
cargo add --path ../forma/crates/forma-ag-ui --features axum
cargo add --path ../forma/crates/forma-server
cargo add --path ../forma/crates/forma-ir
```

Without a clone beside it, write `git = "https://github.com/getforma-dev/forma"` and `rev` with a commit in place of
each `path`, the same commit for all four. The starter does neither: its `Cargo.toml` has the versions of the first
release, and its `.cargo/config.toml` points each crate at `archives/crates`.

With the first release this section becomes one command of `create-app`, `archives` goes, and Node 22 or later is
enough.

## Run it

```bash
cd admin && npm ci && npm run build && cd ..
cargo run
```

The first line builds the page, and the second builds the server and starts it. The first build of the server
compiles everything under it and takes a few minutes. After a change it takes seconds.

Open `http://127.0.0.1:3000`. Under the heading **Split the bill** stands the agent's screen, in a frame with the
label **Assistant**:

```text
24.15 each
84.00 and 15 % tip is 96.60, between 4
The bill          84.00
Tip, in percent   15
People            4
[ Split it ]
```

Try three things.

1. Change **The bill** to `120` and press **Split it**. The first line becomes `34.50 each`.
2. In the field at the bottom, say `94 for 3 with 20% tip`. The screen follows, with `37.60 each`, and the agent
   answers in words: `112.80 with the tip, between 3: 37.60 each.`
3. Load the page again. The bill is still 94.00: the server remembers the conversation, and the screen is already in
   the HTML that it sends. It is there with scripts turned off too.

The server listens on your machine alone. `FORMA_PORT` picks another port, as in `FORMA_PORT=8080 cargo run`, and
Ctrl-C stops it.

## Where things are

| File | What it is |
|---|---|
| `src/agent.rs` | The agent: what it remembers, the screen that it draws, and what it does with a press or a sentence |
| `src/main.rs` | The server: the page, who somebody is, and how it starts |
| `admin/src/app.tsx` | The page as the server draws it, with an empty element for the agent's screen |
| `admin/src/assistant.ts` | The script of the page, which talks with the agent |
| `admin/src/app.css` | Your own look |
| `src/model.rs` | A model in place of the rules. It is only built when you ask for it |

## Five changes

Each is one edit. After an edit in `src`, stop the server and start it again with `cargo run`. After an edit in
`admin`, run `npm run build` there first, because the server carries what that build wrote. Then load the page again.

### 1. The agent's name

In `src/main.rs`, in the `Setup`:

```diff
-        label: "Assistant",
+        label: "Bill",
```

The frame around the agent's screen now says **Bill**. The label is the page's own. No agent, and no model behind
it, can change it or cover it, so a person always knows which part of the page an agent drew.

### 2. A word on the screen

In `src/agent.rs`, in the function `screen`:

```diff
-        .add("split_label", Text::new().text("Split it"))?
+        .add("split_label", Text::new().text("Share it"))?
```

The button now says **Share it**. Every component of the screen is one such line: an id, the kind of component, and
its settings. The button itself is the line above this one, and it names `split_label` as its child.

### 3. One more component

In `src/agent.rs` again, name a new component in the list of `root`, and add its line under that one:

```diff
-        .add("root", Column::new().children(["each", "sum", "line", "amount", "tip", "people", "split"]))?
+        .add("root", Column::new().children(["each", "hint", "sum", "line", "amount", "tip", "people", "split"]))?
+        .add("hint", Text::new().text("Rounded up to a cent."))?
```

`Rounded up to a cent.` now stands under `24.15 each`. The list of `root` says what is on the screen and in which
order. A component that no list names is a mistake, and the server then draws nothing of the screen. Its log names the
component. The 18 components of the standard's Basic Catalog are in `forma_a2ui::basic`. A setting that one does not
have does not compile: `Text::new().colour("red")` stops the build, because there is no method named `colour`.

### 4. A colour

In `admin/src/app.css`:

```diff
-  --accent: light-dark(#1b6b58, #74d6b6);
+  --accent: light-dark(#7a1f5c, #f0a8d8);
```

Run `npm run build` in `admin`, then `cargo run`. The button is now plum on a light page and pink on a dark one. The
agent's screen takes its colours from the five names at the top of that file and its font from the page. An agent
cannot set a colour: the look is yours.

### 5. A rule of your own

First say `60 by 4` to the agent as it is. It answers `4.60 with the tip, between 4: 1.15 each.`, because its rules
do not know the word "by" and take the 4 for the bill. The rules for a sentence are the function `hear` in
`src/agent.rs`:

```diff
-        } else if ["for", "between", "among"].contains(&before) || after.starts_with("people") {
+        } else if ["for", "between", "among", "by"].contains(&before) || after.starts_with("people") {
```

Now `60 by 4` gives `17.25 each`, and the answer `69.00 with the tip, between 4: 17.25 each.`

You have now been in all three places of an agent by rules: `screen`, which draws, `hear`, which reads a sentence,
and `reply`, which calls both. `reply` is what the agent does with one request, and
[A conversation](conversation.md) is about that function and its other half on the page.

## See what travelled

Run `npm run dev` in `admin` in place of `npm run build`. It keeps running and builds again when a file changes, so
leave it there and start the server in a second terminal. Then press **Inspector** in the corner of the page. It lists
each run with its events, and each screen with its components.

When you are done, stop `npm run dev` with Ctrl-C and run `npm run build`. Until then the page is the build for
development, which is several times as large.

## A model in place of the rules

Rules match words, as the fifth change showed. A model reads the sentence. The starter has one file for that,
`src/model.rs`, which calls the Messages API of Anthropic.

**What is needed.** A key for that API, and the feature `model`:

```bash
ANTHROPIC_API_KEY=your-key cargo run --features model
```

The page then starts without a screen, because a model draws when it is asked. Say
`Ana had no wine, so she pays 12 less`, and the model draws a screen for that. A press on what it drew goes to the
model too.

**What it costs.**

- The feature builds an HTTPS client into the server, so the first build with it takes longer.
- Each sentence and each press is at least one request to the model, and up to three when what it draws has to be
  corrected. Your provider bills you for each. Every request carries the description of the 18 components and the
  conversation so far: about 25,000 bytes before anybody has said a word.
- A person waits for each answer. In our recordings of 2026-12-25, with this catalog and one other, three models took
  between 5.6 and 7.6 seconds at the mean until a valid screen stood
  ([the method and the numbers](../../evals/agent-ui/README.md)).
- The model is `claude-opus-5-6`. `ANTHROPIC_MODEL` names another, such as `claude-haiku-5-5`. An organization with
  zero data retention may not be able to use the default.

**What is sent, and what never is.**

| Sent to the API | |
|---|---|
| The key | In one header, to one address: the API's own, or the one that `ANTHROPIC_BASE_URL` names. A redirect is not followed |
| What the application is for | The sentence `ABOUT` in `src/agent.rs`, with the description of the components |
| What was said in this conversation | The sentences of the person, and those of the agent |
| A press | As a sentence: `The person pressed "round_up".`, with what the model wrote into the button and what the person typed into the fields that the button names |
| What is on the screen now | So that the model can change it |

The key is never logged, never stored, and never sent to a page. Nothing of another person's conversation is in a
request. What the model sends back is data, and the server checks it: a screen that is not valid is sent back to the
model with what is wrong, twice at most, and never reaches a page.

When the API does not answer, the person reads
`The assistant could not finish. Look at the page before you try again.` The reason is in the log of the server,
and no page gets it.

## Before it leaves your machine

- **Everybody is one person.** `You` in `src/main.rs` stands in for your sign-in, so every visitor has the same bill.
- **The conversations are in memory**, and are gone when the server stops.
- **With a model, whoever reaches the page spends your key.**

[The checklist](security.md#the-checklist) is the whole list.

## Where to go from here

- [A conversation](conversation.md): what `reply` and the script of the page can do, and what happens on a reload,
  in a second tab, and when the connection is lost.
- [Two larger examples](../../examples/README.md): an assistant that asks before it acts, and a board with tables
  and figures.
- [The index](README.md#the-guides) has all guides.
