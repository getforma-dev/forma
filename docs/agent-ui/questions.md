# Questions, and tools of the page

**Experimental, and not published yet.** The names on this page may still change. The [quickstart](quickstart.md)
has how to build the packages from a clone.

An agent that is about to do what cannot be undone asks first. An agent that needs a detail asks for it, with fields.
And some things only the page can do, such as writing to the clipboard: the agent calls a tool, and the page runs it.
This page builds all three into a desk where a person books meeting rooms, and ends with the record that says a month
later who approved what.

You have read [A conversation](conversation.md). A question ends the run that asks it, and the answer comes with the
next request. Nothing of your server waits in between.

## The smallest that works: a yes or a no

The screen lists the bookings of a person, each with a button **Cancel**. `reply` asks before it cancels one:

```rust
async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
    // The answer. What to cancel is what this server kept with the question, and only the yes is the page's.
    // It can come a second time, from a page that did not hear of the run which took it: a room that is
    // gone is cancelled already, so nothing is done twice.
    if let Some(answer) = turn.answers().into_iter().next().cloned() {
        let kept = answer.interrupt.metadata.as_ref().and_then(|kept| kept.get("room")?.as_str());
        if let Some(room) = kept.filter(|_| answer.is_yes()) {
            turn.state.bookings.retain(|booking| booking.room != room);
        }
        return turn.show().await;
    }
    if let Some(press) = turn.pressed("cancel") {
        // The room is what the page sent. One that is not booked, or not any more, is not asked about.
        let room = press.text("room");
        if turn.state.bookings.iter().any(|booking| booking.room == room) {
            // The run ends with the question, and the next request brings the answer.
            turn.ask([Interrupt {
                id: format!("{}/cancel", turn.input.run_id()),
                reason: "approval".to_owned(),
                message: Some(format!("Cancel {room}? It cannot be brought back.")),
                metadata: Some([("room".to_owned(), json!(room))].into()),
                ..Interrupt::default()
            }]);
        }
    }
    Ok(())
}
```

