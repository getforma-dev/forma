# A board for an operator who asks about numbers

The stations of a bicycle hire: two figures and a table, drawn by the server into the first response. The records
are invented, and they are in the application's own store.

```bash
node examples/agent-ui/board/build.mjs
cargo run --manifest-path examples/agent-ui/board/server/Cargo.toml
```

| Say or do | What it shows | Where |
|---|---|---|
| Look at the page | A `Figure` and a `Table` of the catalog Forma Data in a surface of the Basic Catalog. The page loads both catalogs, and the build names both | `screen` in [`agent.rs`](server/src/agent.rs), [`assistant.ts`](src/assistant.ts), [`build.mjs`](build.mjs) |
| Press a heading, or **Show more rows** | The press goes to the agent, and the rows come again from the store. The page never sorts: it has a part of the rows | `reply` in `agent.rs` |
| Say `busiest`, `empty`, `full`, or the name of a station | A sentence from the store, beside the table | `reply` |

**A thread remembers nothing.** `type State = ()`, and the screen is read from the store for every request, so no
number on it is older than the store. How one operator looks at the table is in the store too, by who they are.
`Dataset` of `forma-a2ui` makes the table from the records: it sorts all of them, then cuts, and says how many there
are.

```rust
        Ok(Dataset::from_records(columns, &self.stations)?
            .sorted_by(view.by, order)?
            .first(view.rows)?
            .source("the hire's own records"))
```

`forma_a2ui::data` has the catalog for the server: its document, the two builders, and what a model is told of it. A
component of it is bound to what the application placed, and no agent writes a number:

```rust
        .add("rides", data::Figure::new().label("Rides today").figure(path("/app/rides")))?
```

In the script of the page it is one more catalog, and in the build one more name:

```ts
  catalogs: [basicCatalog, dataCatalog],
```

So a second catalog is named in three places: `catalogs` of the build, `Setup::catalogs` of the server, and `catalogs` of
the page's script. When the log of the server says that a catalog "is not here", one of the last two lacks it. `REPLY_FAILED` lists
those that both have.

## With a model

```bash
ANTHROPIC_API_KEY=your-key cargo run --manifest-path examples/agent-ui/board/server/Cargo.toml --features model
```

The board stays as it is, and a model answers what is said, in place of the rules: `where do I take bicycles first`. It
draws with both catalogs on one small screen, under the question: a heading and a sentence of the Basic Catalog, and a
`Figure` or a `Table` of Forma Data. The application places what they show, in `answer`:

```rust
        tables.iter().fold(drawing, |drawing, (name, sentence, table)| drawing.with_dataset(*name, sentence, table))
```

**The model is told no number and no name of a station.** Of a table it gets one line, and binds to it:

```text
/app/empty: Dataset, "Stations in order: the first one has the fewest bicycles". 5 of 36 rows. "Station" (text), "Bicycles" (number, ascending)
```

There is one answer on the page, and it belongs to the last question: a new question takes it away before the model is
asked. An answer that is not valid goes back to the model twice. After that the person is told that the assistant could
not finish. The board is as it was, and no answer stands under the question.
