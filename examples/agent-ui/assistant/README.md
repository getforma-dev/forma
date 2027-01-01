# An assistant that holds a whole conversation

It looks after what a person pays for every month. The first response already shows the subscriptions, and from then
on the page and the agent talk: in words, in screens, and with one question.

```bash
node examples/agent-ui/assistant/build.mjs
cargo run --manifest-path examples/agent-ui/assistant/server/Cargo.toml
```

| Say or do | What it shows | Where |
|---|---|---|
| Press **Cancel**, or say `cancel the gym` | The agent asks before what cannot be undone. The run ends with the question, and the next request brings the answer | `reply` in [`agent.rs`](server/src/agent.rs), and `askYesOrNo` in [`assistant.ts`](src/assistant.ts) |
| Say `what does a year cost` | A second screen that is written piece by piece while the first one stays | `year` and `parts` in `agent.rs` |
| Say `check the prices` | An agent that takes long, and what the page says meanwhile | `working` in [`beside.ts`](../beside.ts) |

The question is asked like this. It is remembered before it is asked, so the answer acts on what the thread has:

```rust
        turn.state.asked = Some(name.clone());
        turn.show().await?;
        turn.ask([Interrupt {
            id: format!("{}/cancel", turn.input.run_id()),
            reason: "approval".to_owned(),
            message: Some(format!("Cancel {name}? It ends today and cannot be brought back.")),
            ..Interrupt::default()
        }]);
```

And the second screen is written like this, one message of the standard after another:

```rust
    for part in parts(&lines, &all) {
        page.check(&part)?;
        turn.write("year", &page, &[part]).await?;
        assistant.pace.step().await;
    }
    // Written to its end: only now can its button be used.
    turn.written("year", &page).await
```

## What a person sees when the page is loaded again

A reload, Back, and a second tab of the same person all load the page anew. The document has the first screen as the
thread has it, and the page asks the server for the rest.

| The moment | After a reload or Back | In a second tab |
|---|---|---|
| The agent has asked | The question is there again, with its buttons | The same. The answer of one tab is the answer. The other one still shows the question: the same answer from it does nothing a second time, and another one is refused with "This question is not open any more." |
| The second screen is being written | The run ends with the page that asked. What was written of the screen is taken away, the sentence stands without an answer, and the page says that the assistant did not finish: ask again | "The assistant is still working on what was asked before." What is typed meanwhile is not sent. Then all of the second screen |
| The second screen is written | It comes back whole, after the first one: it is the thread's and not in the document | The same |
| The agent takes long | The run ends with the page that asked, and the sentence stands without an answer | It waits, as above, and then has the answer |

A tab that was open before the question was asked knows of none. The first thing that a person says there brings the
question, their words stay in the field, and the page says that the question comes first. A client that sends words together with the
answer has both dealt with: `reply` settles the answer and goes on.

[SSR.md, section 4.4](../../../docs/design/agent-ui/SSR.md) has the reasons, and
[`examples.test.mjs`](../../../e2e/agent-ui/examples.test.mjs) holds every cell. With `STEP=1` the agent takes one
step for each line that you type into the terminal of the server, so you can try each of them by hand.

With `ANTHROPIC_API_KEY` and `--features model`, a model writes the second screen in place of `parts`, as in the
starter. The application places the names and the sums, and the model only says where they stand: it is told the shape of
these, and no value. What was said in the thread it does read, and "Gym is cancelled. You pay 35.97 a month now." is
part of that.
