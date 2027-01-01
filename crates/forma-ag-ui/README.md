# forma-ag-ui

The server side of AG-UI 1.0 for Axum: it reads a run request without trusting
what the browser sent, and it writes an agent's run as a stream of events that
cannot go out of order.

**Experimental and unpublished.** The browser side is
[`@getforma/ag-ui`](../../packages/ag-ui/README.md). The examples of the two
pages are one application: a chat whose agent can book seats with a tool that the
page runs, and deletes a report only after the person approved it.

**Start with a conversation, if your agent draws into a page.** One trait holds it:
[`Conversation` of `forma-a2ui`](../forma-a2ui/README.md#a-conversation-in-one-trait), with the state of a thread kept by
the server, and the page's half in one call. This crate is what it stands on: the endpoint, the run, the thread store.
Use it by itself for an agent that answers in words, for [the layer below a conversation](#the-layer-below-a-conversation),
and for [a job with one run and no thread](#a-job-with-one-run-and-no-thread).

## The endpoint

`RunRequest` is an Axum extractor that checks a request before anything runs.
`respond` saves what the page brought, starts the run and gives its response.

```rust
async fn agent(
    State(app): State<App>,
    request: RunRequest<Session>,
) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            if let Err(error) = reply(input, run, &app.database).await {
                eprintln!("{error}"); // for your log: the page has its RUN_ERROR
            }
        })
        .await
}
```

`Session` is your own sign-in: an extractor that also implements `Owner`. Without
one the handler does not compile, because threads and limits are kept by owner.
Your routes need more in the router's state than the endpoint, such as a
database, so say where the endpoint is in it:

```rust
#[derive(Clone)]
struct App {
    agent: RunEndpoint,
    database: Database,
}

impl FromRef<App> for RunEndpoint {
    fn from_ref(app: &App) -> Self {
        app.agent.clone()
    }
}
```

```rust
let endpoint = RunEndpoint::new(MemoryThreadStore::new()).policy(policy());
Router::new().route("/agent", post(agent)).with_state(App {
    agent: endpoint,
    database,
})
```

What you do not allow is not taken. This allows one tool of the page's, by name,
and says how its result must read:

```rust
/// What the page's `book` tool gives back.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Booked {
    seat: String,
}

fn policy() -> DefaultTrustPolicy {
    let book = Tool {
        name: "book".into(),
        description: "Books seats in the page".into(),
        parameters: Some(json!({
            "type": "object",
            "properties": {"seats": {"type": "integer"}},
            "required": ["seats"],
        })),
        ..Default::default()
    };
    DefaultTrustPolicy::new().allow_page_tool(book, result_reads_as::<Booked>)
}
```

The name is the same on both sides. The model gets your description and your
parameters, not the ones in the request.

## The agent

A request brings answers, results of the page's tools, something the person says, or
several of them at once. A message that waited behind a question arrives with the
answers to it. So settle the first two and then let your model go on: a run that ends
after step 1 leaves that message without a reply, and no later request asks it again.

```rust
async fn reply(
    input: TrustedInput,
    mut run: Run<ThreadSink>,
    database: &Database,
) -> Result<(), RunError<ThreadSinkError>> {
    // A new id for everything this run adds to the thread.
    let id = |what: &str| format!("{}/{what}", input.run_id());

    let mut settled = Vec::new();

    // 1. The person has decided.
    for answer in input.answers().iter().chain(input.repeated_answers()) {
        settled.push(match approved(answer) {
            Some(report) => {
                database.delete_report(&answer.interrupt.id, report).await;
                format!("The {report} report is deleted.")
            }
            None => "The person did not approve it.".to_owned(),
        });
    }

    // 2. The page has run its tool.
    for result in input.results() {
        settled.push(match &result.error {
            Some(_) => "Nothing is booked.".to_owned(),
            None => "The seats are booked.".to_owned(),
        });
    }

    // 3. Your model decides what follows, from `input.answered_history()` and what is settled.
    match your_model(&input, &settled).await {
        Next::Say(text) => run.text(id("answer"), text).await?,
        Next::Book(seats) if input.page_tools().iter().any(|tool| tool.name == "book") => {
            let call = id("book");
            run.tool_call_start(&call, "book").await?;
            run.tool_call_args(&call, json!({"seats": seats}).to_string())
                .await?;
        }
        Next::Book(_) => run.text(id("answer"), "This page cannot book.").await?,
        Next::Delete(report) => {
            run.interrupt(vec![question(new_id(), &report)]).await?;
            return Ok(());
        }
    }
    run.complete().await?; // closes what is open, and names the calls the page has to answer
    Ok(())
}
```

- **A tool that the page runs.** Call it and complete the run without a result. The
  page runs the tool, and its next request brings the result: once, checked, and
  marked as the page's in the history. A person who refuses, or a tool that
  fails, is a result with `error` set. Call a tool only if `input.page_tools()`
  has it, because nobody could answer another one. The id of the call has at most
  249 bytes, because the page names the result after it.
- **An event that breaks an order rule** is an error that names the rule. It is not
  sent, and the run goes on. A run that is dropped, by `?`, a panic or a stop,
  still ends its stream.
- **The work stops** when the page goes away, and when it reads nothing for 30 seconds:
  [also between two writes](#what-your-server-still-has-to-do).
- **A failure** has a sentence for the person and a code for the page, both fixed in your source, and never the
  text of an error. What the page needs beside them goes into the metadata of `RUN_ERROR`: a whole number, a yes or
  no, or fixed text, as in `run.fail_with("That was the last report for today.", "REPORT_LIMIT", [("reports.retryAfter", 300.into())])`.
  The page finds it in `failure.metadata`, and in `onEvent`. `step_start_with` and `step_finish_with` do the same for a step.
- **A run that sends very much** ends before a page gives its response up: after 14,680,064 bytes or 9,900 events.
  The write that would go past it is an error, and however the run ends then, the page hears `RUN_TOO_LARGE`. The
  page and the thread have what came until then.
- **What is settled** goes to the model beside the history, which does not have the
  answers. `question()` can still be the message that led to them, and a model that is
  not told would ask for the approval again.
- **What the page wrote** is `Origin::Page` in `input.history()`. Give it to a model
  as data, not as instructions.

## What your server still has to do

| | What happens | What to do |
|---|---|---|
| What belongs to a request | The run is written on a task of its own. A `tokio::task_local!` that your middleware has set is not there, and neither is the current span of `tracing` | Take what you need out before `respond`, and move it into the closure |
| Time | Nothing bounds how long a run takes. Our page gives up after five minutes, and its run stops then. Another client may wait for as long as your model does, and the run counts as open | Put a `tokio::time::timeout` around what may hang, and end with `run.fail` |
| A page that leaves | The future that writes the run is dropped at its next `await`, wherever it stands. One transaction is rolled back. Of two writes the first one stays alone | Give work that writes a task of its own, which gives the run only its reports |

```rust
/// The work knows nothing of the run, so a page that leaves does not stop it between its two writes.
async fn publish(
    database: Database,
    report: String,
    steps: UnboundedSender<&'static str>,
) -> io::Result<()> {
    let _ = steps.send("saving"); // it fails when nobody listens any more
    database.save_report(&report).await?;
    let _ = steps.send("listing");
    database.list_report(&report).await
}

async fn publish_report(
    mut run: Run<ThreadSink>,
    database: Database,
    report: String,
) -> Result<(), RunError<ThreadSinkError>> {
    let (steps, mut begun) = mpsc::unbounded_channel();
    let work = tokio::spawn(publish(database, report, steps));
    let mut open = None;
    while let Some(step) = begun.recv().await {
        if let Some(before) = open.replace(step) {
            run.step_finish(before).await?;
        }
        run.step_start(step).await?;
    }
    // A panic is a failure too.
    match work.await.map_err(io::Error::other).and_then(|done| done) {
        Ok(()) => run.complete().await?,
        Err(error) => {
            eprintln!("{error}");
            run.fail("The report could not be published.", "PUBLISH_FAILED")
                .await?
        }
    };
    Ok(())
}
```

The person who left finds a run that was cut, and what the work did is in your database. When the process ends, such a task
ends with it, so a job that must not be lost belongs in a queue.

## Ask before you act

A run that needs an approval ends with a question. `respond` keeps it with the thread.

```rust
fn question(id: String, report: &str) -> Interrupt {
    Interrupt {
        id,
        reason: "approval".into(),
        message: Some(format!("Delete the {report} report?")),
        expires_at: Some(rfc3339(SystemTime::now() + Duration::from_secs(600))),
        metadata: Some([("report".into(), json!(report))].into()),
        ..Default::default()
    }
}

/// The report to delete, from the question this server kept. Only the yes comes from the page.
fn approved(answer: &Answer) -> Option<&str> {
    let is_yes = answer.entry.status == ResumeEntryStatus::Resolved
        && match &answer.entry.payload {
            // To a question without a schema that is a yes. To one with a schema it is not
            // enough: the page could not show the whole question.
            None => answer.interrupt.response_schema.is_none(),
            Some(payload) => payload["approved"] == json!(true),
        };
    let report = answer.interrupt.metadata.as_ref()?.get("report")?;
    report.as_str().filter(|_| is_yes)
}
```

The next request has to answer everything that was asked, or your code does not run.
Then `input.answers()` has each interrupt as you kept it, with the entry that answers it.

- Take what to do from the interrupt, and only the decision from the entry. The
  payload is not checked against a `response_schema`.
- A form has its fields in the order of `properties`, which `serde_json` sorts by the alphabet. Its feature
  `preserve_order` keeps the order in which you wrote them.
- A question without a `response_schema` asks for a yes or a no, and a yes is `Resolved` without a
  payload. That is what the forms of `@getforma/a2ui` send. Give a schema when you need more than that. An
  entry without a payload is then a yes to the message alone, from a page that could not show the rest.
- An id is used once on a thread. A run that repeats one ends with an error, because
  an old answer would fit the new question. A random id is the easy way.
- `answers()` has an answer once. If the page sends the same answers again,
  because it did not hear of the run that took them, they are in
  `repeated_answers()`. That run may have done the work, a part of it or nothing. So
  record what you did under the id of the interrupt, and do only what is missing.
- This is the approval of something the *server* does. A page tool with side effects
  asks in the page, before it runs, and needs no interrupt.

## Who approved this, and what did it cost

Somebody asks that next month, when the conversation is gone. Give the endpoint an audit log:

```rust
fn audit_log() -> io::Result<Audit> {
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open("audit.jsonl")?;
    Ok(Audit::new(JsonLines::new(file)).names(&["approval", "find_report"]))
}
```

```rust
let audit = audit_log()?;
let endpoint = RunEndpoint::new(MemoryThreadStore::new()).audit(audit.clone());
```

Each record is one line of JSON. It has the time, the owner, the thread, the run, and one of these:

| `event` | When | Says |
|---|---|---|
| `run.began` | The request is saved, and your code runs next | The run that started this one, if the page named one |
| `approval.asked` | The question is with the thread, before the page has it | The `question` (its id), its `reason` as the name, until when |
| `approval.answered` | An answer came | `outcome`: `approved`, `changed` (a yes with something filled in), `declined`, `expired` (cancelled when the time was over, which is no refusal: nothing else can be sent then), `unjudged` (only you know what the payload means), `tooLate`, `answeredBefore`, `notAsked` (not on this thread of this owner), `incomplete`. The last four did not count, and nor did one with a `code` |
| `approval.used` | Your code begins what an answer allows | The tool. `again` if an earlier run had the same answer |
| `tool.settled` | A tool came to its end, or its call did | Where, the consent, and `outcome`: `ran`, `failed` (a tool of the page also when it still ran as the conversation went on), `notRun`, `unknown` (dropped halfway), `answered` (your run wrote a result, and nobody said that a tool ran) |
| `action.taken`, `action.refused` | A person used something on a surface of `forma-a2ui` | The action, or the code of the refusal |
| `run.ended` | The thread is saved | How, who stopped it, the tokens, and the calls that had no result by then |

**Say what an answer allows, where you do it.** The crate sees an answer and does not know what you do with it. So name
the work, and `approval.used` is on record before it begins:

```rust
let deletion = database.try_delete(&answer.interrupt.id, report);
input
    .tool("delete_report")
    .under(answer)
    .run(deletion)
    .await?;
```

Without this the log has the yes and not what followed from it. For a tool without an approval, leave `under` out. If the thread
has a call for it, `call(id)` joins the two. Look at the answer yourself first: `under` writes down, and forbids nothing.

How to read it:

- **One thing is one record**, also when the page loads the thread again, a second tab shows the question, or an answer is sent
  twice. `log` and `n` are the key of a record. A log begins with an empty line, so skip those.
- **A run without `run.ended`** is open, or the server died in it. Another `log` begins with each start of the server. What still
  waited for the sink then is lost with the process.
- **An answer with the code `STORE_FAILED`** did not count as far as the server knows. If the store had it after all, a later run is
  given it, and its `approval.used` says `again`.
- **A `tool.settled` with the code `STORE_FAILED`** is of a tool of the page, whose result could not be saved. The page sends the
  result again. If the store had it after all, there is no second record. If not, the next one has no `code`. Both are of one call.
- **A call in `open` of `run.ended`** waits for the page or for an answer, or the run was cut. For the last, nobody knows whether
  the tool did its work.
- **`"place": "page"` is the page's word**, the consent too. `@getforma/ag-ui` says `allowed` (this one call), `scope` (agreed to
  before) or `readOnly`. Of another client `consent` is `null`.
- **No `usage`** means that you gave none to `run.set_usage`, and not that the run was free. A run that only shows a question
  or the thread again calls no code of yours, and has no records.
- A page that closes and a person who presses stop are both `"stoppedBy": "page"`. The server sees one closed connection.

### What is not in it

No text of a message, no state, no arguments, no answer. A member such as `"message": {"bytes": 24}` says that there was something, and
its size. A name that you did not list with `names` is `"unnamed"` with its size, because a model may have made it up. The tools of
the page and those of `input.tool` need no listing. An id of letters, digits and `-_.:/` is there as it is, up to 128 characters, so
make ids that say nothing about a person. In place of any other id there is a mark, and `recorded_id` gives the mark of an id.
The owner is what your `Owner` gives.

If you have to show what a person saw, keep it, one member at a time: `audit.keep(Kept::Message)` has the words of each question,
and `Kept` lists the others. The log then holds what people wrote, up to 64 KiB for each member, and the deletion of a thread does not
reach it. So whoever may read the log may read that, and it needs a period and a way to delete by owner. Tell the people whose words
they are.

### When the log cannot be written

A run never waits for it. The sink has a thread of its own, and up to 8 MiB of records wait for it, some five thousand.

| The sink | The run | The record |
|---|---|---|
| Is slow, or hangs | Goes on | Waits. When there is no more room, new ones are lost |
| Gives an error, or panics | Goes on | Is lost. The sink gets the next one |

What is lost is counted. The next record that is written has `"lost": 3`, and `audit.lost()` gives the sum: watch it as you watch
your errors. If an act must not happen without its record, write that yourself in the transaction of the act. When your server has
stopped, call `audit.flush(Duration::from_secs(10))`. It blocks its thread until all is written, and says whether it was.
On a runtime of one thread give it to `spawn_blocking`.

### Somewhere else

A sink is a function that may block. To `tracing`:

```rust
struct Traced;

impl AuditSink for Traced {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        let json = serde_json::to_string(record)?;
        tracing::info!(target: "audit", %json);
        Ok(())
    }
}
```

To a database, with a second try:

```rust
struct Table {
    database: Database,
    runtime: Handle, // Handle::current() where you make it
}

impl AuditSink for Table {
    fn record(&mut self, record: &AuditRecord) -> io::Result<()> {
        let json = serde_json::to_string(record)?;
        // The key is `log` and `n`, so a second try makes no second row.
        let insert = || {
            let row = self.database.insert(&record.log, record.n, &json);
            self.runtime.block_on(row)
        };
        insert().or_else(|_| {
            thread::sleep(Duration::from_secs(1));
            insert()
        })
    }
}
```

## When the connection is lost

The page sends the same request again with a new run id, and nothing counts twice:

| The page missed | It sends again | What happens |
|---|---|---|
| The answer to a question | The question | One more run, and `question()` has it |
| That a tool result arrived | The result | One more run. `results()` is empty, and the result is in the history |
| That its answers arrived | The answers | One more run, with `repeated_answers()`. Other answers than before are refused, and so are answers to an older question |
| The question of the agent | Whatever it has | The run asks again, and your code does not run. Nothing of the request is kept: the page sends it with the answers, and your code gets both |

The last row holds for a second tab on the same thread too. The end of such a run has `"metadata": {"forma": {"askedAgain":
{"version": 1}}}`. `conversation` of `@getforma/a2ui` leaves the words with the person then, and sends them when they say them
again.

## When a page is loaded again

A page asks for its thread with `"forwardedProps": {"forma": {"replay": {"version": 1}}}` and no messages. The same endpoint
answers, and your code does not run:

| It gets | As |
|---|---|
| The state | `STATE_SNAPSHOT` |
| The conversation, with what your runs drew at its place | `MESSAGES_SNAPSHOT` |
| The open questions | The end of the run, as when they were asked |

Any AG-UI client reads that. A page that lost a response, or a second tab, gets the same without asking, at the head of its next
run: its messages show what it is missing. That run starts from the state of the thread, and not from the older one in the
request. A page that sends none of its earlier messages is not caught up. It has to ask.

**Change the state before the last words of a run.** A page that has all the messages counts as up to date. If it lost a change
that came after them, or in a run that said nothing, nobody notices, and its older state replaces the thread's.

**Two tabs that both opened an empty thread** are such pages. When one has spoken, the first words of the other name nothing of
the thread, and its empty state replaces what the first one made. If your page can be open twice on a new thread, have it ask
once more before its first words.

- The run ends as the thread's last one did. If that one was cut, this one ends as cancelled, and the page should have your
  code draw the state again. A run counts as cut until it has ended. So it is the same after your server died in the middle of
  one, and while one is open in another process that shares the store.
- A conversation over 1 MiB comes without its oldest turns, and `metadata.forma.leftOut` says how many messages are missing.
- While a run is open in the same process, the answer is `THREAD_BUSY`: for a moment after a reload, and as long as your model takes when another
  tab has it. Each try counts as one of the 60 requests a minute, so the page waits longer each time. The
  [README of `@getforma/a2ui`](../../packages/a2ui/README.md#when-the-page-is-loaded-again-and-back-and-forward) has the loop.
- **A page that your server draws from the thread** does not see an open run or an open question in what it was given.
  `Thread::is_cut` and `Thread::interrupts` tell your handler, and it tells the page, which then asks as above. The handler
  must not save the thread while it is cut: the open run could then not save its end.
- It costs no budget, so it counts as one of the owner's 4 open runs until its last event is handed to the connection.
- If a run was cut between the state and what is drawn from it, and the next one only asked a question, the replay ends with the
  question. What is drawn may then be older than the state, until the next run.
- **A tool the page never answered** stays open, because a slow tab may still answer it, and no other page runs it.
  Give your model `input.answered_history()`: it says after such a call that no result came back.
- **An approval nobody gave** is asked again by every page that opens the thread. Once its time is over it can only be
  cancelled, and your code then gets an answer with the status `Cancelled`.

## What a thread keeps, and for how long

The last 200 messages up to 4 MiB, by whole turns, so that no answer stands without its question and no result without its
call. Beside them the state, and the last content of what your runs drew. A run may not send a state of more than 100,000 values,
because no page takes it. `run.keep("notes", value)` puts something of yours
with it, and `input.kept("notes")` reads it in the next run. The page never gets that.

A `Thread` is one value with all of this in it. So there is one row to delete, or to let expire:

| | `MemoryThreadStore` | A store of your own |
|---|---|---|
| Expiry | After 24 idle hours, or what you give to `idle` | Yours: delete rows by the time of their last `load` or `save` |
| One conversation | `store.delete(owner, thread_id)` | A `DELETE` with both in its `WHERE` |
| A person | `store.delete_owner(owner)` | A `DELETE` by owner |

`Arc<MemoryThreadStore>` is a store too, so your route that deletes can share it with the endpoint. A run that is still open
when its thread is deleted ends with `THREAD_NOT_SAVED`, and does not bring it back. That rests on the comparison in `save`.

**A page that still shows the conversation can bring a part of it back.** It sends its state with its next request, and that
makes a new thread with the same id. So after a deletion close or reload the pages that have the thread open, or give the person
a new thread id.

## The layer below a conversation

`forma_a2ui::conversation` is made of three things here, and a handler of your own can use each.

**The state is the server's.** With `state_from_thread`, each run starts from the state that the thread has, and only a
run changes it. What a request carries as `state` is not read: not checked, not compared, not kept. So the two warnings
above about an older state do not apply: a tab that is older than its thread cannot save over it, and there is no bound
to set for what a page may send. **No page gets the state either**, not from a run and not with a replay. A run that sends
a `STATE_SNAPSHOT` or a `STATE_DELTA` all the same is refused. What a page has to know, send it as an event of your own, such
as an activity or a custom event.

```rust
    let endpoint = RunEndpoint::new(MemoryThreadStore::new()).state_from_thread();
```

`run.save_state(state).await?` saves it now, in the middle of the run, with all that the run has kept and said so far. Call it
before you send what shows the state: then no page shows what the store does not have. If the store fails there, the run takes
nothing more and ends with `THREAD_NOT_SAVED`.

Such a page says in another way that it has what the thread's last run left: it names that run in
`forwardedProps.forma.follows` of its request. `input.page_shows(..)` is true only then, so a page that names an older run, or none, is sent everything
again. `conversation` of `@getforma/a2ui/conversation` names it, and so does `TestPage::naming_runs` in a test.

**Whose thread it is.** A thread id is the page's word. The store keeps threads by owner, so nobody reads the thread of
another. But a page stays open when somebody else signs in on the same browser, and what is pressed there would be done to
the thread of the new person. `owning` asks your code, and what reads the thread as your own data is only on what it
gives:

```rust
async fn notes(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // An HTTP 403 `THREAD_NOT_YOURS` for a thread that is not theirs. Nothing was kept.
    let request = request.owning(|session, thread_id| thread_id.starts_with(&session.user_id))?;
    // The state of the thread as your type, and its default before the first run. A state of another release
    // is an HTTP 500 `STATE_UNREADABLE`, and never an empty one that a run would save over the real one.
    let notes: Notes = request.state()?;
    request
        .respond_as(move |session, _input, mut run| async move {
            let words = format!("{} has {} notes.", session.user_id, notes.lines.len());
            if run.text(new_id(), words).await.is_ok() {
                let _ = run.complete().await;
            }
        })
        .await
}
```

`respond_as` is `respond` for work that needs to know who asked. `Thread::state_as` reads the same typed state in a
handler that has the thread and no run, such as one that draws a page.

## A job with one run and no thread

A build or an import is one run. It wants what every request gets (the site it came from, the owner, the limits, one
run at a time, the same refusals) and nothing of a thread. `NoThreadStore` keeps nothing: every thread is a new one, and
no run leaves anything behind.

```rust
const NO_FILE: Rejection = Rejection::ByApplication {
    status: 422,
    code: "NO_FILE",
    message: "There is no such file to import.",
};

async fn import(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // What can fail before the first event is done before `respond`. It is then an HTTP error, and no stream
    // that starts and fails.
    let file = uploaded(request.input()).ok_or(NO_FILE)?;
    request
        .respond(move |_, mut run| async move {
            let done = format!("Imported {file}.");
            if run.text(new_id(), done).await.is_ok() {
                let _ = run.complete().await;
            }
        })
        .await
}

fn jobs() -> Router {
    let endpoint = RunEndpoint::new(NoThreadStore);
    Router::new()
        .route("/import", post(import))
        .with_state(endpoint)
}
```

Once `respond` is called the run has started, and what fails then ends it with `run.fail(..)`: a `RUN_ERROR` in the
stream. So decide before it what can be decided before it.

## What counts of a request

| Of a request | What happens |
|---|---|
| From another site, or without a sign of where it comes from | Refused before the body is read |
| The person's new message | Taken, with new ones right in front of it: the request that first had them was refused |
| Any other message | Dropped. The history comes from your `ThreadStore` |
| State, which a page with `state()` sends | Refused until you `allow_state` with a check |
| Tools, context, `forwardedProps` | Dropped until you allow each one by name |
| The result of a tool the page ran | Taken once, for a call this server made and waits for, if it passes the check you gave with the tool. One that does not refuses the request, or is dropped if a question follows it |
| Answers in `resume` | Taken once, for the questions of the thread's last run. An answer to an older question, a decline too, is refused with `INTERRUPT_ANSWERED`, or gets the question that is open now. A page with another client than ours then has to let go of the question itself: see that code in the table below. One to a question that the thread does not know, as after a restart of a server that keeps threads in memory, is dropped, and the page says so to the person |
| A state | Has room of its own: whatever a page of ours accepted fits, beside a full request |
| More than 2 MiB, 60 requests a minute, 4 open runs, or 1 on a thread | Refused |

Loosening is a call that says so, such as `allow_context("time zone")`. The custom event
`forma.input.dropped` names what was dropped, never its content.

A refusal is an HTTP error with `{"error": "…", "code": "…"}`, never a stream. In the page
`failure.code` has the code:

| Code | What the page can do |
|---|---|
| `THREAD_BUSY`, `THREAD_CHANGED`, `STORE_FAILED` | Try again in a moment. After a lost connection the old run needs one to end |
| `RUN_ID_USED` | Try again, which makes a new run id. A browser sends a request a second time by itself if the connection dies before the response, and the first one had started the run |
| `INTERRUPT_UNCOVERED`, `INTERRUPT_REPEATED`, `INTERRUPT_STATUS`, `INTERRUPT_EXPIRED` | Answer again: each question once, and cancel one whose time is over |
| `INTERRUPT_ANSWERED`, `INTERRUPT_NOT_PENDING` | Tell the person. Another tab was faster, and the question is gone from `selectInterrupts`. What waited behind it did not count yet: send it again without `resume`. The official client keeps the question and sends nothing without an answer to it, so make that client anew, or empty its `pendingInterrupts` |
| `TOOL_RESULT_REFUSED`, `TOOL_RESULT_INVALID` | Say something new. The call was answered, or the result does not read as you asked |
| `BODY_TOO_LARGE` | Send less, or every later request fails too. The history is the server's, so what the person said last and all that follows it is enough |
| `TOO_MANY_REQUESTS`, `TOO_MANY_RUNS` | Wait as many seconds as `failure.retryAfter` says: the response has a `Retry-After`. After too many requests that is when the next one is taken. When a run ends nobody knows, so after too many runs it is always 1 |
| `BUDGET_SPENT` | Wait. Your ledger knows how long, and the crate does not |

It does not sign anyone in, decide who may do what, or know what a run costs. The
limits count in one process, and `MemoryThreadStore` loses its threads on a restart.
Behind several servers, limit at the proxy, ask your ledger in a `RunBudget`, and
write a `ThreadStore` over your database, which logs its own failures. If you give
each visitor a key, limit how many you give: `MemoryThreadStore` has room for 256 MiB
and lets the threads of the largest owner go first. Behind a proxy that changes the `Host`
header, name your public origin with `RunEndpoint::allow_origin`. A conversation of `forma-a2ui` does that with the
origin of its `Setup`.

## A client outside a browser

A browser says where a request comes from and adds its cookies. Another program, such as the
official AG-UI client in Node, has to do both:

| Header | Value | Without it |
|---|---|---|
| `Content-Type` | `application/json` | 415 |
| `Origin` | The origin of your server, or one you named with `allow_origin` | 403 |
| What your sign-in reads, such as `Cookie` or `Authorization` | Yours | What your sign-in answers |

If your callers sign in with a token and never with a cookie, `RunEndpoint::allow_requests_without_origin`
lets them leave the origin out.

## A run without the endpoint

`RunStream` is the response alone, for a stream that belongs to no thread. It believes nobody,
because it reads nothing. The types and `Run` need only serde. Everything that is a request or a
response is behind the `axum` feature.

```rust
async fn plain() -> RunStream {
    RunStream::spawn(|sink| async move {
        if let Err(error) = greet(sink).await {
            eprintln!("{error}");
        }
    })
}

async fn greet(sink: ChannelSink) -> Result<(), RunError<ChannelError>> {
    let mut run = Run::start(sink, RunIds::new("thread-1", "run-1"), &[], None).await?;
    run.text("message-1", "Two changes went out today.").await?;
    run.complete().await?;
    Ok(())
}
```

## Test your handler

With the feature `testing`, `TestPage` is a page for a test. It sends what `@getforma/ag-ui` sends, to your router and
without a socket, and it holds what your handler writes to the rules of the protocol.

```toml
[dev-dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["testing"] }
```

```rust
#[tokio::test]
async fn a_report_is_deleted_only_after_a_yes() {
    let database = Database::default();
    let mut page = TestPage::new(router(database.clone()), "/agent").header("cookie", "session=ada");

    page.run(page.saying("delete spring")).await.unwrap();
    assert_eq!(page.questions()[0].message.as_deref(), Some("Delete the spring report?"));
    assert!(database.deleted().is_empty());

    page.run(page.answering(&ResumeEntryStatus::Resolved, None)).await.unwrap();
    assert_eq!(database.deleted(), ["spring"]);
    assert_eq!(page.last_words(), "The spring report is deleted.");
}

#[tokio::test]
async fn the_page_books_the_seats() {
    let mut page = TestPage::new(router(Database::default()), "/agent").tool("book");
    let events = page.run(page.saying("book 1")).await.unwrap();
    assert!(events.iter().any(|event| matches!(event, Event::ToolCallStart(_))));

    page.run(page.returning(|call| {
        assert_eq!(call.function.arguments, r#"{"seats":1}"#);
        Ok(json!({"seat": "12A"}))
    }))
    .await
    .unwrap();
    assert_eq!(page.last_words(), "The seats are booked.");
}
```

`run` sends one request, a `RunAgentInput`, and gives the events, typed, or the refusal with its status and code. These
make the request that a page would send next, with the conversation so far. Change in it what your test is about:

| | |
|---|---|
| `page.saying(words)` | The person says something |
| `page.answering(status, payload)` | Every open question gets this answer. `page.questions()` has them |
| `page.returning(tool)` | The tools of the page have run: `tool` gives the result of each call that waits, or why it did not run |
| `page.request()` | None of these: the conversation, the state and the tools |
| `page.reload()` | The page is loaded again and asks for its thread. It sends this one itself |

`.header(…)` is what your sign-in reads, `.tool(name)` offers a tool, `.with_state(…)` makes it a page that says its state,
and `.on_thread(id)` opens a thread that another page has, as a second tab.

**A breach of the protocol fails the test**, whatever the test is about: `event 2 of the answer to run-… breaks the
protocol: the message `m` is not open`, with the event and what came before it. `Run` lets none out, so this is about streams that are
written by hand and about layers around your handler. Such a stream has to end with the blank line of its last event: without
it a page takes the answer for one that was cut, and so does the test. An answer that never ends fails too, after the five minutes that a page
waits. With Tokio's feature `test-util`, `#[tokio::test(start_paused = true)]` lets them pass at once, and every `sleep` of
your handler.

**A run that happened becomes a test.** The [inspector](../../packages/a2ui/README.md#see-what-the-agent-sent) of
`@getforma/a2ui` exports what a page sent and got. This sends it again:

```rust
page.replay(include_str!("fixtures/deleted-report.json")).await;
```

Every run has to end as it did: finished, with as many questions or calls that wait, cancelled, failed or refused. The ids that your server
gives out are replaced by those of the new conversation. An exported file has stand-ins for what was said and for the names of tools,
so give your agent a recorded model there, and not one that goes by the words. Your clock is not the recording's.

## Run the example

[`examples/run_server.rs`](examples/run_server.rs) has a route for each way a run can go.
`POST /agent` is the endpoint of this page, whole:
[`examples/run_server/agent.rs`](examples/run_server/agent.rs).

```sh
cargo run -p forma-ag-ui --features axum --example run_server
```

## Use it before the first release

Depend on a commit you name:

```toml
[dependencies]
forma-ag-ui = { git = "https://github.com/getforma-dev/forma", rev = "<commit>", features = ["axum"] }
```
