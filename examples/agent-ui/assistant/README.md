# An assistant that holds a whole conversation

It looks after what a person pays for every month. The first response already shows the subscriptions, and from then
on the page and the agent talk: in words, in screens, and with questions.

```bash
node examples/agent-ui/assistant/build.mjs
cargo run --manifest-path examples/agent-ui/assistant/server/Cargo.toml
```

| Say or do | What it shows | Where |
|---|---|---|
| Press **Cancel**, or say `cancel the gym` | The agent asks before what cannot be undone. The run ends with the question, and the next request brings the answer | `question` and `reply` in [`agent.rs`](server/src/agent.rs), and `askPerson` in [`assistant.ts`](src/assistant.ts) |
| Press **Pause**, or say `pause the gym` | A question with fields: a day, and a reason that may stay open. The server writes a schema, the page makes a form of it, and a day that the server does not take is asked for once more | `until_when` and `reply` in `agent.rs` |
| Say `what does a year cost` | A second screen that is written piece by piece while the first one stays | `year` and `parts` in `agent.rs` |
| Say `check the prices` | An agent that takes long, and what the page says meanwhile | `showTalk` in `assistant.ts` |

Every question is made like this. Which subscription it is about is kept with it on the server, and the answer acts on
that, and not on what a page sends:

```rust
fn question(run: &str, reason: &str, name: &str, message: String) -> Interrupt {
    Interrupt {
        id: format!("{run}/{reason}"),
        reason: reason.to_owned(),
        message: Some(message),
        metadata: Some([("name".to_owned(), json!(name))].into()),
        ..Interrupt::default()
    }
}
```

One with fields has a schema too. When it is asked once more, what was entered is in it as the `default` of each field:

```rust
    let schema = json!({
        "type": "object",
        "required": ["day"],
        "properties": {
            "day": { "type": "string", "format": "date", "title": "Until", "description": days, "default": entered.0 },
            "reason": { "enum": REASONS, "title": "Why", "default": entered.1 },
        },
    });
```

The form holds an entry to the schema, so an empty day never leaves the page. Which days can be taken is no part of a
schema that a form reads, and a request need not come from a form. So `reply` reads both fields itself:

```rust
                // No form holds what a page sends: the day is any short text, and the reason is one of ours or none.
                let sent = answer.entry.payload.as_ref().unwrap_or(&Value::Null);
                let until = sent["day"].as_str().filter(|day| day.len() <= 10).unwrap_or_default();
                let reason = REASONS.into_iter().find(|&reason| sent["reason"] == reason);
                if days_until(now, until).is_none() {
                    turn.ask([until_when(turn.input.run_id(), name, now, (until, reason))]);
                    return Ok(());
                }
```

The days are those of the server, in UTC. For a person in another time zone "tomorrow" can be another day, so the line
under the field names the first and the last one, and so does the sentence for a day that is not taken. When the day has
come, the subscription counts again: the thread keeps the day, and each screen and each sum compares it with the clock.
With `NOW=1800000000` the clock stands still at that many seconds after 1970, which is how the tests set the day.

A pause cannot be ended early in this example. It can only be moved to another day, and the earliest is the first one
that the form names.

Before any of that `agreed` asks whether it is a yes at all. To the question about a cancellation `is_yes()` of the crate
says it. To the one with fields it is the entry itself, unless an `approved` stands in it that is not `true`, as another
client may send its no.

On the page one line draws both kinds, with words of the page on the buttons. The form is in a file of its own, which
comes with the first question. An agent that only ever asks for a yes or a no needs no form, and has `askYesOrNo`.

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

It has the sums of the moment in which it was asked for. So an answer that changes a subscription takes it off the page,
and a no leaves it there.

## What a person sees when the page is loaded again

A reload, Back, and a second tab of the same person all load the page anew. The document has the first screen as the
thread has it, and the page asks the server for the rest.

| The moment | After a reload or Back | In a second tab |
|---|---|---|
| The agent has asked for a yes | The question is there again, with its buttons | The same. The answer of one tab is the answer. The other one still shows the question: the same answer from it does nothing a second time, and another one is refused with "This question is not open any more." |
| A form is half filled in | The form is there again, and **what was entered is lost**: until **Pause it** is pressed, it is on that page alone | The form is there, and empty. What stands in the first tab stays there |
| A day was sent, and the agent asked once more | The form is there, with the sentence that says why, and with the day and the reason that were sent | The same, if the tab is loaded now. One that still shows the form from before is refused with "This question is not open any more.", and gets the new one with the next thing that is said there |
| The second screen is being written | The run ends with the page that asked. What was written of the screen is taken away, the sentence stands without an answer, and the page says that the assistant did not finish: ask again | "One moment. This page is not ready yet." What is typed meanwhile is not sent. Then all of the second screen |
| The second screen is written | It comes back whole, after the first one: it is the thread's and not in the document | The same |
| The agent takes long | The run ends with the page that asked, and the sentence stands without an answer | It waits, as above, and then has the answer |

A tab that was open before the question was asked knows of none. The first thing that a person says there brings the
question, their words stay in the field, and the page says that the question comes first. A client that sends words together with the
answer has both dealt with: `reply` settles the answer and goes on. Only when it has to ask once more, the words stay
without an answer.

[SSR.md, section 4.4](../../../docs/design/agent-ui/SSR.md) has the reasons, and
[`examples.test.mjs`](../../../e2e/agent-ui/examples.test.mjs) holds every cell. With `STEP=1` the agent takes one
step for each line that you type into the terminal of the server, so you can try each of them by hand.

With `ANTHROPIC_API_KEY` and `--features model`, a model writes the second screen in place of `parts`, as in the
starter. The application places the names and the sums, and the model only says where they stand: it is told the shape of
these, and no value. What was said in the thread it does read, and "Gym is cancelled. You pay 35.97 a month now." is
part of that.
