# An agent without `Conversation`

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md) has
how to build the packages from a clone.

`Conversation` of the crate `forma-a2ui` holds a conversation for you, and [the guide](conversation.md) builds one.
This page is for what does not fit it, or has outgrown a part of it: an agent that answers in words alone, a job with
one run, a client that is no page, a handler of your own in front of the agent's route. It is a reference. Each part
has the code that runs, and no example grows from one part to the next.

A conversation stands on two crates, and each part of them can be used by itself. The first six rows are of
`forma-ag-ui` with its feature `axum`, and the last five of `forma-a2ui`.

| A conversation | By hand | Feature |
|---|---|---|
| Takes a request, and ends each run | [The endpoint and its run](#the-endpoint-and-its-run) | `axum` |
| Lets in the surfaces of a page, and nothing else | [What counts of a request](#what-counts-of-a-request) | `axum` |
| `turn.ask` | [An approval](#an-approval) | `axum` |
| The record of the endpoint | [The record, and where it goes](#the-record-and-where-it-goes) | `axum` |
| Catches a page up after a reload | [A lost connection, a reload, a second tab](#a-lost-connection-a-reload-a-second-tab) | `axum` |
| Keeps the state, and knows whose thread it is | [The state is the server's](#the-state-is-the-servers-and-whose-thread-it-is) | `axum` |
| `turn.show` | [A surface in the runs of `forma-ag-ui`](#a-surface-in-the-runs-of-forma-ag-ui) | `agui` |
| Knows what the page shows, and which catalogs it has | [What a page holds, and the catalogs that it has](#what-a-page-holds-and-the-catalogs-that-it-has) | None |
| `turn.pressed`, `turn.entered` | [A press, returned data, and a function](#a-press-returned-data-and-a-function) | None, and `eval` |
| `turn.draw` | [A kit without `turn.write`](#a-kit-without-turnwrite) | `agent` |
| `serve` | [The first HTML](#the-first-html) | `ssr` and `server` |

Two more parts are of no conversation: [a job with one run](#a-job-with-one-run-and-no-thread), and
[a run without the endpoint, and a client that is no page](#a-run-without-the-endpoint-and-a-client-that-is-no-page).

The documentation of the two crates has every item with its cases. In your clone it is
`cargo doc -p forma-ag-ui -p forma-a2ui --all-features --open`. This page has what you need to know before you read
there.

## The endpoint and its run

`RunRequest` is an Axum extractor that checks a request before anything of yours runs. `respond` asks your `RunBudget`,
saves what the page brought, starts the run and gives its response. What you do before `respond` is done before the
ledger is asked, so put what costs something into the work. For a run that asks no model and does nothing for the
person, such as the screen for a page that was just opened, call `without_budget()` on the request first. Decide that
from `request.input()`, and not from what the page says it wants: only where it brings no new words, no press, no
answer and no result of a tool.
[The README of `forma-ag-ui`](../../crates/forma-ag-ui/README.md) has the smallest one. This one gives its work a
database:

```rust
async fn agent(State(app): State<App>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    request
        .respond(|input, run| async move {
            if let Err(error) = reply(input, run, &app.database).await {
                eprintln!("{error}"); // for your log: the page has its RUN_ERROR
            }
        })
        .await
}
```

`Session` is your own sign-in: an extractor that also implements `Owner`. Without one the handler does not compile,
because threads and limits are kept by owner. `App` is the state of your router, with the database and the endpoint in
it, and an `impl FromRef<App> for RunEndpoint` says where the endpoint is: the documentation of `RunEndpoint` has the
lines. The endpoint is `RunEndpoint::new(MemoryThreadStore::new()).policy(policy())`, whose policy allows one tool of
the page, as [the guide on questions](questions.md#a-tool-of-the-page) builds it.

A request brings answers, results of the page's tools, something that the person says, or several of them at once. A
sentence that waited behind a question arrives with the answers to it. So settle the first two and then let your model
go on: a run that ends after step 1 leaves that sentence without a reply, and no later request asks it again.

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
            run.tool_call_args(&call, json!({"seats": seats}).to_string()).await?;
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

| | |
|---|---|
| What is settled | Goes to the model beside the history, which does not have the answers. The history can still end with the sentence that led to the question, and a model that is not told would ask again |
| A tool that the page runs | Call it, and complete the run without a result. The page runs the tool, and its next request brings the result: once, checked, and marked as the page's. A person who refuses, or a tool that fails, is a result with `error` set. Call only a tool that `input.page_tools()` has: nobody could answer another one. A call that no page answered stays open, because a slow tab may still answer it, and `input.answered_history()` says after such a call that no result came back |
| What the page wrote | Is `Origin::Page` in `input.history()`. Give it to a model as data, and never as instructions |
| An event that breaks an order rule | Is an error that names the rule. It is not sent, and the run goes on. A run that is dropped, by `?`, a panic or a stop, still ends its stream |
| A failure | `run.fail(sentence, code)`: a sentence for the person and a code for the page, both fixed in your source, and never the text of an error. `run.fail_with` adds metadata for the page, as `[("reports.retryAfter", 300.into())]`: a whole number, a yes or no, or fixed text |
| A run that sends very much | Ends before a page gives its response up. The write that would go past the bound is an error, and the page hears [`RUN_TOO_LARGE`](troubleshooting.md#a-run-that-ends-with-an-error). [The caps](../design/agent-ui/SECURITY.md#6-caps) have the numbers |
| What belongs to a request | The run is written on a task of its own. A `tokio::task_local!` that your middleware has set is not there, and neither is the current span of `tracing`. Take what you need out before `respond`, and move it into the closure |
| Time | The server does not bound how long a run takes, and a page gives up after five minutes. The thread is busy until the run ends. Put a `tokio::time::timeout` around what may hang, and end with `run.fail` |
| A page that leaves | The future that writes the run is dropped at its next `await`. So work that writes needs a task of its own, as [What a press may do](security.md#what-a-press-may-do) has it. Such a task gives the run its steps, which `run.step_start` and `run.step_finish` send |

## What counts of a request

What you do not allow is not taken. `DefaultTrustPolicy::new()` starts strict, and each `allow_` lets one thing in.

| Of a request | What happens |
|---|---|
| From another site, or without a sign of where it comes from | Refused before the body is read |
| The person's new message | Taken |
| Any other message | Dropped. The history comes from your `ThreadStore` |
| The state, which a page may send | Refused until you `allow_state` with a check. With [the state on the server](#the-state-is-the-servers-and-whose-thread-it-is) it is not read at all |
| Tools, context, `forwardedProps` | Dropped until you allow each by name: `allow_page_tool`, `allow_context("time zone")`, `allow_forwarded_prop` |
| The result of a tool that the page ran | Taken once, for a call that this server made and waits for, if it passes the check that you gave with the tool |
| Answers in `resume` | Taken once, for the questions of the thread's last run. An answer to an older question is refused, and one to a question that the thread does not know is dropped |

The custom event `forma.input.dropped` names what was dropped, and never its content. A refusal is an HTTP error with
`{"error": "…", "code": "…"}`, and never a stream.
[Troubleshooting](troubleshooting.md#a-request-that-the-server-refuses) explains each code. Behind a proxy that changes
the `Host` header, name your public origin with `RunEndpoint::allow_origin`.
[What it may cost](security.md#what-it-may-cost) has the limits and the budget, which are set on the endpoint.

## An approval

A run that needs an approval ends with a question: `run.interrupt` in `reply` above. The endpoint keeps it with the
thread, and the next request has to answer everything that was asked, or your code does not run. `question` makes the
`Interrupt` and `approved` reads its answer, as [the guide on questions](questions.md) does with its own: what to
delete is what the server kept with the question, and only the yes is the page's.

`input.answers()` has each question as you kept it, with the entry that answers it, and has it once. When a page sends
the same answers again, because it did not hear of the run that took them, they are in `input.repeated_answers()`.
That run may have done the work, a part of it, or nothing. So record what you did under the id of the question, and do
only what is missing.

Whether it is a yes, `answer.is_yes()` says, and the record below goes by the same. The status does not say it: another
client than ours may send `resolved` with `{"approved": true}` for its yes, and with `{"approved": false}` for its no.
`approved` of [the module](../../crates/forma-ag-ui/tests/by_hand/main.rs) gives the report for a yes alone.

## The record, and where it goes

`RunEndpoint::audit` gives the endpoint a record, and
[the guide on questions](questions.md#the-record-who-approved-what) sets one up and reads a first one. Each record
is one line of JSON with the time, the owner, the thread, the run, and one of these:

| `event` | When | Says |
|---|---|---|
| `run.began` | The request is saved, and your code runs next | The run that started this one, if the page named one |
| `approval.asked` | The question is with the thread, before the page has it | Its id, its `reason` as the name, until when |
| `approval.answered` | An answer came | `outcome`: `approved`, `changed` (a yes with something filled in), `declined`, `expired`, `unjudged` (only you know what the payload means), `tooLate`, `answeredBefore`, `notAsked`, `incomplete`. The last four did not count, and nor did one with a `code` |
| `approval.used` | Your code begins what an answer allows, and says so as below | The tool. `again` if an earlier run had the same answer |
| `tool.settled` | A tool came to its end, or its call did | Where, the consent, and `outcome`: `ran`, `failed`, `notRun`, `unknown` (dropped halfway), `answered` (your run wrote a result, and nobody said that a tool ran) |
| `action.taken`, `action.refused` | A person used something on a surface | The action, or the code of the refusal |
| `run.ended` | The thread is saved | How, who stopped it, the tokens, and the calls that had no result by then |

**Say what an answer allows, where you do it.** The endpoint sees the answer, and not what you do with it. `reply`
above only deletes, so its record would have the yes and not the deletion. Run the work under the answer:

```rust
async fn delete_on_record(input: &TrustedInput, answer: &Answer, report: &str, database: &Database) -> io::Result<()> {
    let deletion = database.try_delete(&answer.interrupt.id, report);
    input.tool("delete_report").under(answer).run(deletion).await
}
```

`approval.used` is then on record before the work begins, and `tool.settled` with `ran` or `failed` after it. Look at
the answer yourself first: `under` writes it down, and forbids nothing. For a tool that needs no approval, leave
`under` out.

A record has no text of a message, no state, no argument and no answer: of each it has the size. A name that you did
not list with `names` is `"unnamed"`, because a model may have made it up, and an id of letters, digits and `-_.:/` is
there as it is, so make ids that say nothing about a person. `audit.keep(Kept::Message)` keeps the words of each
question, and `Kept` lists the others. The log then holds what people wrote, and the deletion of a thread does not
reach it: it needs a period, a way to delete by owner, and readers who may read that.

A run never waits for the record. The sink has a thread of its own, and when it is slow, gives an error or panics,
records are lost and counted: the next one has `"lost": 3`, and `audit.lost()` gives the sum. If an act must not
happen without its record, write that yourself in the transaction of the act. When your server has stopped,
`audit.flush(Duration::from_secs(10))` blocks its thread until all is written. The documentation of `AuditEvent` has
how to read each record: one that is missing, one with a code, and a call that stayed open.

A sink is a function that may block, on a thread of its own. This one writes to a database, with a second try. For
`tracing`, the line after its first one is `tracing::info!(target: "audit", %json)`.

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

## A lost connection, a reload, a second tab

The endpoint holds these for every handler, and your code does not run for any of them.

| The page | It sends | What happens |
|---|---|---|
| Missed the answer to a question, or that a tool result or its answers arrived | The same again, with a new run id | One more run, and nothing counts twice: the result is in the history, and the answers are `repeated_answers()` |
| Missed the question of the agent, or is a second tab | Whatever it has | The run asks again, and nothing of the request is kept. The page sends it with the answers, and your code gets both |
| Was loaded again | `"forwardedProps": {"forma": {"replay": {"version": 1}}}`, and no messages | The state as `STATE_SNAPSHOT`, the conversation as `MESSAGES_SNAPSHOT`, and the open questions at the end of the run. Any AG-UI client reads that |
| Lost a response, or is a second tab | Its next request, whose messages show what it lacks | The same, at the head of the run. The run starts from the state of the thread, and not from the older one in the request |

While a run is open on the thread the answer is [`THREAD_BUSY`](troubleshooting.md#not-now): for a moment after a
reload, and for as long as your model takes when another tab has it. A run that was cut counts as open until it has
ended, and a replay then ends as cancelled. A conversation that does not fit into one event comes without its oldest
turns, and `metadata.forma.leftOut` says how many messages are missing.

Where the page sends its state, which `allow_state` lets in, two things are yours to hold:

- **Change the state before the last words of a run.** A page that has all the messages counts as up to date. If it
  lost a change that came after them, or in a run that said nothing, nobody notices, and its older state replaces
  the thread's.
- **Two tabs that both opened an empty thread** are such pages. When one has spoken, the first words of the other
  name nothing of the thread, and its empty state replaces what the first one made. Have such a page ask for its
  thread once more before its first words.

A thread is one value in your `ThreadStore`: the messages, the state, and what the runs drew. A run puts something of
its own beside them with `run.keep("notes", value)`, for `input.kept("notes")` of the next run, and no page gets that.
The documentation of `Thread` has what it keeps, and that of `MemoryThreadStore` when it lets a thread go.
`store.delete(owner, thread_id)` deletes one conversation and `store.delete_owner(owner)` those of a person. A run
that is still open then ends with [`THREAD_NOT_SAVED`](troubleshooting.md#a-run-that-ends-with-an-error), and does not
bring the thread back. A page that still shows the conversation can: it sends its state with its next request, and that
makes a new thread with the same id. So close such pages, or give the person a new thread id.

## The state is the server's, and whose thread it is

One call takes the two warnings above away. With `state_from_thread`, each run starts from the state that the thread
has, and only a run changes it. What a request carries as `state` is not read, and no page gets the state: a run that
sends a `STATE_SNAPSHOT` all the same is refused.

```rust
let endpoint = RunEndpoint::new(MemoryThreadStore::new()).state_from_thread();
```

`run.save_state(state).await?` saves it in the middle of the run. Call it before you send what shows the state: then
no page shows what the store does not have. Such a page says in another way that it has what the thread's last run
left: it names that run in `forwardedProps.forma.follows`, and `input.page_shows(..)` is true only then.

A thread id is the page's word. The store keeps threads by owner, so nobody reads the thread of another. But a page
stays open when somebody else signs in on the same browser, and what is pressed there would be done to the thread of
the new person. `owning` asks your code, and what reads the thread as your own data is only on what it gives:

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

`respond_as` is `respond` for work that needs to know who asked. Around a conversation the same two are
`talk.run(request)`, which is what the agent's route does, for a handler of your own that refuses a request first, and
`talk.endpoint()`, which has the store.

## A job with one run and no thread

A build or an import is one run. It wants what every request gets, which is the site it came from, the owner, the
limits and one run at a time, and nothing of a thread. `NoThreadStore` keeps nothing: every thread is a new one.

```rust
const NO_FILE: Rejection =
    Rejection::ByApplication { status: 422, code: "NO_FILE", message: "There is no such file to import." };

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
    Router::new().route("/import", post(import)).with_state(endpoint)
}
```

Once `respond` is called the run has started, and what fails then ends it with `run.fail(..)`, a `RUN_ERROR` in the
stream.

## A run without the endpoint, and a client that is no page

`RunStream` is the response alone, for a stream that belongs to no thread. It believes nobody, because it reads
nothing. `Run` and the types need only serde, and everything that is a request or a response is behind the feature
`axum`.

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

A browser says where a request comes from and adds its cookies. Another program that asks the endpoint, such as the
official AG-UI client in Node, has to do both:

| Header | Value | Without it |
|---|---|---|
| `Content-Type` | `application/json` | 415 |
| `Origin` | The origin of your server, or one that you named with `allow_origin` | 403 |
| What your sign-in reads, such as `Cookie` or `Authorization` | Yours | What your sign-in answers |

If your callers sign in with a token and never with a cookie, `RunEndpoint::allow_requests_without_origin` lets them
leave the origin out.

## A surface in the runs of `forma-ag-ui`

With the feature `agui` of `forma-a2ui`, a handler of the same kind draws. It reads what the page says of its surfaces
before the run starts, and the thread keeps the `PageSurfaces`, so they go when it is deleted.

```rust
async fn agent(State(shop): State<Shop>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
    // What this person's thread has kept of its surfaces. A thread id alone says nothing: anyone can send it.
    let surfaces = PageSurfaces::of(request.input());
    // What the request says of the page. An HTTP 422 when the page has none of the server's catalogs.
    let page = PageRequest::read(request.input(), &shop.served, &surfaces, SystemTime::now())?;
    request
        .respond(move |input, run| async move {
            if let Err(error) = reply(&input, &page, run, surfaces).await {
                eprintln!("{error}"); // for your log: the page has its RUN_ERROR
            }
        })
        .await
}
```

`shop.served` is a `ServedCatalogs`, the catalogs that the server draws with, and the policy of the endpoint lets the
surfaces in: `allow_surfaces(DefaultTrustPolicy::new().allow_state(reads_as::<Shopping>))`. The run finds out what the
request is for, and takes the page to the next surface:

```rust
/// One run: what the person did, the state after it, and the surface for that state.
async fn reply(
    input: &TrustedInput,
    page: &PageRequest,
    mut run: Run<ThreadSink>,
    mut surfaces: PageSurfaces,
) -> Result<(), Failed> {
    let mut shopping = read(input.state()).unwrap_or_default();
    // What the person typed: user input, and only of a surface that was built with `send_data_model`.
    let typed = page.data.as_ref().and_then(|data| data.surfaces.get("shopping")?.get("draft")?.as_str());
    let mut draft = typed.unwrap_or_default();
    // What the page shows, when it asks for changes only. It can say anything, so this may find nothing.
    let shown = page.shown("shopping").and_then(read);
    let old = shown.and_then(|shown| screen(&page.catalogs, &shown, draft).ok());
    // What was taken away in a run that the page lost. This server takes nothing away, and yours may.
    for gone in surfaces.remove_again(page) {
        gone.send(&mut run).await?;
    }
    match &page.asks {
        // Only what a surface of this thread offers now gets here, with the context that it was offered with.
        Asks::Action(action) if action.name == "add" => {
            shopping.items.push(action.text("name").to_owned());
            draft = "";
        }
        Asks::Question => shopping.items.extend(said(input)),
        // `Paint`, and `Refused`: the page gets the surface as it is.
        _ => {}
    }
    run.state_snapshot(json!(shopping)).await?;
    let new = screen(&page.catalogs, &shopping, draft)?;
    let update = surfaces.show(old.as_ref(), &new)?;
    surfaces.keep(&mut run); // before the page can press anything on it
    update.send(&mut run).await?;
    run.complete().await?;
    Ok(())
}
```

`screen` is one function from a state to a `Surface`, as [Screens](screens.md) builds them, `read` reads the state as
the list, and `said` is the words of `input.question()`. `Failed` is an enum of yours for the two ways in which this
can fail: a surface that cannot be painted, and a run that cannot be written.

| | |
|---|---|
| `page.asks` | `Asks::Action`, a press that this thread offers now. `Asks::Refused`, one that it does not, as on an old page or after a restart: do nothing of it, and draw the surface. `Asks::Question`, a sentence. `Asks::Paint`, the surface and nothing else |
| The old surface | Is made from the state that the page names, so the server needs no copy of what it sent. Without one, `show` paints in full. So it does for a page that missed a run, or a second tab, whose `page.shown` is `None` |
| Keep before you send | A page that loses the connection still shows the old surface. When the new one is kept first, a button that it does not have any more cannot be used twice |
| `surfaces.remove`, `remove_again` | `remove` takes a surface off the page. A full paint of the others does not, so a removal that a lost connection swallowed is sent again at the start of each run, until the page says that it has everything. Another tab keeps the surface until its next run, and longer after a run without words: say something in a run that takes a surface away |
| Another layout in a new release | An open page gets the changes of the data and keeps the earlier layout. To bring it the new one, put a number into the state that you raise with the layout, and pass no `old` for a state with another number |

[`surface_server.rs`](../../crates/forma-a2ui/examples/surface_server.rs) is a whole server of this kind, with a
question, a tool of the page and a model.

### Test such a handler

`TestPage` of `forma-ag-ui` is a page for a test: it sends what the page's package sends, to your router and without a
socket, and a breach of the protocol fails the test. With the feature `testing` of `forma-a2ui`, `SurfacePage` puts
surfaces on it. `with_state` makes it a page that says its state, as this handler wants:

```rust
#[tokio::test]
async fn what_a_person_types_and_presses_is_on_the_list() {
    let page = TestPage::new(routes(&[]), "/agent").with_state(json!({}));
    let mut page = SurfacePage::new(page, vec![catalog().unwrap()]);

    page.run(page.saying("milk")).await.unwrap();
    page.write("shopping", "/draft", "bread");
    page.run(page.pressing("shopping", "add")).await.unwrap();
    assert_eq!(page.surface("shopping").data()["items"], json!([{"name": "milk"}, {"name": "bread"}]));
}
```

A handler without surfaces needs `TestPage` alone, and the documentation of its module has such a test. Its requests
are `page.saying(words)`, `page.answering(status, payload)` for every open question, `page.returning(tool)` for the
calls that wait for a tool of the page, `page.request()` for none of these, and `page.reload()`. `.header(..)` is what
your sign-in reads, `.tool(name)` offers a tool, and `.on_thread(id)` opens a thread that another page has, as a
second tab.

A run that happened becomes a test. [The inspector](testing.md#the-inspector) exports what a page sent and got, and
this sends it again:

```rust
page.replay(include_str!("../fixtures/deleted-report.json")).await;
```

Every run has to end as it did: finished, with as many questions or calls that wait, cancelled, failed or refused. An
exported file has stand-ins for what was said and for the names of tools, so give your agent a recorded model there,
and not one that goes by the words. [Testing](testing.md) has the tests of a conversation, and of the page.

## What a page holds, and the catalogs that it has

`PageSurfaces` holds a page, its presses and the data that it returns for a run. A server that sends its messages
another way holds them itself, with this part and the next one. A `Validator` is what one page shows:

```rust
/// Holds what one page shows, for a server that sends its messages by another way than `PageSurfaces`.
fn held(catalogs: Vec<Arc<Catalog>>, messages: &[Value]) -> Result<Validator, Vec<Problem>> {
    let mut page = Validator::new(catalogs, ValidationConfig::outgoing()); // one for each page
    for message in messages {
        page.check(message)?; // send it only after this
    }
    page.complete("orders")?; // the run ends: everything that was named must be there
    Ok(page)
}
```

A refused message changes nothing, and the error is the list of problems that a page would have. While a run is open a
child may still be missing, and `complete` reports what is. `ValidationConfig::forma()` is for the messages of another
agent that you pass on: it also lets through what a newer peer adds. To undo a run, keep a clone from before it.
`check_message` judges one message by itself, without the page.

`ServedCatalogs` has the catalogs that the server draws with, and `agree` chooses those for a page from what the page
says that it can draw. Without a word of the page it gives all of them. `PageRequest::read` of
[a handler](#a-surface-in-the-runs-of-forma-ag-ui) gives the first one alone then, because nobody knows whether such a
page has another. A page that was built with an older version of a catalog names that version.
`ServedCatalogs::new(vec![new]).older(old, until)` serves it to such a page until that `SystemTime`, and to no other
page. A conversation has no such call yet: there
[a page of an older version is loaded again](components.md#an-older-page-and-a-newer-server).

## A press, returned data, and a function

What a person did is taken only when a surface of this thread offers it:

```rust
/// The order that a press sends. `issued` is what the surfaces of this thread offer: it is kept with the thread, and
/// `issued.issue(&surface)` records each surface that is sent.
fn order_of(
    pressed: &Value,
    issued: &mut IssuedActions,
    catalogs: &[Arc<Catalog>],
) -> Result<Option<u64>, ActionError> {
    // Taken only when a surface of this thread offers it now, with the context that it was offered with.
    let action = decode_action(pressed, issued, catalogs)?;
    if action.name != "send_order" {
        return Ok(None);
    }
    issued.take_once(&action)?; // where a retry must not run it twice
    // What the server wrote out comes back as it wrote it. What it bound is what the page sent.
    Ok(action.context.get("order").and_then(Value::as_u64))
}
```

What a person typed comes back with a request, for a surface that was built with `send_data_model`:

```rust
/// What a person typed into the field of the surface `orders`, from the data that the page returned.
fn note_of(returned: &Value, issued: &IssuedActions) -> Result<String, Vec<Problem>> {
    // Only of a surface of this thread that was built with `send_data_model`. It is user input.
    let data = read_data_model(returned, issued)?;
    let note = data.surfaces.get("orders").and_then(|orders| orders.get("note")?.as_str());
    Ok(note.unwrap_or_default().to_owned())
}
```

And with the feature `eval`, a server works out what a setting stands for, with the answer of a page:

```rust
/// What a page would show for a setting that is bound to the data, or that is a call.
fn text_of(setting: &Value, data: &Value, catalogs: &[Arc<Catalog>]) -> String {
    let budget = Budget::new(); // one for each drawing
    let scope = Scope::new(catalogs, Some(catalogs[0].id()));
    let evaluation = Evaluation { data, catalogs: scope, path: "/", index: None, budget: &budget };
    resolve_dynamic(setting, &evaluation).to_text().into_owned()
}
```

It computes the bindings, `formatString`, and the functions of a rule: `required`, `regex`, `length`, `numeric`,
`email`, `and`, `or`, `not`. `formatNumber`, `formatCurrency`, `formatDate` and `pluralize` need the language data of
a browser, and so does every function of a catalog of your own: they give nothing here, and the page works them out.
`evaluate_checks` says which rules of a component hold. When `budget.is_spent()`, do not use the drawing.

## A kit without `turn.write`

`turn.draw` of a conversation has a model draw in one call, and [the guide on models](models.md) is built on it. In a
run of your own, the same kit gives the messages, and `PageSurfaces` sends them:

```rust
/// Has a model draw the surface `plan` in a run, and sends each part as soon as the model has written it.
async fn plan<P: StreamingProvider>(
    (kit, model): (&ModelKit, &P),
    drawing: &Drawing,
    page: &PageRequest,
    surfaces: &mut PageSurfaces,
    run: &mut Run<ThreadSink>,
) -> Result<(), Failed>
where
    P::Error: fmt::Display,
{
    // A surface that a model never wrote to its end, because its run was stopped. Nothing on it can be used.
    for half in surfaces.unwritten() {
        surfaces.remove(&half).send(run).await?;
    }
    // What the page was shown, as far as this server knows. The model draws on it.
    let mut shown = surfaces.page(&page.catalogs);
    let mut attempts = Vec::new();
    let mut parts = kit.stream(model, &mut shown, drawing, &mut attempts);
    let drawn = loop {
        match parts.next().await {
            Ok(Some(messages)) => {
                let update = surfaces.add(page, parts.page(), "plan", &messages)?;
                surfaces.keep(run); // nothing on the plan can be pressed while it is written
                update.send(run).await?;
            }
            Ok(None) => break Ok(()),
            Err(error) => break Err(Failed::Model(error.to_string())),
        }
    };
    // It is whole: the screen, or what was there before a model that failed. Only now can it be used.
    let rest = surfaces.written(&shown, "plan")?;
    surfaces.keep(run);
    rest.send(run).await?;
    for attempt in &attempts {
        eprintln!("{attempt}"); // tokens and codes, and no word that was said
    }
    drawn
}
```

| | |
|---|---|
| `surfaces.page` | Has what the runs of this thread sent. A surface that `PageSurfaces::serve` wrote into a document is not on it: send it first, with `show(None, &surface)`, `keep` and `send` |
| `add` | Takes back what the surface offered, so a press on it is `Asks::Refused` until `written`: the label of a button may be the new one while its action is still the old one |
| `written` | Comes also after a model that failed. The kit has taken the page back to what was there before, and that can be used again |
| A run that was stopped in the middle | Never gets to `written`, and the lines of its attempts are lost with it unless you write them when the list is dropped. The next run finds the surface in `unwritten`, and removes it or writes it again |
| A model with whole answers | `kit.draw(&model, &mut page, &drawing, &mut attempts)` gives the messages of one valid answer, for a `Validator` that you hold. [Testing](testing.md#a-model-that-answers-from-a-file) calls it |
| In a conversation, between the parts | `turn.shown()`, `kit.stream`, `turn.write` and `turn.written` are the same loop. The documentation of `Turn::write` has it |

## The first HTML

`Conversations::serve` draws the screen into the first response, and [the guide](first-response.md) says what a person
gets. By hand it is three calls. `forma_a2ui::server::views` finds the compiled views of a catalog through the build's
manifest, once, before the server listens. `forma_a2ui::ssr::render` writes a surface as HTML, and
`server::with_surface` puts it into a place of a page of `forma-server`. The documentation of the module `server` has
the three in one example that runs.

| | |
|---|---|
| Who keeps what was offered | A page handler has the thread and no run. `PageSurfaces::of_thread` reads what the thread kept, `serve` writes the HTML and records what the new surface offers, and `keep_in` puts it back. Save the thread before the response leaves: a press on a served button is taken only from a thread that has recorded it |
| While a run is open | Do not save the thread: the run could not save its end over yours. `thread.is_cut()` says that one may be open. Send the page without the surface then |
| What the thread has beyond the surface | An open run, one that was cut, and a question that waits are not in the document. Say so on the page when `thread.is_cut()` or `thread.interrupts()` is not empty, and the page asks for its thread once |
| Media | An address is written only if `media_origins` of the `Page` allows it, because a browser loads it before any script has looked. The list has no default |
| What a model wrote | `Surface::from_messages` makes a surface of its messages, each checked as a page checks it. Whether a page returns what a person types is yours to say, with `send_data_model` |
| A page that is stored | The HTML holds one person's data. `forma-server` sends it with `Cache-Control: no-store` |
| The crates | All from one commit, `forma-server` and `forma-ir` too: to Cargo a crate from a registry is another one than the same crate from git, so a `RenderCtx` of the one does not fit the other |

## Where to go from here

- [A conversation](conversation.md) is the same held for you, and the place to start.
- [Security](security.md) has what your server still has to do, and [the caps](../design/agent-ui/SECURITY.md#6-caps)
  every bound with its number.
- [`run_server.rs`](../../crates/forma-ag-ui/examples/run_server.rs) has a route for each way a run can go, and
  [`by_hand/main.rs`](../../crates/forma-ag-ui/tests/by_hand/main.rs) and
  [`by_hand_server.rs`](../../crates/forma-a2ui/tests/guides/by_hand_server.rs) are where tests run every line of Rust
  on this page.
- [The index](README.md#the-guides) lists the other guides.
