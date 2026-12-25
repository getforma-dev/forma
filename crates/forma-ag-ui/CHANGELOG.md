# Changelog

## [Unreleased]

- Start the crate, on the experimental 0.x line.
- `types`, `schema` and `check`: serde types for events, messages, run input, state and capabilities, and the check table for what a type cannot carry, generated from the official schema (FORMA-465).
- `Run` writes a run in order: it sends `RUN_STARTED` and the version itself, `Sequencer` refuses every event that breaks an order rule of AG-UI 1.0, and a run that is dropped still ends its stream (FORMA-466).
- `sse::frame` and, with the `axum` feature, `RunStream`: a run as an Axum response, through a channel of 64 events, cancelled when the page goes away, stalls or presses stop (FORMA-466).
- `Run::interrupt` ends a run with what it asks, and `PendingInterrupts::answer` takes the next request's `resume` list whole or refuses it with the reason. When nothing is pending it ignores the entries and names them, so a page that missed the response to its answer is not locked out. `rfc3339` writes an expiry (FORMA-472).
- `RunRequest`, an Axum extractor for a run request that believes nothing the client sends: cross-site requests are refused before the body is read, history comes from the server's `ThreadStore` by owner and thread, and state, tools, context and forwarded properties are taken only as `DefaultTrustPolicy` allows them. `Limits` and `RunBudget` bound what one owner can ask for (FORMA-467).
- `ThreadStore` and `MemoryThreadStore` keep the conversations, and `ThreadSink` writes a run into its thread (FORMA-467).
- What a run stops to ask is kept with its `Thread`, and `RunRequest` judges the answers before the budget is asked (FORMA-474). `TrustedInput::answers` gives each one once, and `repeated_answers` those of a page that did not hear of the run that took them. Other answers are refused, and a page that does not know the question is asked again. An interrupt id is used once on a thread.
- An answer to an older question is refused with `INTERRUPT_ANSWERED` when no other one is open. Before, it was left out, and a page could take that for a yes that counted.
- A run whose process died is a cut one for whoever reads the store next. Before, a replay said that it had ended well.
- `ThreadSinkError::CallIdTooLong`: a call to a page tool whose result could not come back, because its id is longer than 249 bytes, is refused in the run that makes it.
- `Run::continue_activity` says that the page still has an activity from an earlier run, so that this run may change it (FORMA-484).
- `Rejection::ByApplication`: a handler refuses a request for a reason of its own, in the form of every other refusal (FORMA-484).
- A page gets its thread back as snapshots (FORMA-520): one that was loaded again asks with `forwardedProps.forma.replay`, and no agent runs. One that lost a response, or a second tab, gets them at the head of its next run, which starts from the thread's state. A response that costs no budget counts as an open run until its last event is handed to the connection. What does not fit into one event is left out by whole turns, and `metadata.forma.leftOut` counts it.
- A `Thread` keeps the state and the activities its runs left, and what `Run::keep` puts there for `TrustedInput::kept`. `TrustedInput::page_shows` says whether a page has the last run, and `answered_history` tells a model of the calls that nobody answered. Messages go by whole turns.
- `SequenceError::StateTooLarge`: a run cannot send a state of more than 100,000 values, which `@getforma/ag-ui` refuses. `count_values` counts as the page does.
- `RunEndpoint::audit` puts on record who approved what, which tools ran and what each run cost (FORMA-519). `Audit` gives each record to an `AuditSink` on a thread of its own, so a log that is slow or fails holds up no run, and what it loses is counted. `JsonLines` writes one line of JSON for each. A record has sizes in place of what anybody wrote, until `Audit::keep` names a member. `TrustedInput::tool` names the work that an answer allows, so that the answer is on record before the work begins.
- What a page says in `forwardedProps.forma.consent` of the consent to its tools is read for that record and for nothing else.
- The state of a request has room of its own beside the 100,000 values of the rest, so a page can send back every state it accepted.
