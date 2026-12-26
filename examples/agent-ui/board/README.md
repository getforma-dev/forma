# A board for an operator who asks about numbers

The stations of a bicycle hire: two figures and a table, drawn by the server into the first response. The records
are invented, and they are in the application's own store.

```bash
node examples/agent-ui/board/build.mjs
cargo run --manifest-path examples/agent-ui/board/server/Cargo.toml
```

| Say or do | What it shows | Where |
|---|---|---|
| Look at the page | A `Figure` and a `Table` of the catalog Forma Data in a surface of the Basic Catalog. The page loads both catalogs, and the build names both | `screen` in [`agent.rs`](server/src/agent.rs), [`page.tsx`](src/page.tsx), [`build.mjs`](build.mjs) |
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

A component of Forma Data in a surface of the Basic Catalog names its catalog, and is bound to what the application
placed. No agent writes a number:

```rust
        .component(
            "rides",
            "Figure",
            json!({ "@catalogId": DATA, "label": "Rides today", "figure": at("/app/rides") }),
        )?
```

On the page it is one more catalog, and in the build one more name:

```ts
  catalogs: [basicCatalog, dataCatalog],
```

With `ANTHROPIC_API_KEY` and `--features model`, a model answers what the rules do not know, with a note of the
Basic Catalog beside the board. A model that draws a table or a figure itself, in one answer with the Basic Catalog,
is not built yet (FORMA-605).
