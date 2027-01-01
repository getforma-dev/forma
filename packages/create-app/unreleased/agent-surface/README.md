# {{PROJECT_NAME}}

A page whose first response already shows a screen that an agent drew, and a field to talk to it. The agent splits a
bill. It works by rules, in one file, and needs no key.

## Run it

```bash
cd admin && npm ci && npm run build && cd ..
cargo run
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Move a slider and press **Split it**, or say
`94 for 3 with 20% tip`. The screen is in the HTML that the server sends, so it is there with scripts turned off too.
The server listens on your machine alone, and `FORMA_PORT` picks another port.

To see what the agent sent, run `npm run dev` in `admin` in place of `npm run build`, start the server again, and
press **Inspector** in the corner of the page.

| File | What it is |
|---|---|
| `src/agent.rs` | The agent: what it remembers, the screen it draws, and what it does with a press or a sentence |
| `src/main.rs` | The server: the page, who somebody is, and how it starts |
| `admin/src/app.tsx`, `admin/src/assistant.ts` | The page, which the server draws, and its script, which talks with the agent |
| `admin/src/app.css`, `admin/build.ts` | Your own look, and the build |
| `src/model.rs` | A model in place of the rules. Only built when you ask for it |

## Change how it looks

The screen is the function `screen` in `src/agent.rs`. Each component is a line, such as the words on the button, and
the first line says which stand on the screen, in order:

```rust
        .add("split_label", Text::new().text("Split it"))?
```

Change the words, run `cargo run` again, and load the page. For one more component, write `"hint", ` into the list of
`root`, and under that line `.add("hint", Text::new().text("Rounded up to a cent."))?`. The 18 components of the
standard's Basic Catalog are in `forma_a2ui::basic`, and a setting that a component does not have does not compile.

The agent's name, above its screen, is `label: "Assistant"` in `src/main.rs`. The colours are five lines at the top of
`admin/src/app.css`, and `--accent` is the button's. After a change in `admin`, run `npm run build` there first.

## Change what the agent does

What the agent does with one request is the function `reply`, and its rules for a sentence are in `hear`:

```rust
        } else if ["for", "between", "among"].contains(&before) || after.starts_with("people") {
            bill.people = within(number, 1, MOST_PEOPLE);
```

Add `"by"` to the list, and `60 by 4` is a bill of 60 between four. For a second button, give it an action of its own on
the screen, `Event::new("again")`, and ask at the start of `reply`, before `bill`: `let again = turn.pressed("again").is_some();`.
`Bill` is what the conversation remembers. It is the server's: `turn.show()` saves it and sends the page what changed,
and no page can send one of its own.

## Put a model in

```bash
ANTHROPIC_API_KEY=your-key cargo run --features model
```

The page then starts without a screen, and the model draws one for what you say: `Ana had no wine, so she pays 12
less`. What it is told of its work is `ABOUT` in `src/agent.rs`. The model is `claude-opus-5-6`. An organization with
zero data retention may not be able to use it, and `ANTHROPIC_MODEL` names another, such as `claude-sonnet-5-6` or
`claude-haiku-5-5`. `ANTHROPIC_BASE_URL` names another address than the API's own, such as a gateway of yours.
`src/model.rs` is the call to the API. `forma-a2ui` tells the model what it may draw, checks every message that it
writes, has a wrong answer corrected, and draws nothing that is not valid. The key is read from the environment and
sent in one header, to that address alone, and never logged or stored. Without the feature nothing of this is compiled.

When the API does not answer, the page says only that the assistant could not finish. The reason is in the log of the
server, by the line `tracing::warn!("{why}")` in `src/model.rs`.

## Before it leaves your machine

- **Everybody is one person.** `You` in `src/main.rs` stands in for your sign-in, so every visitor has the same
  bill. Give `owner_key` what your sign-in knows, and each person has a conversation of their own.
- **`origin` in `src/main.rs` is the address that people open.** At another one the screen is drawn twice and what was
  typed is lost. Any other name than it and this machine's own gets a 403, so no site can point its name here and read the bill.
- **The conversations are in memory**, and are gone when the server stops. `MemoryThreadStore` is the line to change.
- **With a model, whoever reaches the page spends your key.** Sign people in first, and give the endpoint a budget.
- Commit both lockfiles, and build the page before the server: the binary embeds `admin/dist`.

## Where to go next

- [A conversation in one trait](https://github.com/getforma-dev/forma/blob/main/crates/forma-a2ui/README.md#a-conversation-in-one-trait), and [in one call](https://github.com/getforma-dev/forma/blob/main/packages/a2ui/README.md#a-conversation-in-one-call) on the page: everything that `reply` and `conversation` can do.
- [Two larger examples](https://github.com/getforma-dev/forma/tree/main/examples): an assistant that asks before it acts and writes a second screen, and a board with tables and figures.
- [Components of your own](https://github.com/getforma-dev/forma/blob/main/packages/a2ui/README.md#components-of-your-own), when the 18 are not enough.