`Interrupt` is of `forma_ag_ui::types`. On the page it is the one line that
[A conversation](conversation.md#a-question-before-something-is-done) has, with the words of this desk:
`askYesOrNo(talk, main.querySelector('#question')!, { yes: 'Yes, cancel it', no: 'No, keep it' })`.

Press **Cancel** beside Room 2. In the element for questions stands `Cancel Room 2? It cannot be brought back.`, with
the buttons **Yes, cancel it** and **No, keep it**. The room goes after the yes, and stays after the no. The whole
agent is one file, [`questions.rs`](../../crates/forma-a2ui/tests/guides/questions.rs), where tests run every line of
Rust on this page.

| | |
|---|---|
| What is a yes | What `answer.is_yes()` says, and nothing else. This page sends its yes as `resolved` without a payload and its no as `cancelled`. By the standard `resolved` says only that the question was answered, and another client may send its no so, with `{ "approved": false }`. So with a payload only `approved: true` is a yes. Without one it is a yes to a question that has no schema. [The record](#the-record-who-approved-what) goes by the same |
| What the answer carries | The id of the question, and a yes or a no. Which room is meant is in `answer.interrupt`, the question as this server kept it. So no page can change what a yes is for |
| While the question is open | The thread takes nothing else. After a press or a sentence the person reads `The assistant has a question. Answer it first.` |
| A double click | No question takes a press for half a second after it came, so the second click never answers it |
| A page that is loaded again | Has the question again, with its buttons |
| An id | Is used once on a thread. The id of the run is in it for that reason |
| The same answer a second time | A page that did not hear of the run which took its answer sends it again, as a person does after a run that failed. Only a page that is still open does that. Where the person closed or reloaded it, nobody sends the answer again and no question is open, so an agent that finds its work not done asks anew, with a new id. `turn.answers()` has the second one like the first. That run may have done its work, or a part, or nothing, so `reply` looks at the state, which `show` saved, and does what is missing. `turn.input.answers()` and `turn.input.repeated_answers()` have the two kinds apart |

## A question with fields

`askPerson` takes the place of `askYesOrNo`, with the same two arguments. It draws every kind of question as a form,
and a yes or a no as one with two buttons. On the server the question gets a schema, and a time:

```rust
/// The question with fields. The schema says what is asked for, and the page makes a field of each property.
fn which_room(&self, turn: &Turn<'_, Self>) -> Interrupt {
    let schema = json!({
        "type": "object",
        "properties": {
            "day": { "type": "string", "format": "date", "title": "Day" },
            "people": { "type": "integer", "minimum": 1, "maximum": MOST_PEOPLE, "title": "People" },
            "note": { "type": "string", "maxLength": 200, "title": "A note for the invitation" },
        },
        "required": ["day", "people"],
    });
    Interrupt {
        id: format!("{}/book", turn.input.run_id()),
        reason: "input".to_owned(),
        message: Some("Which day, and for how many people?".to_owned()),
        response_schema: schema.as_object().cloned().map(BTreeMap::from_iter),
        expires_at: Some(rfc3339(SystemTime::now() + self.time_to_answer)),
        ..Interrupt::default()
    }
}
```

`rfc3339` is of `forma_ag_ui`, and `time_to_answer` is ten minutes of your configuration. Press **Book a room**. The
person sees a form in a frame with your label, the one of `Setup`: the question, the fields **Day**,
**A note for the invitation (optional)** and **People**, and the buttons **Send** and **Decline**. The fields stand in
the order of `properties`, which `serde_json` sorts by the alphabet. Its feature `preserve_order` keeps the order in
which you wrote them.

| In the schema | The field |
|---|---|
| `type: "string"`, with `maxLength` | A text field |
| `format: "date"` | A field for a date |
| `type: "integer"`, with `minimum`, `maximum` | A number field |

[The assistant example](../../examples/agent-ui/assistant/README.md) asks with such a form in a whole application, and
asks once more for a day that it cannot take. The forms take a part of JSON Schema, and
[What a form is made of](#what-a-form-is-made-of) has every row of it. One keyword outside of it puts the whole schema
outside. The person then gets the question with **Approve** and **Decline**, and reads
`More was asked for than can be shown here. Your answer goes without it.`

### While the answer is on its way

| When | What stands above the form |
|---|---|
| The question is there | `Assistant is waiting for your answer.`, with your label |
| The person has pressed a button | `Your answer is being sent.` |
| The agent works on the answer | `Your answer was sent.` The form is gone |
| The agent is done | Nothing: what came of it is on the page. If it asks once more, the next question stands there |
| The server refused the request before any run, with a status from 400 to 499, or it was sent on to a sign-in (`REDIRECTED`) | `Your answer was not taken.` The form is there again, with what was entered. Why, and what to do, is what `tellPerson` says beside it, such as that the person is signed out. After an answer that may have arrived, the sentence of the next row stays |
| Anything else went wrong: the network failed, the answer broke off, or the run failed | `It is not certain that your answer arrived. Look at the page before you send it again.` The form is there again, with what was entered. The agent may have done what the answer allows, so [the same answer a second time](#the-answer-in-the-next-run) does nothing twice. The sentence stays for as long as the question is open, also when the server refuses the next try: the first one may have arrived |
| The time of every question is over | `The time to answer this is over.` |

### A wrong entry

The form holds an entry to the schema before it sends. With 40 in **People** the person reads
`Please enter 12 or less.`, and with nothing in **Day**, `Please answer this.` Nothing goes out.

The server checks again all the same, because a request need not come from a form:

```rust
let entered = answer.entry.payload.as_ref();
let is_no = entered.and_then(|entered| entered.get("approved")).is_some_and(|approved| approved != true);
if is_no || answer.entry.status != ResumeEntryStatus::Resolved {
    return Ok(None); // a no, or a question whose time was over
}
// A yes without its fields is a yes to the message alone, from a page that could not show them.
let day = entered.and_then(|entered| entered["day"].as_str()).filter(|day| is_a_day(day));
let people = entered.and_then(|entered| entered["people"].as_u64());
let people = people.filter(|people| (1..=MOST_PEOPLE).contains(people));
let (Some(day), Some(people)) = (day, people) else {
    turn.refuse("BOOKING_NOT_VALID");
    return Ok(None);
};
```

`ResumeEntryStatus` is of `forma_ag_ui::types`. **With fields, what was entered is the yes.** So `book` does not ask
`is_yes()`, which is `false` for a payload that says nothing of `approved`. It looks for a no first, and then for the
fields, and books nothing without them. A no is `cancelled`, or an `approved` that is anything but `true`: `false`, and
also `"no"`, `0` or `null`, as a page that is not ours may write it. A question that has a field `approved` among others
goes by both: `is_yes()`, and then the rest of the payload.

No payload is held to the schema on the server: what a page sent is read and bounded as anything else that a page
sends. Give `BOOKING_NOT_VALID` its sentence in `tellPerson`, as for every code of your own.

### The answer, in the next run

The answers come together, one for each question that was open, in the order in which they were asked. So `reply`
begins with them:

```rust
// The answers: one for each question that was open, in the order in which they were asked.
let answers: Vec<Answer> = turn.answers().into_iter().cloned().collect();
if let Some(last) = answers.last().map(|answer| answer.interrupt.id.clone()) {
    // A page that did not hear of the run which took its answers sends them again. What `show` saved says
    // whether that run did its work: the question that was answered last.
    if turn.state.answered == last {
        return Ok(());
    }
    let mut booked = None;
    for answer in &answers {
        match answer.interrupt.reason.as_str() {
            "approval" => cancel(turn, answer).await?,
            _ => booked = book(turn, answer).await?,
        }
    }
    turn.state.answered = last;
    turn.show().await?;
    return match booked {
        Some(booking) => invite(turn, &booking).await,
        None => Ok(()),
    };
}
```

`book` is the function around the block above, and `cancel` and `invite` come below. What kind of question an answer
belongs to is read from `answer.interrupt`, like everything else that decides what is done. `Answer` is of
`forma_ag_ui`, and `answered` is a text in the state of the desk, beside its bookings. A second booking would take the
next free room, so the state keeps which question was answered last: an id is used once on a thread.

So nothing is done twice. What comes after `show` is not made up for: when the run breaks off between the booking and
the invitation, the same answer again leaves the person with the room on the screen, and without the invitation. Where
it must not be lost, keep in the state that it is still owed, and call `invite` in the branch that returns.

### A time that runs out

A question with `expires_at` can be answered until then. Afterwards the form reads `The time to answer this is over.`
and has one button, **Continue without an answer**, which sends a no. The line above the form says the same, and a
screen reader reads it out. A yes or a no of `askYesOrNo` reads
`The time for this question is over.`, and only its no is left.

The server holds to the time too. A yes that comes late is refused with the code
[`INTERRUPT_EXPIRED`](troubleshooting.md#an-answer-to-a-question), `reply` is not called, and the question still waits
for its no. A question without `expires_at` waits as long as the thread lives.

### An answer from another tab

A second tab on the thread gets the question when it opens, and with whatever it sends next. The first answer counts.
The other tab is refused with [`INTERRUPT_ANSWERED`](troubleshooting.md#an-answer-to-a-question) when it sends another
answer: its form goes, and where it stood the person reads `This was answered already.` The notice of the page says
`This question is not open any more.`, with the button that loads the page again. That tab still shows the screen from
before the answer.

### Two questions at once

`turn.ask` takes several. **Cancel all** asks about each booking:

```rust
if turn.pressed("cancel_all").is_some() {
    // Several questions at once: the person answers all of them, and the answers come together.
    let bookings = turn.state.bookings.iter().enumerate();
    let questions: Vec<Interrupt> =
        bookings.map(|(at, booking)| Self::whether_to_cancel(turn, at, &booking.room)).collect();
    turn.ask(questions);
}
```

Each question has a form of its own, named `Assistant: question 1 of 2` with your label in front. The form of a single
question has your label alone. The label is the one of the conversation, and `askPerson(talk, element, { label })`
gives the forms another. An answer can be changed until the last question has one, and then all go out in one
request. A request that answers one of two is refused as a whole, and nothing of it runs. More than 32 questions at
once can only be declined.

## Why the question stands as it was written

A person agrees to words. So the words are shown as the agent wrote them, and everything around them is yours.

| | |
|---|---|
| The question | Is text, with every sign and every address in it. No form reads Markdown: `Delete /home/*/cache/*?` stands there whole, and a link with where it leads |
| The buttons | Are the page's own, with your words or those of the package. No word of an agent reaches a button, so an agent, or a model behind it, cannot name what a person presses |
| What a yes does | Is what the server kept with the question. The answer is an id and a decision |
| A question that says nothing | Gets no yes. The form of a question without a message that can be read has **Decline** alone. `askYesOrNo` puts `The assistant asks for a yes.` in its place, so use it only for an agent of rules that always says what it asks |

A question is your server's way to ask. For a screen that a model draws, with a button on it, this does not hold:
there the name and the context of the press decide, as [the guide on models](models.md) says.

## A tool of the page

A question is for what the server does. A tool is for what only the page can do: read its own clipboard, its place
on a map, a file that the person picks. The agent calls it, the run ends, the page runs it, and the next request
brings the result. Here the page copies the invitation for a room that was just booked.

On the page a registry has the tool, and the conversation gets it:

```ts
// assistant.ts
import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, pageTools, tellPerson } from '@getforma/a2ui/conversation';
import { createToolRegistry } from '@getforma/ag-ui';

const registry = createToolRegistry({
  // Your own question, outside of everything that an agent draws. Only a press of the person is a yes.
  consent: ({ tool, args }) => confirm(`${tool.description}\n\n${JSON.stringify(args)}`),
});
registry.register(
  {
    name: 'copy_invitation',
    description: 'Copy the invitation to your clipboard?',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  async args => {
    await navigator.clipboard.writeText((args as { text: string }).text);
    return { copied: true };
  },
  'side-effects',
);

const main = document.querySelector('main')!;
const talk = conversation({
  url: '/agent',
  catalogs: [basicCatalog],
  place: main.querySelector('[data-forma-place]'),
  hydrate: hydrateWhenReady,
  tell: tellPerson(main.querySelector('#notice')!, {
    codes: { BOOKING_NOT_VALID: 'That day or that number cannot be booked.', NO_ROOM_FREE: 'No room is free.' },
  }),
  tools: pageTools(registry),
});
askPerson(talk, main.querySelector('#question')!);
```

| | |
|---|---|
| What runs | Only a tool that is registered, once for a call, with arguments that fit its `parameters` |
| `'read-only'` or `'side-effects'` | A tool with side effects runs only after `consent` gave `true` for that call. Show `args` there: they are what the tool gets. The package draws nothing, so the question looks like your application and not like the agent |
| What it may return | Text, or anything that is JSON. All results that wait may have 1 MiB together. For more, return an address or a part |
| A tool that throws | The page hears the error through `reportError`, and the agent only that the tool failed |
| The person says no | The tool does not run, and the agent hears `the person did not allow it` |
| Rounds | The conversation sends the results back by itself. An agent that calls again and again is stopped after eight rounds, and the outcome is `failed` with the code [`TOOL_ROUNDS`](troubleshooting.md#what-the-page-says-of-a-request) |

The server has a description of its own of each tool that a page may answer, and a type that the result has to
read as:

```rust
/// The tool of the page, as the server describes it. The page offers one of this name.
fn copy_invitation() -> Tool {
    Tool {
        name: "copy_invitation".to_owned(),
        description: "Copies the invitation to the clipboard of the person".to_owned(),
        parameters: Some(
            json!({ "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] }),
        ),
        ..Tool::default()
    }
}

/// What the tool may give back. A result that does not read as this refuses its request.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Copied {
    #[allow(dead_code)]
    copied: bool,
}
```

Both go into the `Options` of its `Setup`:

```rust
options: Options {
    // The result has to read as `Copied`, or its request is refused.
    policy: DefaultTrustPolicy::new().allow_page_tool(copy_invitation(), result_reads_as::<Copied>),
    ..Options::default()
},
```

`Tool` is of `forma_ag_ui::types`, `DefaultTrustPolicy` and `result_reads_as` are of `forma_ag_ui`, and `is_a_day`
from above stands in [`questions.rs`](../../crates/forma-a2ui/tests/guides/questions.rs). A result for a call that the
server never made, a second result, and one that does not read as `Copied` are not taken.

The agent calls the tool in one line. `turn.call` sends nothing, and says so, when this page does not offer it:

```rust
/// Has the page copy the invitation. The run ends with the call, and the next request brings what the tool gave.
async fn invite(turn: &mut Turn<'_, Clerk>, booking: &Booking) -> Result<(), Failed> {
    let text = format!("{} on {}, for {} people.", booking.room, booking.day, booking.people);
    // Only a tool that this page offers is called: nobody could answer another one.
    if !turn.call("copy_invitation", &json!({ "text": text })).await? {
        return turn.say(format!("{} is booked.", booking.room)).await;
    }
    Ok(())
}
```

The result comes with the next request, which the page sends by itself. In `reply` it stands above the presses:

```rust
// What the tool of the page gave back, or why it did not run.
if let Some(result) = turn.result("copy_invitation") {
    let copied = result.error.is_none();
    let words = if copied { "The invitation is on your clipboard." } else { "The invitation was not copied." };
    return turn.say(words).await;
}
```

The room is booked before the tool is called, and `turn.show()` has saved it. So it stays booked whatever becomes of
the tool: a no, a page that was closed, a clipboard that the browser did not give.

### What a person is told after a tool

Once a tool has been called, the outcome is that of the request which carried its results, and it has
`outcome.afterTool`. The agent got the person's words with the request before, and may have acted on them. So nobody
is told to try again, or that nothing was done, and some of
[the sentences of an outcome](conversation.md#what-became-of-it-the-outcomes) change. In a `tell` of your own, do the
same where `outcome.afterTool` is there.

| The outcome after a tool | What the person reads |
|---|---|
| `busy`, `refused` and `failed`, whatever the code and the status, also without a network, and [`NOT_FINISHED`](troubleshooting.md#what-the-page-says-of-a-request). So it is for a result that is more than the server takes, and for an agent that is stopped after eight rounds: `failed` with the code [`TOOL_ROUNDS`](troubleshooting.md#what-the-page-says-of-a-request), and no `outcome.result` | `The assistant could not finish. Look at the page before you try again.`, with the button that loads the page again, but not while there is no network |
| `cut` and `asked`, a person who is signed out, [`THREAD_NOT_YOURS`](troubleshooting.md#who-asks-and-from-where), [`A2UI_CATALOG_MISMATCH`](troubleshooting.md#a-page-of-another-release-and-a-thread-that-cannot-be-read), [`BUDGET_SPENT`](troubleshooting.md#not-now) and [`STATE_UNREADABLE`](troubleshooting.md#a-page-of-another-release-and-a-thread-that-cannot-be-read), and a code that has your own sentence in `codes` | What they read without a tool |

## The record: who approved what

Somebody asks that next month, when the conversation is gone. Give the endpoint a record:

```rust
/// The record: one line of JSON for each thing that was asked, answered and done. `to` is a file that was opened to
/// append. A name that is not listed here is written as its size, because a model may have made it up.
fn record(to: impl Write + Send + 'static) -> Audit {
    Audit::new(JsonLines::new(to)).names(&["approval", "input", "cancel", "cancel_all", "book"])
}
```

`Audit` and `JsonLines` are of `forma_ag_ui`, and so is `Answer` below. In `Setup` it is
`endpoint: RunEndpoint::new(store).audit(audit)`. The endpoint sees a question and its answer. It
does not see what you do with the answer, so say it where you do it:

```rust
/// Cancels the booking that a question was about, if its answer is a yes.
async fn cancel(turn: &mut Turn<'_, Clerk>, answer: &Answer) -> Result<(), Failed> {
    let kept = answer.interrupt.metadata.as_ref().and_then(|kept| kept.get("room")?.as_str());
    let Some(room) = kept.filter(|_| answer.is_yes()) else {
        return Ok(()); // a no, or a question whose time was over
    };
    let bookings = &mut turn.state.bookings;
    // On record before it begins: what is done, and under which answer.
    let done = turn.input.tool("cancel_booking").under(answer).run(async {
        bookings.retain(|booking| booking.room != room);
        Ok::<(), Failed>(())
    });
    done.await
}
```

What `run` does is dropped with the run when the page leaves. The bookings are in the thread here, to keep the example
short. Rooms that others can book too belong in your database, and work on them on
[a task of its own](security.md#what-a-press-may-do).

A person cancels Room 2, books a room, and lets the page copy the invitation. The record of that, each line with its
event and what it names:

```text
run.began
action.taken       cancel
approval.asked     approval
run.ended          interrupt
run.began
approval.answered  approval, approved
approval.used      cancel_booking
tool.settled       cancel_booking, ran
run.ended          success
run.began
action.taken       book
approval.asked     input
run.ended          interrupt
run.began
approval.answered  input, unjudged
approval.used      book_room
tool.settled       book_room, ran
run.ended          success
run.began
tool.settled       copy_invitation, ran
run.ended          success
```

| | |
|---|---|
| In every line | The time, the owner, the thread and the run |
| `approved`, `declined`, `expired` | What became of a yes or a no. `unjudged` is an answer with fields: only you know what it means |
| `approval.used` | Is written before the work begins, and `tool.settled` after it: `ran`, `failed`, or `unknown` when the page left in between |
| A tool of the page | Has `"place": "page"`, and `notRun` when the person said no. That it ran, and that a person allowed it, is the page's word |
| What is not in it | No text of a question, no answer, no argument and no state. Of each the line has the size, as in `"message": {"bytes": 41}` |
| A log that cannot be written | Stops no run. What is lost is counted, and `audit.lost()` gives the sum |

[The record, and where it goes](by-hand-server.md#the-record-and-where-it-goes) has every event, how to keep the
words where you must, and a record in a database.

## What a form is made of

The forms are drawn with a catalog that has Column, Row, Text, Button, TextField, ChoicePicker and DateTimeInput,
each with what draws it. The Basic Catalog has them, and so has one of yours with parts replaced. `askPerson` takes
the first such catalog of the conversation, or the one that you name as `{ catalog }`.

| In the schema | Input |
|---|---|
| The whole: `type: "object"` with at most 50 `properties`. Also `required`, `title`, `description`, `$schema`, and `additionalProperties` if it is `true` or `false` | The form |
| `type: "string"`, with `minLength`, `maxLength` | A text field, with several lines if `maxLength` is over 200 or the default has lines |
| `type: "string"` with `format`: `email`, `date` or `date-time` | A text field that takes an address, a date, a date with a time. A time goes out with the zone of the computer that it was entered on |
| `type: "number"` or `"integer"`, with `minimum`, `maximum` | A number field |
| `type: "boolean"` | Yes or No, and neither until the person picks one |
| `enum` of texts, numbers, `true` and `false`, or `oneOf` with nothing but `const` and `title` in each. At most 50 | One of a list |
| `type: "array"` whose `items` are such a list, with or without `uniqueItems` | Several of a list. With nothing picked it goes out as `[]` if it is `required`, and not at all if it is not |
| `anyOf` of one of these and `{ "type": "null" }`, in either order | That input, which may be left empty. What is empty goes out as `null` if the property is `required`, and not at all if it is not |
| Each of them: `title`, `description`, `default` | The label, or else the name; a line below the input; what is there from the start. A default that does not fit is left out |

- **Everything else is outside**, a keyword that is not known too, and one thing outside makes the whole schema so.
  That holds for `pattern`, any other `anyOf`, `$ref`, an object in the object, a list of free text, a name or a
  text of more than 1,000 characters, and two names or two options that look the same. Letters of two scripts that
  look alike, such as the Latin and the Cyrillic a, are not taken for the same.
- What a person leaves empty is not in the payload. Do not put the default in its place: they may have taken it out.
- All forms together hold 10,000 inputs and options, and a question that finds no room is one without fields.
- The forms are a file of their own, which the page asks for when the first question is open. While it is on its way
  for more than half a second, the place says that the assistant has a question. When it does not come, the place
  says that the question cannot be shown, with a button that loads the page again, and nothing is answered for the
  person. The `options` of `askPerson` are `catalog`, `label` and `messages`, and `words: { coming, missing, reload }`
  for those two sentences and the button.
- The place is never `:empty`: a sentence for a screen reader stands in it before it has words. For a box that is
  there only with a question write `#question:has(button)`, and do not hide the place.

## What does not work yet

- **The forms take a part of JSON Schema**: [what a form is made of](#what-a-form-is-made-of).
- **The consent of a tool is yours to draw.** The package has a registry and no dialog.
- **A question does not end by itself.** After its time it still waits for the no of a page.

## Where to go from here

- [A conversation](conversation.md#a-question-before-something-is-done) has the question in its smallest form, and
  what a reload does to one that is open.
- [The assistant example](../../examples/agent-ui/assistant/README.md) is a whole application with a question.
- [Tools of the page](by-hand-page.md#tools-of-the-page) has every rule of the registry, and the record that the
  page itself keeps of each call.
- [The index](README.md#the-guides) lists the other guides.
