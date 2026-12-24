# Acceptance matrix

Each rule we take on from the two standards, with the ticket that owns it and the test that proves it. FORMA-456.
Which features we take on is decided in [PROFILE.md](PROFILE.md). Security rules have their own table, in [SECURITY.md](SECURITY.md), and its test names are reused here.

## How to read it

- **A row is a contract until its ticket has landed.** The owning ticket writes the test under the file and name given here, or changes the row in the same pull request. The list of landed tickets is `LANDED` in `scripts/agent-ui-docs.test.mjs`. Once every ticket of a row is on it, that script requires each test the row names to be in the file it names.
- **A stream** is a file of upstream's corpus, `spec/vendor/ag-ui/upstream/spec/1.0/conformance/streams/`. `packages/ag-ui/tests/conformance/streams.test.ts` runs them all (FORMA-474), each under its own name. **A case** is one of `conformance/core/adapter_conformance.yaml`, run by harness R of [section 3](#3-the-conformance-suites).
- `%s` in a name stands for each value the test runs over.
- FORMA-468 keeps its lane in `e2e/agent-ui/official-client.test.mjs`.

| Section | Source | Rows |
|---|---|---|
| [1](#1-the-rules-of-ag-ui-10) | Every MUST and MUST NOT of AG-UI 1.0 | P-01 to P-44 for the producer, C-01 to C-43 for the consumer, H-01 to H-06 for the application |
| [2](#2-what-a2ui-asks-of-a-framework-adapter) | A2UI's adapter specification | A-01 to A-20 |
| [3](#3-the-conformance-suites) | The suites of [CONFORMANCE.md](CONFORMANCE.md) | S-01 to S-46 |
| [4](#4-the-rest-of-the-plan) | Our own design record | M-01 to M-26 |

## 1. The rules of AG-UI 1.0

Paths are under `spec/vendor/ag-ui/upstream/docs/spec/1.0/`. A number is the line of the statement's first MUST.
The text holds the word MUST 239 times, in 207 statements. Two of the 239 only define the key word. A script took the statements out, and checked that each is in a table below.

| Who must | Statements | Times MUST is said |
|---|---|---|
| Producer: `forma-ag-ui` | 61 | 65 |
| Consumer: `@getforma/ag-ui` | 58 | 69 |
| Both | 11 | 15 |
| The application | 8 | 9 |
| A feature the profile sets aside | 65 | 75 |
| Nobody in particular | 4 | 6 |

A consumer in the standard's words is the page. When the page sends a request, some rules for its content bind the server that reads it, so a statement can stand in both tables.

### 1.1 Producer

| Id | Source | Rule | Ticket | Proved by |
|---|---|---|---|---|
| P-01 | `architecture.mdx:94`<br>`basic/processing.mdx:186`<br>`events/lifecycle.mdx:57`<br>`events/tool-calls.mdx:250` | Emit only events, properties and outcomes the schema describes, and none of the reserved part names. | FORMA-466, FORMA-468 | `crates/forma-ag-ui/tests/builder.rs` > "every_sequence_the_builder_allows_validates_against_the_official_schema"; "an_event_type_or_outcome_the_schema_does_not_describe_is_refused"<br>`e2e/agent-ui/official-client.test.mjs` > "every scenario validates against the schema and is accepted by the official client" |
| P-02 | `basic/index.mdx:62, 66`<br>`basic/metadata.mdx:16` | Leave an absent optional field out. Never write it as `null`. | FORMA-465 | `crates/forma-ag-ui/tests/types.rs` > "an_absent_optional_is_left_out_and_null_is_never_written"; "null_is_not_a_way_to_write_absent" |
| P-03 | `basic/index.mdx:77` | Keep a `null` that is data inside an open object, such as metadata or state. | FORMA-465 | `crates/forma-ag-ui/tests/check.rs` > "what_the_schema_leaves_open_is_kept" |
| P-04 | `events/tool-calls.mdx:98` | The content of a tool result is a string or an ordered list of content parts. | FORMA-465 | `crates/forma-ag-ui/tests/schema_fixtures.rs` > "every_invalid_fixture_is_refused_for_the_recorded_reason" (`ToolCallResultEvent/invalid/content-object`) |
| P-05 | `basic/index.mdx:88` | Never use a run id twice on one thread. | FORMA-467 | `crates/forma-ag-ui/tests/input.rs` > "a_run_id_already_used_on_the_thread_is_refused" |
| P-06 | `basic/index.mdx:91` | A message id is unique within its thread. | FORMA-467 | `crates/forma-ag-ui/tests/thread_store.rs` > "a_new_message_never_takes_an_id_the_thread_already_holds" |
| P-07 | `events/lifecycle.mdx:14` | A stream begins with `RUN_STARTED` or `RUN_ERROR`. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "nothing_can_be_sent_before_run_started_except_run_error" |
| P-08 | `basic/run-input.mdx:22` | Both boundary events of a run carry the same thread id and run id. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "both_boundary_events_carry_the_ids_the_run_was_opened_with" |
| P-09 | `basic/versioning.mdx:85` | Declare the version we speak on `RUN_STARTED`. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "run_started_declares_protocol_version_1_0" |
| P-10 | `basic/patterns/streaming.mdx:21, 22` | Do not open an item that is open, and do not continue or close one that is not. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "an_item_cannot_be_opened_twice"; "content_or_end_without_a_start_is_refused" |
| P-11 | `basic/patterns/streaming.mdx:24`<br>`events/lifecycle.mdx:91` | Close every message, tool call and step before `RUN_FINISHED`, also when the run was cancelled. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "finish_is_refused_while_anything_is_open_for_every_outcome" |
| P-12 | `events/lifecycle.mdx:215, 217` | A step opens once under its name, is closed only if it was opened, and is closed before the run finishes. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_step_cannot_be_opened_twice_or_closed_unopened" |
| P-13 | `events/text-messages.mdx:58`<br>`events/tool-calls.mdx:63` | A message or call that is reopened keeps its owner, role and name, or its tool name and parent message. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_reopened_item_that_changes_what_its_opener_said_is_refused" |
| P-14 | `basic/patterns/streaming.mdx:96, 100, 108`<br>`changelog.mdx:54`<br>`events/tool-calls.mdx:72` | The first chunk carries what opening needs, and a later chunk never contradicts it. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_first_chunk_without_what_opening_needs_is_refused"; "a_chunk_that_contradicts_its_opener_is_refused" |
| P-15 | `basic/patterns/streaming.mdx:89` | Do not mix chunks and explicit events within one item. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "mixing_chunks_and_explicit_events_in_one_item_is_refused" |
| P-16 | `events/lifecycle.mdx:88, 89` | A run stopped for a reason that is not a failure ends with the cancelled outcome, never as success. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_stopped_run_ends_cancelled" |
| P-17 | `events/lifecycle.mdx:180, 186` | Nothing follows the end of a run but `RUN_STARTED`, or `RUN_ERROR` after `RUN_FINISHED`. | FORMA-466 | `crates/forma-ag-ui/src/run.rs`, a `compile_fail` example: "so an event after one does not compile" |
| P-18 | `events/lifecycle.mdx:193` | Close a run before opening the next one on the same stream. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_second_run_cannot_start_while_one_is_open" |
| P-19 | `events/lifecycle.mdx:199` | Restate history as snapshots, never as a new series of message events. | FORMA-520 | `crates/forma-ag-ui/tests/thread_store.rs` > "a_replayed_thread_arrives_as_snapshots"<br>`e2e/agent-ui/replay.test.mjs` > "a page that is loaded again in the middle of a conversation has all of it, and goes on with small changes" |
| P-20 | `basic/patterns/snapshots.mdx:42`<br>`basic/run-input.mdx:117` | Send a state change only against a baseline: the state in the request, until our first snapshot replaces it. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_state_delta_without_a_baseline_is_refused"; "a_state_delta_is_computed_against_the_admitted_input_state" |
| P-21 | `basic/patterns/snapshots.mdx:42`<br>`events/activity.mdx:59` | Send an activity change only for an activity we created with a snapshot. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "an_activity_delta_without_its_snapshot_is_refused" |
| P-22 | `events/activity.mdx:56, 65, 66` | An activity change repeats the activity type, and its result is still an object. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "an_activity_patch_that_replaces_the_root_with_another_kind_of_value_is_refused"<br>`crates/forma-ag-ui/tests/schema_fixtures.rs` > "every_invalid_fixture_is_refused_for_the_recorded_reason" (the type is required) |
| P-23 | `basic/patterns/index.mdx:13` | Never need a message from the page during a run. | FORMA-468 | `e2e/agent-ui/official-client.test.mjs` > "every scenario completes on one request and one response" |
| P-24 | `basic/patterns/interrupt-resume.mdx:18, 112` | A run that stopped to ask ends with the interrupt outcome, and never as success while a question is open. | FORMA-472 | `crates/forma-ag-ui/tests/interrupts.rs` > "a_run_with_an_open_interrupt_cannot_finish_as_success" |
| P-25 | `basic/patterns/interrupt-resume.mdx:28` | Interrupt ids are unique within the run. | FORMA-472, FORMA-474 | `crates/forma-ag-ui/tests/interrupts.rs` > "two_interrupts_with_one_id_are_refused"<br>`crates/forma-ag-ui/tests/thread_interrupts.rs` > "an_interrupt_id_is_used_once_on_a_thread" (Forma: within the thread) |
| P-26 | `basic/patterns/interrupt-resume.mdx:49` | A resume entry answers only an interrupt of the run being continued. When nothing is pending it is ignored with a warning, and it never counts as an approval. | FORMA-472, FORMA-474, FORMA-517 | `crates/forma-ag-ui/tests/interrupts.rs` > "a_resume_for_an_interrupt_this_server_did_not_issue_never_counts_as_an_approval"; "an_answer_to_an_interrupt_that_is_not_pending_is_refused"; "an_answer_on_a_thread_that_waits_for_nothing_is_ignored_and_approves_nothing"<br>`crates/forma-ag-ui/tests/thread_interrupts.rs` > "an_old_answer_while_the_next_question_is_open_gets_that_question"; "an_answer_to_an_older_question_is_refused_when_nothing_is_open"<br>`e2e/agent-ui/official-client.test.mjs` > "a thread goes on when the page never saw its answer arrive, and nothing runs twice" |
| P-27 | `basic/patterns/interrupt-resume.mdx:54, 103` | An interrupt without an entry is neither consent nor abandonment: the action does not run. A request that leaves one out is refused, and one that knows of none is asked again. | FORMA-472, FORMA-474 | `crates/forma-ag-ui/tests/thread_interrupts.rs` > "a_page_that_does_not_know_the_questions_is_asked_again"; "a_refused_answer_costs_no_budget_and_leaves_the_questions_open"<br>`crates/forma-ag-ui/tests/interrupts.rs` > "a_resume_that_leaves_an_interrupt_uncovered_is_refused_and_nothing_runs"<br>`crates/forma-ag-ui/tests/run_server.rs` > "a_thread_that_was_asked_takes_nothing_but_the_whole_answer" |
| P-28 | `events/tool-calls.mdx:162` | Never answer a call to a tool the page runs. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_result_for_a_page_tool_is_refused"<br>`crates/forma-ag-ui/tests/tool_results.rs` > "a_later_run_cannot_answer_a_page_tool" |
| P-29 | `events/tool-calls.mdx:165` | A run that waits for a page tool ends as success or with no outcome, not as interrupted. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "a_run_that_leaves_a_page_tool_pending_does_not_end_interrupted" |
| P-30 | `events/tool-calls.mdx:172` | If the end of the run lists pending calls, it lists exactly the calls without a result. | FORMA-466 | `crates/forma-ag-ui/tests/builder.rs` > "the_pending_list_is_exactly_the_calls_without_a_result" |
| P-31 | `basic/processing.mdx:180` | Unknown material in a request is ignored. A malformed known field refuses the request. | FORMA-467 | `crates/forma-ag-ui/tests/input.rs` > "an_unknown_member_is_ignored_and_a_malformed_known_field_is_refused_before_a_stream_opens" |
| P-32 | `basic/run-input.mdx:38` | `messages` is the complete history the server is shown. **Forma departs here:** see [Departures](#departures-and-gaps). | FORMA-467 | `crates/forma-ag-ui/tests/trust_policy.rs` > "client_system_and_assistant_messages_never_reach_the_history" |
| P-33 | `basic/run-input.mdx:98` | A missing tool list means an empty one. | FORMA-467 | `crates/forma-ag-ui/tests/input.rs` > "a_missing_tool_list_is_read_as_an_empty_one" |
| P-34 | `basic/run-input.mdx:50, 79` | A content part or file handle the server cannot use never fails the run. | FORMA-467 | `crates/forma-ag-ui/tests/input.rs` > "a_content_part_the_server_cannot_use_does_not_refuse_the_request" |
| P-35 | `events/tool-calls.mdx:139, 142` | A tool result part the model cannot take is dropped, and the call is still answered, if need be with the empty string. | FORMA-514 | `crates/forma-a2ui/tests/agent_kit.rs` > "a_result_whose_every_part_is_dropped_is_answered_with_the_empty_string" |
| P-36 | `basic/run-input.mdx:69` | Never fetch or parse a provider file handle. | FORMA-467 | `crates/forma-ag-ui/tests/no_fetch.rs` > "a_url_media_source_is_passed_on_unfetched"; "a_file_handle_is_passed_on_unread" |
| P-37 | `basic/versioning.mdx:93, 97` | Serve a request that declares a newer minor version, and answer with our own version. | FORMA-467 | `crates/forma-ag-ui/tests/input.rs` > "a_newer_minor_version_is_served_and_answered_with_1_0" |
| P-38 | `basic/run-input.mdx:125` | An intermediary passes `forwardedProps` on unaltered. Forma has no intermediary before the gateway. | FORMA-521 | `crates/forma-ag-ui/tests/gateway.rs` > "forwarded_properties_reach_the_agent_unaltered" (written by the gateway's build ticket) |
| P-39 | `basic/versioning.mdx:16, 18`<br>`events/passthrough.mdx:63` | Never put a run's outcome, a message, a tool call or a result only in an addition or a custom event. | FORMA-484 | `e2e/agent-ui/official-client.test.mjs` > "the official client draws the same run with the Forma additions present and absent" |
| P-40 | `events/lifecycle.mdx:148, 151` | Token totals follow the standard's way of counting, whatever the provider reports. | FORMA-514 | `crates/forma-a2ui/tests/agent_kit.rs` > "a_provider_that_counts_cached_or_reasoning_tokens_apart_has_them_added_once" |
| P-41 | `events/lifecycle.mdx:154` | Never report zero for a count we do not have. | FORMA-465 | `crates/forma-ag-ui/tests/types.rs` > "an_absent_optional_is_left_out_and_null_is_never_written" |
| P-42 | `events/lifecycle.mdx:163` | A run does not count the usage of a run it spawned. | FORMA-521 | `crates/forma-ag-ui/tests/gateway.rs` > "the_usage_of_a_spawned_run_is_not_added_to_its_parent" (written by the gateway's build ticket) |
| P-43 | `basic/transports/http-sse.mdx:26` | Frame the stream with LF line endings. | FORMA-466 | `crates/forma-ag-ui/tests/sse.rs` > "the_frames_equal_the_fixture_byte_for_byte" |
| P-44 | `basic/transports/index.mdx:16, 47` | Over HTTP, offer the SSE binding: ordered events, the request first, an end that differs from a cut, and an HTTP error for a request we refuse. | FORMA-466, FORMA-467 | `crates/forma-ag-ui/tests/response_headers.rs` > "a_run_response_is_an_event_stream_with_no_store_and_nosniff"<br>`crates/forma-ag-ui/tests/input.rs` > "an_invalid_request_gets_an_http_error_and_no_stream" |

### 1.2 Consumer

| Id | Source | Rule | Ticket | Proved by |
|---|---|---|---|---|
| C-01 | `architecture.mdx:94`<br>`basic/processing.mdx:14, 65, 67, 75` | Drop an event of an unknown type with a warning, and go on. It never reaches the application. | FORMA-469 | stream `unknown-event-dropped` |
| C-02 | `architecture.mdx:94`<br>`basic/processing.mdx:16, 65, 67, 75` | Strip an unknown property with a warning, and go on. It does not survive into the value the application gets. | FORMA-469 | stream `unknown-property-stripped` |
| C-03 | `basic/processing.mdx:18, 65, 67, 75` | Strip or drop an unknown member of a union, and keep the rest. | FORMA-469, FORMA-471, FORMA-473 | streams `unknown-outcome-stripped`, `unknown-part-in-message-list`, `state-delta-unknown-op-dropped` |
| C-04 | `basic/processing.mdx:19` | A known field with a wrong value fails the run. It is never repaired or ignored. | FORMA-465, FORMA-469 | streams `malformed-known-field-fatal`, `unknown-outcome-array-fatal`, `reasoning-message-wrong-role-fatal`<br>`packages/ag-ui/tests/schema-fixtures.test.ts` > "refuses every invalid schema fixture for the reason upstream records" |
| C-05 | `basic/index.mdx:77`<br>`basic/patterns/snapshots.mdx:47`<br>`basic/processing.mdx:81` | Keep what an open object holds, `null` values and extra members of a patch operation included. | FORMA-465, FORMA-471, FORMA-473 | streams `open-metadata-preserved`, `open-object-patch-op-extras`<br>`packages/ag-ui/tests/check.test.ts` > "keep what the schema leaves open: metadata keys, and members of a JSON Patch operation" |
| C-06 | `events/index.mdx:25` | Accept every event the schema describes, also from a family the page does not use. | FORMA-469 | `packages/ag-ui/tests/reader/pipeline.test.ts` > "every valid event of every type passes a client that lists no family" |
| C-07 | `basic/processing.mdx:117, 126, 155, 161, 165` | The order is middleware, enforcement, chunk expansion, sequence check, then application code. Middleware sees everything first, chunks included. | FORMA-469, FORMA-470 | `packages/ag-ui/tests/reader/pipeline.test.ts` > "middleware sees an unknown event and an unexpanded chunk before anything is checked"<br>`packages/ag-ui/tests/chunks/order.test.ts` > "middleware sees an unexpanded chunk and the application does not" |
| C-08 | `basic/processing.mdx:169` | The same order holds for every event that reaches the application, replay included. | FORMA-469, FORMA-520 | `packages/ag-ui/tests/reader/pipeline.test.ts` > "a replayed stream passes the same stages" |
| C-09 | `basic/processing.mdx:146` | A malformed chunk is refused, never repaired. | FORMA-470 | `packages/ag-ui/tests/chunks/malformed.test.ts` > "a chunk with a malformed known field fails the run before expansion" |
| C-10 | `basic/patterns/streaming.mdx:58`<br>`events/text-messages.mdx:75`<br>`events/tool-calls.mdx:72` | Expand chunks into start, content and end before the sequence check. | FORMA-470 | streams `chunk-expansion-assembles`, `chunk-repeat-identical-accepted`, `raw-does-not-close-chunk-stream`, `custom-closes-chunk-stream-fatal` |
| C-11 | `basic/patterns/streaming.mdx:103`<br>`events/tool-calls.mdx:72` | A first chunk that lacks a required field fails the run. No identifier is invented. | FORMA-470 | streams `first-chunk-missing-id-fatal`, `first-tool-chunk-missing-name-fatal` |
| C-12 | `basic/patterns/streaming.mdx:113`<br>`events/tool-calls.mdx:72` | A later chunk that contradicts its opener fails the run. | FORMA-470 | streams `chunk-conflicting-role-fatal`, `chunk-conflicting-tool-name-fatal` |
| C-13 | `events/lifecycle.mdx:14, 232` | A stream that opens with anything but `RUN_STARTED` or `RUN_ERROR` fails. | FORMA-469 | streams `first-event-not-run-started-fatal`, `run-error-first-run-continues` |
| C-14 | `events/lifecycle.mdx:188, 232` | After a run has closed, any event but the ones the standard admits fails the stream. | FORMA-469 | streams `event-after-run-finished-fatal`, `run-error-then-new-run-continues`<br>`packages/ag-ui/tests/reader/order.test.ts` > "after RUN_FINISHED only RUN_ERROR or a new RUN_STARTED reaches application code" |
| C-15 | `events/lifecycle.mdx:232` | A nested run, an unopened or doubly opened item, and anything open at `RUN_FINISHED` fail the run. | FORMA-469, FORMA-470 | streams `nested-run-started-fatal`, `content-without-start-fatal`, `step-finished-without-start-fatal`, `open-message-at-run-finished-fatal`<br>`packages/ag-ui/tests/reader/order.test.ts` > "a step or message opened twice fails the run"; "a step or message still open at RUN_FINISHED fails the run"<br>`packages/ag-ui/tests/tools/order.test.ts` > "a tool call still open at RUN_FINISHED fails the run" |
| C-16 | `events/lifecycle.mdx:126, 185` | `RUN_ERROR` means the run failed, also when it comes after `RUN_FINISHED`. | FORMA-469 | stream `late-run-error-after-finished-run-continues`<br>`packages/ag-ui/tests/reader/order.test.ts` > "RUN_ERROR after RUN_FINISHED turns the finished run into a failed one" |
| C-17 | `events/lifecycle.mdx:241` | A failure the agent reports and a stream we refuse are never presented as each other. | FORMA-469 | `packages/ag-ui/tests/reader/order.test.ts` > "a reported failure settles as failed and a broken stream as rejected" |
| C-18 | `basic/transports/http-sse.mdx:46`<br>`basic/transports/index.mdx:53`<br>`events/lifecycle.mdx:114` | A stream that ends without its last event is cut. It is never reported as success, and no ending is made up, also when we stopped reading. | FORMA-469 | `packages/ag-ui/tests/reader/truncation.test.ts` > "a stream that ends without its last event is reported as cut, never as finished"; "stop() settles the run as aborted and adds no RUN_FINISHED" |
| C-19 | `events/lifecycle.mdx:105` | A cancelled run is shown neither as success nor as failure. | FORMA-469 | stream `run-finished-cancelled-outcome-accepted`<br>`packages/ag-ui/tests/reader/order.test.ts` > "a cancelled run settles with its own outcome" |
| C-20 | `basic/index.mdx:38, 41, 99` | Nothing is decided from `timestamp` or `rawEvent`, and no identifier is taken apart. | FORMA-469 | `packages/ag-ui/tests/reader/pipeline.test.ts` > "a run gives the same result with timestamps reversed, raw events changed and every id replaced" |
| C-21 | `events/passthrough.mdx:30` | Nothing in a `RAW` event opens, closes or changes anything. | FORMA-469, FORMA-470 | streams `raw-and-custom-pass-through`, `raw-does-not-close-chunk-stream` |
| C-22 | `events/passthrough.mdx:54` | A custom event with an unknown name is ignored. | FORMA-469 | stream `raw-and-custom-pass-through` |
| C-23 | `basic/transports/http-sse.mdx:30` | Ignore SSE fields other than `data`, and tolerate comments. | FORMA-469 | `packages/ag-ui/tests/reader/sse.test.ts` > "event, id, retry and comment lines change nothing" |
| C-24 | `basic/transports/http-protobuf.mdx:16, 22` | Send an explicit `Accept` for SSE, because we do not read protobuf. | FORMA-469 | `packages/ag-ui/tests/reader/transport.test.ts` > "the request accepts text/event-stream and no wildcard" |
| C-25 | `basic/run-input.mdx:30`<br>`basic/versioning.mdx:85` | Declare the version we speak in the request. | FORMA-469 | stream `current-peer-declares-protocol-version` |
| C-26 | `basic/versioning.mdx:113` | Without a declaration from the peer, treat it as current. | FORMA-471 | `packages/ag-ui/tests/version.test.ts` > "a producer that declares no version is read as a current one" |
| C-27 | `basic/index.mdx:88` | Never use a run id twice on one thread. | FORMA-469 | `packages/ag-ui/tests/reader/transport.test.ts` > "each run sends a run id of its own" |
| C-28 | `basic/processing.mdx:176` | Before sending, remove unknown material from the request. A malformed known field stops it before anything is sent. | FORMA-469 | `packages/ag-ui/tests/reader/transport.test.ts` > "an unknown member is removed from the request with a warning"; "a malformed known field sends nothing" |
| C-29 | `basic/run-input.mdx:54`<br>`events/activity.mdx:77` | Remove activity messages from `messages` before sending. | FORMA-469 | `packages/ag-ui/tests/reader/transport.test.ts` > "no activity message is ever sent" |
| C-30 | `basic/metadata.mdx:16, 32, 36` | Metadata is absent or an object. It merges key by key, the last write wins, and the merge does not recurse. | FORMA-471 | streams `metadata-merges-last-write-wins`, `tool-call-metadata-lands-on-the-call` |
| C-31 | `basic/patterns/snapshots.mdx:19`<br>`events/state.mdx:16` | A snapshot replaces, except an activity snapshot with `replace: false`. | FORMA-469, FORMA-473 | streams `state-snapshot-replaces`, `state-falsy-snapshot-applies`, `state-null-snapshot-applies`, `activity-replace-false-preserves` |
| C-32 | `basic/patterns/snapshots.mdx:62, 64` | A patch that does not apply changes nothing and is reported. | FORMA-473 | stream `state-delta-unappliable-warns-and-keeps`<br>`packages/ag-ui/tests/families/activities.test.ts` > "an activity patch that fails half way leaves the content as it was and warns" |
| C-33 | `basic/patterns/snapshots.mdx:72` | After a patch that did not apply, the next snapshot is adopted. | FORMA-473 | `packages/ag-ui/tests/state/recovery.test.ts` > "a snapshot after a skipped patch is adopted, and later patches apply to it" |
| C-34 | `events/activity.mdx:30` | Tolerate an activity type we do not know. | FORMA-469 | `packages/ag-ui/tests/families/activities.test.ts` > "an activity of an unknown type is kept and nothing fails" |
| C-35 | `events/activity.mdx:63` | A change to an activity that does not exist, or to a message that is not one, is skipped. | FORMA-469 | stream `activity-delta-missing-target-tolerated`<br>`packages/ag-ui/tests/families/activities.test.ts` > "a change aimed at a text message is skipped" |
| C-36 | `events/reasoning.mdx:117` | An encrypted value for an unknown item never fails the run. | FORMA-469 | stream `encrypted-value-unknown-entity-tolerated` |
| C-37 | `events/tool-calls.mdx:50` | Do nothing with a tool call's arguments before `TOOL_CALL_END`. | FORMA-470 | `packages/ag-ui/tests/tools/page-tools.test.ts` > "a page tool does not run while its arguments are still arriving" |
| C-38 | `events/tool-calls.mdx:177` | If the end of the run does not list pending calls, work them out from the stream. | FORMA-470 | `packages/ag-ui/tests/tools/page-tools.test.ts` > "calls without a result are pending when RUN_FINISHED does not list them" |
| C-39 | `events/tool-calls.mdx:182` | The next run answers every pending call, a failure or a refusal included. | FORMA-470 | `packages/ag-ui/tests/tools/page-tools.test.ts` > "the next request holds one tool message for each pending call, a declined one included" |
| C-40 | `basic/run-input.mdx:69`<br>`schema.mdx:843` | Never fetch or parse a provider file handle. | FORMA-470 | stream `tool-result-file-source-passes-through` |
| C-41 | `basic/patterns/interrupt-resume.mdx:49, 54, 59` | A resuming request covers every interrupt of the last interrupted run, or nothing is sent. | FORMA-472, FORMA-517 | `packages/ag-ui/tests/interrupts/resume.test.ts` > "resume() without an entry for every interrupt sends nothing"; "an entry for an interrupt of another run is refused"; "an expired interrupt can be cancelled and not resolved"<br>`e2e/agent-ui/official-client.test.mjs` > "an answer that is incomplete, unknown, repeated or too late is refused by the page and by the server"<br>`packages/a2ui/tests/approvals/answer.test.ts` > "several questions are sent together, each with its own answer, and one that is answered can be changed until then"<br>`e2e/agent-ui/approval.test.mjs` > "the agent asks, the form appears, the person answers, and the run resumes with the answer" |
| C-42 | `events/lifecycle.mdx:154` | An absent token count is unknown, not zero. | FORMA-471 | `packages/ag-ui/tests/families/usage.test.ts` > "a count the producer left out stays absent in the totals" |
| C-43 | `basic/patterns/snapshots.mdx:39`<br>`events/state.mdx:25`<br>`basic/run-input.mdx:114` | The changes of a run build on the state its request carried, or on the empty object. The text says so without a MUST for the consumer, but a producer must count on it. | FORMA-469, FORMA-473 | `packages/ag-ui/tests/state/state.test.ts` > "the changes of a run build on the state its request carried" |

### 1.3 The application

These bind whoever acts on what arrives. The packages make the safe way the default.

| Id | Source | Rule | Ticket | Proved by | What stays with the application |
|---|---|---|---|---|---|
| H-01 | `events/tool-calls.mdx:263` | Tool arguments are untrusted input, checked against the tool's schema. | FORMA-470 | `packages/ag-ui/tests/tools/page-tools.test.ts` > "arguments that fail the tool's schema never reach it" | The registry checks before it calls the tool. Escaping in a query or a command stays with the tool |
| H-02 | `events/tool-calls.mdx:268`<br>`index.mdx:100` | Nothing is shown as approved by the person when it was not. | FORMA-518 | `packages/ag-ui/tests/tools/consent.test.ts` > "state or text from the stream cannot mark a call approved" | Consent lives in the application's own control (AS-7) |
| H-03 | `events/tool-calls.mdx:269` | Text in a tool result is neither protocol material nor an instruction. | FORMA-470, FORMA-514 | `packages/ag-ui/tests/tools/page-tools.test.ts` > "a result that looks like an event stays text"<br>`crates/forma-a2ui/tests/agent_kit.rs` > "text_from_the_page_never_enters_the_system_role" | AS-22 |
| H-04 | `events/passthrough.mdx:76`<br>`index.mdx:105` | Streamed content, `RAW` and `CUSTOM` payloads included, is never rendered as markup or executed. | FORMA-489, FORMA-486, FORMA-459 | `packages/a2ui/tests/security/text-sinks.test.ts` > "hostile markup in every string setting of %s stays text"<br>`scripts/agent-ui-source-guard.test.mjs` > "the production bundle of every page entry is free of the same constructs, and of console calls" | AS-1. Outside a surface, `selectMessages` gives strings, and the application writes them |
| H-05 | `events/state.mdx:91` | State is checked before anything acts on it. | FORMA-467 | `crates/forma-ag-ui/tests/trust_policy.rs` > "client_state_that_fails_its_schema_is_refused" | The server checks what a page sends. In the page the check is the application's |
| H-06 | `basic/processing.mdx:131` | Middleware is ready for a chunk in either form. | FORMA-469 | `packages/ag-ui/tests/reader/pipeline.test.ts` > "middleware sees an unknown event and an unexpanded chunk before anything is checked" | Our reader always hands middleware the unexpanded form |

### 1.4 Set aside by the profile

| Feature | Status in the profile | Statements | Where |
|---|---|---|---|
| Declared capabilities | Later, FORMA-522 | 10 | `basic/capabilities.mdx:27, 39, 71, 78, 98, 107, 122, 132, 137, 140` |
| Reasoning, including the encrypted value | Later, FORMA-522 | 10 | `basic/patterns/streaming.mdx:99`<br>`events/reasoning.mdx:25, 38, 41, 45, 67, 69, 76, 80, 130` |
| Subagents | Later, FORMA-522 | 25 | `basic/patterns/streaming.mdx:147, 149`<br>`events/activity.mdx:46`<br>`events/subagents.mdx:14, 16, 31, 33, 35, 36, 38, 43, 59, 66, 68, 75, 79, 82, 85, 92, 97, 105, 108, 114, 119`<br>`events/tool-calls.mdx:39` |
| The protobuf binding | Decline | 7 | `basic/processing.mdx:32, 50`<br>`basic/transports/http-protobuf.mdx:20, 32, 43, 56, 63` |
| Shims for peers older than 1.0 | Decline | 12 | `basic/versioning.mdx:25, 31, 46, 48, 50, 58, 63, 66, 117, 118`<br>`events/tool-calls.mdx:151, 152` |
| A transport of our own (the WebSocket entry) | Decline | 1 | `basic/transports/index.mdx:63` |

### 1.5 Statements without a row

| Where | Why it has no row |
|---|---|
| `index.mdx:18` | Defines the key words. It asks for nothing |
| `index.mdx:59` | Defines conformance: every rule for the roles an implementation plays. Sections 1.1 to 1.3 are that list |
| `basic/index.mdx:26` | Support the event model and the patterns. Proved by gate G1 (FORMA-474) and the official client (FORMA-468) |
| `basic/versioning.mdx:12` | A rule for the authors of the standard. C-01 to C-03 hold our side of it |

### Departures and gaps

| Rule | What Forma does | Why |
|---|---|---|
| `messages` is the complete history (P-32) | The server takes history from its own store. From the request it takes the person's new messages at the end and the results of page tools. The page still sends the whole history, so another server can use it | A history the browser sent is the main route for injection (AU-11, AS-4) |
| Every order rule is fatal for a consumer (C-15) | The rules for a run are always checked. The order of messages, steps and tool calls is checked only for the families the page names. For another family the events reach `onEvent` with one `unreduced-event` warning | A page does not load the code of a family it does not read, and nothing reduces those events |
| The order rules of reasoning and subagents (1.4) | The reader checks the shape of these events, then passes them on without checking their order or owner | No Forma producer sends them: `Sequencer` refuses them. Until FORMA-522, a remote agent's broken sequence in these two families is not refused. A step does know its owner, so the agent and its subagents may each have a step of one name open. The Later streams of [CONFORMANCE.md](CONFORMANCE.md) show which |

So we do not claim full conformance to AG-UI 1.0: the standard asks for every MUST of a role (`index.mdx:59`).

## 2. What A2UI asks of a framework adapter

Source: `spec/vendor/a2ui/upstream/blueprints/modules/a2ui_framework_adapter.blueprint.md`, section 8 for the 14 test areas and section 9 for the 6 checks on a gallery.

| Id | Source line | Test area | What it asks | Ticket | Proved by |
|---|---|---|---|---|---|
| A-01 | 505 | Tree Hierarchy | A surface draws the same tree as the message, children in the declared order. | FORMA-486 | case `tree_hierarchy_declared_order` |
| A-02 | 506 | Single-message surface | A `createSurface` with components and data draws without a second message. | FORMA-486 | case `single_message_v10_surface_render` |
| A-03 | 507 | Progressive Arrival | A child that has not arrived draws nothing, then appears in place without rebuilding its parent. | FORMA-486, FORMA-497 | case `progressive_arrival_placeholder_upgrade_in_place`<br>`packages/a2ui/e2e/streaming.spec.ts` > "a surface in %s slices never throws and no drawn component is rebuilt" (20 and 200) |
| A-04 | 508 | Dynamic Repeaters | A list follows its array on insert, delete and reorder, and `@index` gives the position. | FORMA-490 | case `dynamic_repeater_list_insert_delete_reorder_and_index`<br>`conformance/core/index_function.yaml` > `test_index_function_in_collection_loop`, `test_index_function_with_offset`, `test_index_function_nested_path`, `test_index_function_outside_loop_error`<br>`packages/a2ui/e2e/list-keys.spec.ts` > "with the key hint a reorder of 1,000 rows moves nodes and creates none" |
| A-05 | 509 | Two-Way Binding | Input writes to the data model, and everything that reads it updates. | FORMA-491, FORMA-492 | cases `two_way_binding_control_write_updates_dependents`, `two_way_binding_inputs_checkbox_choice_slider_datetime` |
| A-06 | 510 | Action Execution | An `event` action goes out with its scoped context. A `functionCall` action runs here when the function is local. Calling the agent instead is Later (FORMA-523). | FORMA-491 | case `action_execution_event_vs_local_function_call` |
| A-07 | 511 | User activation | `openUrl` runs from a real gesture and is refused without one. | FORMA-478, FORMA-491 | case `user_activation_gated_function_gesture_vs_programmatic` |
| A-08 | 512 | Multiple catalogs | Components of two catalogs on one surface both draw, each with its own settings. | FORMA-480, FORMA-498 | case `multi_catalog_mixed_surface_rendering` |
| A-09 | 513 | Validation results | An error disables the control and shows its message. A warning leaves it enabled. `false` counts as an error. | FORMA-478, FORMA-492 | case `validation_results_error_disables_warning_allows` |
| A-10 | 514 | Accessibility | Label, description, live and hidden reach the element that takes focus, and an explicit label wins. | FORMA-495 | case `accessibility_attributes_and_implicit_label_override`<br>`conformance/core/accessibility.yaml` > `test_accessibility_attributes_plumbing`, `test_accessibility_dynamic_label_and_hidden_binding`<br>`packages/a2ui/e2e/accessibility.spec.ts` > "the gallery has no serious violation"; "each component says what it is, in each state"; "every input can be reached and used with the keyboard"<br>`packages/a2ui/e2e/repaint-focus.spec.ts` > "a full paint that brings the same component again leaves a person in it, whatever kind of control it is"; "what does not come again leaves the focus on what was around it, and never on another control"<br>`packages/a2ui/e2e/announce.spec.ts` > "fifty components that arrive one after the other are one sentence, when it is quiet"; "a person hears at once what is wrong with a field that they leave, however much the agent shouts"; "sixty live texts that change at once are one announcement, and quick steps are two"; "one announcement has a thousand characters at the most, and what is wrong with the field that a person leaves comes first" |
| A-11 | 515 | No theme on v1.0 | No theme is exposed or read. A surface that carried one draws as if it had none. | FORMA-486, FORMA-496 | case `v10_theme_dropped_in_permissive_mode_renders_like_none`<br>`packages/a2ui/tests/renderer/no-agent-style.test.ts` > "no string from a message reaches a style attribute or a class name" |
| A-12 | 516 | Fallback States | Pending, unknown and cyclic components draw nothing, take no space and do not crash. | FORMA-486, FORMA-497 | case `fallback_states_unknown_type_and_cyclic_diagnostics` |
| A-13 | 517 | Custom Fallbacks | A surface's own fallbacks draw in place at the root and in containers, get the documented `info`, may return null, and give way when the component arrives. | FORMA-497 | `packages/a2ui/e2e/fallbacks.spec.ts` > "an application's fallback draws at the root, in a nested container and in a list, and gives way in place"; "a fallback that returns null takes no space" |
| A-14 | 518 | Teardown & Cleanup | Removing a surface or a component releases every subscription. | FORMA-486 | cases `teardown_unmount_releases_subscriptions`, `delete_surface_unmounts_view`, `removed_components_release_subscriptions`<br>`packages/a2ui/e2e/teardown.spec.ts` > "no listener or effect is left after teardown" |
| A-15 | 545 | Gallery: Static Rendering | Each component draws. | FORMA-494, FORMA-489 | `packages/a2ui/e2e/gallery.spec.ts` > "%s draws in every state" |
| A-16 | 546 | Gallery: Layout Integrity | Row and Column arrange their children. | FORMA-494, FORMA-490 | `packages/a2ui/e2e/gallery.spec.ts` > "Row and Column place their children along their axis" |
| A-17 | 547 | Gallery: Two-Way Binding | A field updates the screen and the data model together. | FORMA-494, FORMA-491, FORMA-492 | cases `two_way_binding_control_write_updates_dependents`, `two_way_binding_inputs_checkbox_choice_slider_datetime`<br>`packages/a2ui/e2e/gallery.spec.ts` > "a field of the gallery changes the page and the data model together" |
| A-18 | 548 | Gallery: Reactive Logic | A change in one component updates those that depend on it. | FORMA-494, FORMA-491 | case `two_way_binding_control_write_updates_dependents`<br>`packages/a2ui/e2e/gallery.spec.ts` > "a change in one component of the gallery updates those that depend on it" |
| A-19 | 549 | Gallery: Action Context Scoping | An action from a list row carries that row's data. | FORMA-476, FORMA-490 | `packages/a2ui/e2e/list-action.spec.ts` > "an action from row 3 carries the data of row 3" |
| A-20 | 550 | Gallery: Version Coverage | A 1.0 sample with inline components and data draws. Older versions are Declined (`a2ui-old-versions`). | FORMA-494, FORMA-498 | case `single_message_v10_surface_render`<br>`packages/a2ui/e2e/gallery.spec.ts` > "each of upstream's example surfaces of the Basic Catalog draws without a report" |

## 3. The conformance suites

Every suite with at least one case that runs. [CONFORMANCE.md](CONFORMANCE.md) has the counts and the rules for a case, and [`conformance.json`](conformance.json) the answer for each case. A suite's Later and Declined cases are named there.
A2UI paths are under `spec/vendor/a2ui/upstream/` and AG-UI paths under `spec/vendor/ag-ui/upstream/`. A2UI's `specification/` cases are data for the same harnesses. FORMA-553 builds harnesses E and V.

| Harness | File | Name of a test | Gate |
|---|---|---|---|
| E | `packages/a2ui/tests/conformance/engine.test.ts` | The suite, then the case | G2 (FORMA-485) |
| R | `packages/a2ui/e2e/conformance.spec.ts` | The suite, then the case | Adapter (FORMA-498) |
| V | `crates/forma-a2ui/tests/conformance.rs` | "every_case_gets_the_answer_of_the_profile", which prints the suite and the case that fails | G2 (FORMA-485), and FORMA-503 for `catalog_resolution.yaml` |
| S | `packages/ag-ui/tests/conformance/streams.test.ts` | The stream | G1 (FORMA-474) |
| F | `packages/ag-ui/tests/schema-fixtures.test.ts` and `crates/forma-ag-ui/tests/schema_fixtures.rs` | "accepts every valid schema fixture"; "refuses every invalid schema fixture for the reason upstream records"; "every_valid_fixture_is_accepted_and_survives_the_types"; "every_invalid_fixture_is_refused_for_the_recorded_reason" | G1 (FORMA-474) |

| Id | Suite | What it proves | Side | Ticket | Harness |
|---|---|---|---|---|---|
| S-01 | `conformance/core/accessibility.yaml` | The accessibility settings on the drawn tree: label, description, live, hidden, inferred labels and roles | renderer | FORMA-495 | R |
| S-02 | `conformance/core/actions.yaml` | What an action becomes when a person uses a component: name, context, user message, metadata, local functions | engine | FORMA-476, FORMA-478, FORMA-480 | E |
| S-03 | `conformance/core/adapter_conformance.yaml` | A surface drawn, updated, used and removed, step by step | renderer | FORMA-486, FORMA-489, FORMA-490, FORMA-491, FORMA-492, FORMA-495, FORMA-498 | R |
| S-04 | `conformance/core/catalog.yaml` | Reading, writing, deriving and checking catalog documents | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-05 | `conformance/core/common_types.yaml` | The shared types: ids, extensions, dynamic values, function calls, child lists | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-06 | `conformance/core/composition_constraints.yaml` | Which component may sit inside which | engine<br>validator | FORMA-554<br>FORMA-555 | E<br>V |
| S-07 | `conformance/core/data_context.yaml` | Relative and absolute paths | engine | FORMA-476 | E |
| S-08 | `conformance/core/data_deletion.yaml` | A null value deletes | engine<br>validator | FORMA-476<br>FORMA-555 | E<br>V |
| S-09 | `conformance/core/data_model.yaml` | The data model: read, write, delete, notify | engine | FORMA-476 | E |
| S-10 | `conformance/core/data_model_pointers.yaml` | JSON Pointer edge cases on a surface | engine<br>validator | FORMA-476<br>FORMA-555 | E<br>V |
| S-11 | `conformance/core/error_responses.yaml` | The error report each refusal sends to the agent: code, surface, path | engine<br>validator | FORMA-480, FORMA-554<br>FORMA-555 | E<br>V |
| S-12 | `conformance/core/expressions.yaml` | The formatString template language, and its coercions | engine | FORMA-478, FORMA-556 | E |
| S-13 | `conformance/core/functions.yaml` | What each standard function returns, and which catalog a call runs in | engine | FORMA-478, FORMA-480 | E |
| S-14 | `conformance/core/index_function.yaml` | @index inside and outside a list template | engine<br>renderer | FORMA-478<br>FORMA-486 | E<br>R |
| S-15 | `conformance/core/message_processor_scaling.yaml` | Many small messages cost time in proportion to their number | engine | FORMA-554 | E |
| S-16 | `conformance/core/message_processor_v0_9.yaml` | The message processor, protocol 0.9 | engine | FORMA-476 | E |
| S-17 | `conformance/core/message_processor_v1_0.yaml` | The message processor, protocol 1.0: lifecycle, batches, catalogs, calls, metadata, reports | engine<br>validator | FORMA-476, FORMA-478, FORMA-479, FORMA-480, FORMA-554<br>FORMA-555 | E<br>V |
| S-18 | `conformance/core/multi_catalog.yaml` | Which catalog a component or a call belongs to | engine | FORMA-480 | E |
| S-19 | `conformance/core/reserved_keys.yaml` | Keys that start with @, and how to escape them | engine<br>validator | FORMA-477<br>FORMA-555 | E<br>V |
| S-20 | `conformance/core/validation_result.yaml` | Checks on a component and their results | engine | FORMA-478 | E |
| S-21 | `conformance/core/validator_v1_0.yaml` | Message validation, protocol 1.0: schema, ids, tree, depth, calls | engine<br>validator | FORMA-554<br>FORMA-555 | E<br>V |
| S-22 | `conformance/adapter/markdown_subset.yaml` | The rich text subset in Text | renderer | FORMA-489 | R |
| S-23 | `conformance/e2e/login_form_action.yaml` | A whole conversation: messages, the drawn tree, input, what is sent back | renderer | FORMA-498 | R |
| S-24 | `conformance/e2e/missing_surface_error.yaml` | A whole conversation: messages, the drawn tree, input, what is sent back | renderer | FORMA-498 | R |
| S-25 | `conformance/e2e/newsletter_signup.yaml` | A whole conversation: messages, the drawn tree, input, what is sent back | renderer | FORMA-498 | R |
| S-26 | `conformance/e2e/restaurant_list_booking.yaml` | A whole conversation: messages, the drawn tree, input, what is sent back | renderer | FORMA-498 | R |
| S-27 | `conformance/agent/agent_functions.yaml` | Functions an agent offers, and how an agent reads what a page sends | validator | FORMA-483 | V |
| S-28 | `conformance/agent/renderer_state.yaml` | The agent's mirror of a page's surfaces, turn by turn, with rollback | validator | FORMA-555 | V |
| S-29 | `conformance/agent/renderer_capabilities.yaml` | Reading the capabilities a page declares | validator | FORMA-479 | V |
| S-30 | `conformance/agent/catalog_resolution.yaml` | Agreeing on catalogs | validator | FORMA-503 | V |
| S-31 | `specification/v1_0/test/cases/agent_capabilities.json` | What an agent declares about itself | validator | FORMA-479 | V |
| S-32 | `specification/v1_0/test/cases/button_checks.json` | Button with checks | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-33 | `specification/v1_0/test/cases/catalog_schema_relaxation.json` | What a catalog document may hold | validator | FORMA-482 | V |
| S-34 | `specification/v1_0/test/cases/checkable_components.json` | Every input with checks | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-35 | `specification/v1_0/test/cases/composition_constraints.json` | Allowed parents and children in a catalog document | validator | FORMA-482 | V |
| S-36 | `specification/v1_0/test/cases/contact_form_example_test.json` | One complete form | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-37 | `specification/v1_0/test/cases/dynamic_value_validation.json` | Bindings, calls and literals in dynamic values | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-38 | `specification/v1_0/test/cases/function_catalog_validation.json` | The arguments of each standard function | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-39 | `specification/v1_0/test/cases/function_definitions.json` | Function declarations in a catalog document | validator | FORMA-482 | V |
| S-40 | `specification/v1_0/test/cases/icon_checks.json` | Icon names | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-41 | `specification/v1_0/test/cases/initial_state_validation.json` | createSurface with components and data | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-42 | `specification/v1_0/test/cases/renderer_messages.json` | Actions and errors as the agent receives them | validator | FORMA-483 | V |
| S-43 | `specification/v1_0/test/cases/tabs_checks.json` | Tabs need at least one tab | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-44 | `specification/v1_0/test/cases/text_variants.json` | Text variants | engine<br>validator | FORMA-477<br>FORMA-482 | E<br>V |
| S-45 | `spec/1.0/conformance/streams` | One event stream each, and what a client must do with it | reader | FORMA-469, FORMA-470, FORMA-471, FORMA-473 | S |
| S-46 | `spec/1.0/fixtures` | One JSON document per case against one definition of the schema, valid or invalid | reader<br>producer | FORMA-465<br>FORMA-465 | F<br>F |

Suites where no case runs:

| Profile entry | Status | Suites |
|---|---|---|
| `a2ui-a2a` | Decline | `conformance/extensions/a2a/a2a_integration.yaml` |
| `a2ui-adk` | Decline | `conformance/extensions/adk/adk_extensions.yaml` |
| `a2ui-agent-sdk` | Decline | `conformance/agent/atom/compiler.yaml`, `conformance/agent/builder/builder.yaml`, `conformance/agent/catalog_provider.yaml`, `conformance/agent/catalog_transformer.yaml`, `conformance/agent/direct_json/decompiler.yaml`, `conformance/agent/direct_json/prompt_generator.yaml`, `conformance/agent/elemental/compiler.yaml`, `conformance/agent/experimental/catalog_inspector.yaml`, `conformance/agent/legacy/inference_format.yaml`, `conformance/agent/legacy/parser.yaml`, `conformance/agent/legacy/streaming_parser.yaml`, `conformance/agent/macros/macros.yaml`, `conformance/agent/multi_catalog_formats.yaml`, `conformance/agent/request_processor.yaml`, `conformance/agent/skill.yaml`, `conformance/agent/streamed_answer.yaml` |
| `a2ui-catalog-objects` | Decline | `conformance/core/add_catalog.yaml` |
| `a2ui-direct-json-text` | Later, FORMA-514 | `conformance/agent/direct_json/compiler.yaml`, `conformance/agent/direct_json/response_parser.yaml`, `conformance/agent/direct_json/response_streaming.yaml`, `conformance/agent/direct_json/scaling.yaml` |
| `a2ui-express` | Later, FORMA-515 | `conformance/agent/express/compiler.yaml`, `conformance/agent/express/decompiler.yaml`, `conformance/agent/express/prompt_generator.yaml`, `conformance/agent/express/response_parser.yaml`, `conformance/agent/express/response_streaming.yaml`, `conformance/agent/express/scaling.yaml` |
| `a2ui-function-calls` | Later, FORMA-523 | `conformance/core/rpc_functions.yaml`, `conformance/agent/renderer_function_calls.yaml`, `specification/v1_0/test/cases/call_agent_function_message.json`, `specification/v1_0/test/cases/call_function_message.json`, `specification/v1_0/test/cases/function_response.json` |
| `a2ui-function-calls`, `a2ui-old-versions` | Decline, Later, FORMA-523 | `conformance/core/agent_function_routing.yaml` |
| `a2ui-node-tree` | Decline | `conformance/core/node_resolution.yaml` |
| `a2ui-old-versions` | Decline | `conformance/core/message_processor_v0_8.yaml`, `conformance/core/validator_v0_8.yaml`, `conformance/core/validator_v0_9.yaml`, `conformance/adapter/adapter_conformance_v0_9.yaml`, `conformance/e2e/v0_9_1/login_form_action.yaml`, `conformance/e2e/v0_9_1/missing_surface_error.yaml`, `conformance/e2e/v0_9_1/newsletter_signup.yaml`, `conformance/e2e/v0_9_1/restaurant_list_booking.yaml` |
| `a2ui-old-versions`, `a2ui-schemas-from-models` | Decline | `conformance/core/agent_to_renderer.yaml` |
| `a2ui-old-versions`, `a2ui-url-policy` | Decline, Later, FORMA-478 | `conformance/core/url_security_policy.yaml` |

Rules that only a declined suite, `conformance/core/node_resolution.yaml`, states:

| Id | Rule | Ticket | Proved by |
|---|---|---|---|
| N-01 | Any value becomes a boolean where one is expected | FORMA-478 | `packages/a2ui/tests/functions/coercion.test.ts` > "%s becomes the boolean %s" |
| N-02 | Any value becomes text where text is expected | FORMA-478 | `packages/a2ui/tests/functions/coercion.test.ts` > "%s becomes the text %s" |
| N-03 | Only an object whose single property is `event` is an action | FORMA-476 | `packages/a2ui/tests/engine/action.test.ts` > "a plain property named event is data" |
| N-04 | A property may be typed as a binding or a call directly | FORMA-478 | `packages/a2ui/tests/functions/direct-types.test.ts` > "a property typed as a binding or a call resolves" |
| N-05 | Data in `createSurface` is there before its components are drawn | FORMA-486 | `packages/a2ui/e2e/first-paint.spec.ts` > "the first drawn text already holds the data" |

## 4. The rest of the plan

Rules that come from our own design record, not from a standard. With them, every ticket of phases P1 to P5 (FORMA-465 to FORMA-513, and FORMA-553 to FORMA-556) stands in this matrix.

| Id | Source | Rule | Ticket | Proved by |
|---|---|---|---|---|
| M-01 | [README.md](README.md), AU-7 | Types, tables and error codes come from the vendored schemas, and regenerating changes nothing. | FORMA-465, FORMA-475 | `scripts/agent-ui-codegen.test.mjs` > "the committed files are what the generator writes"; "generating again changes nothing"<br>`packages/a2ui/tests/messages.test.ts` > "accepts every message the conformance suites hold as valid" |
| M-02 | [README.md](README.md), AU-7 | The weekly report regenerates, runs the suites and names new cases, new failures and changed types. | FORMA-481 | `scripts/agent-ui-sync.test.mjs` > "the report names the cases that are new, those that now fail and the types that changed" |
| M-03 | [README.md](README.md), G1 | Every official stream passes or is named in the profile, and a stream decorated with unknown material is survived. | FORMA-474 | `packages/ag-ui/tests/conformance/gate.test.ts` > "G1: 0 failed, 0 unexplained, nothing pending"; "a stream decorated with unknown events and properties gives the same result"<br>`crates/forma-ag-ui/tests/gate.rs` > "g1_0_failed_0_unexplained_nothing_pending" |
| M-04 | [README.md](README.md), G2 | Every engine and validator suite passes or is named in the profile. | FORMA-485 | `packages/a2ui/tests/conformance/gate.test.ts` > "G2: 0 failed, 0 unexplained, nothing pending"; "messages decorated with what a newer peer adds give the same result, and what is refused is refused"<br>`crates/forma-a2ui/tests/conformance.rs` > "g2_leaves_nothing_failed_unexplained_or_pending"; "messages_decorated_with_what_a_newer_peer_adds_give_the_same_result" |
| M-05 | [README.md](README.md), AU-5; [BRIDGE.md](BRIDGE.md), 3.3 | The page reports its catalogs in order of preference, and our server says it takes none in band. | FORMA-479 | `packages/a2ui/tests/engine/capabilities.test.ts` > "the report lists the catalogs in order of preference"<br>`crates/forma-a2ui/tests/capabilities.rs` > "the_agent_declares_that_it_accepts_no_inline_catalog" |
| M-06 | [BRIDGE.md](BRIDGE.md), sections 2, 3 and 7 | A2UI travels in activity events and comes back in the next request. A run that did not finish makes the next request a full paint. | FORMA-484 | `packages/a2ui/tests/bridge/contract.test.ts` > "example %s of BRIDGE.md is read and written as shown"; "an error event, a cut stream and an HTTP error each make the next request a full paint"; "upstream's adk-express-1.0-live.json replays without an error"<br>`crates/forma-a2ui/tests/agui.rs` > "the_examples_of_the_bridge_contract_are_read_and_written_as_shown"; "a_surface_that_another_tab_took_away_goes_with_the_next_run_after_one_with_words" |
| M-07 | [ARCHITECTURE.md](ARCHITECTURE.md), D21 | Applying the difference to the old surface gives the new one. | FORMA-483 | `crates/forma-a2ui/tests/diff.rs` > "applying_the_difference_gives_the_new_surface"<br>`e2e/agent-ui/difference.test.mjs` > "the engine gets from the old surface to the new one" |
| M-08 | [ARCHITECTURE.md](ARCHITECTURE.md), D20 | The browser engine and the Rust validator give one verdict on a shared corpus. | FORMA-554, FORMA-555, FORMA-564 | `packages/a2ui/tests/validation/corpus.test.ts` > "%s gets the verdict of the corpus"<br>`crates/forma-a2ui/tests/corpus.rs` > "every_message_gets_the_verdict_of_the_corpus" |
| M-09 | [README.md](README.md), AU-14 | The form of a component declaration is chosen by comparison before any component is written. | FORMA-487 | A design ticket: its table and its choice are reviewed. M-10 tests the result |
| M-10 | [README.md](README.md), AU-14 | One declaration gives the types, the table, the catalog document and the instructions. | FORMA-488 | `packages/a2ui/tests/define.test.ts` > "a component declared once is in the table, the document and the instructions"; "the document validates against upstream's catalog_definition.json"; "the table and a JSON Schema validator agree on every value of a corpus, right and wrong"; "a union may choose one of the package's own objects by JSON type, also where no union of the package does"<br>`packages/a2ui/tests/build/refusals.test.ts` > "each mistake is refused at the call that was wrong, in these words, and writes nothing"<br>`packages/a2ui/tests/build/outputs.test.ts` > "one change to the declaration changes exactly the files it should"; "the page's table marks every address, however it is declared, and nothing else"<br>`packages/a2ui/tests/build/marks.test.ts` > "the generator and the test loader mark the same settings, and the engine finds the same children"<br>`packages/a2ui/tests/basic/components.test.ts` > "each component compiles for a server"<br>`packages/a2ui/e2e/controls.spec.ts` > "the example of the documentation draws: a press on a row writes, marks the row and tells the agent"<br>`scripts/agent-ui-source-guard.test.mjs` > "no page entry loads the vocabulary or the generator, and a page that asks for the generator does not bundle" |
| M-11 | [README.md](README.md), AU-13; [ARCHITECTURE.md](ARCHITECTURE.md), section 9 | The page with all 18 components stays under the byte ceiling, measured as soon as they exist. | FORMA-493 | `scripts/agent-ui-size.test.mjs` > "the page with both packages and all 18 components is under the ceiling"<br>The results file of the measurement |
| M-12 | [README.md](README.md), AU-13 and AU-17 | The rule to continue or stop is fixed before the measurement and applied by code. The result is `bench/agent-ui/results.json`, and the method is the README beside it. | FORMA-499 | `scripts/agent-ui-g3.test.mjs` > "larger, or slower on one timing, says stop"; "a number that is missing is no continue"; "the result that is written down has the verdict of the rule, and says of a dry run that it decides nothing" |
| M-13 | [README.md](README.md), AU-14 | The build writes each catalog, and a surface route over its allowance fails. | FORMA-500 | `packages/build/tests/surface-catalogs.test.ts` > "an unchanged catalog is byte-identical and a changed one is rewritten"; "the document is served at the address its id names, through the manifest"; "a refused catalog fails the build at its line and column, before anything is bundled"; "watch mode writes a catalog again on each save, and a broken one leaves the last good files in use"; "watch mode follows a catalog that no page imports, in the output and in the manifest"; "a build without catalogs has nothing of them"; "a surface route over its allowance fails and is named"<br>`crates/forma-server/tests/catalog_documents.rs` > "a_catalog_is_served_at_the_address_its_id_names" |
| M-14 | [README.md](README.md), AU-8 | An isolated entry changes no other route's bytes. | FORMA-501 | `packages/build/tests/isolated-entry.test.ts` > "adding an isolated entry leaves every other route byte-identical" |
| M-15 | [README.md](README.md), AU-14 | A server cannot name a component or setting that is not in the catalog. | FORMA-502 | `crates/forma-a2ui/src/build.rs`, `compile_fail` examples: "a_misspelled_component_does_not_compile"; "a_misspelled_setting_does_not_compile"; "a_misspelled_choice_does_not_compile"; "a_required_setting_that_was_forgotten_does_not_compile"<br>`crates/forma-a2ui/tests/generated_builders.rs` > "regenerating_changes_nothing"; "a_surface_of_builders_is_the_one_written_by_hand" |
| M-16 | [README.md](README.md), AU-5 | A published catalog never changes, and a page and a server agree on one by its id. | FORMA-503 | `crates/forma-a2ui/tests/negotiation.rs` > "a_page_with_v1_and_v2_and_a_server_with_v1_agree_on_v1"; "an_older_page_keeps_working_after_the_server_gains_v2"<br>`packages/a2ui/tests/build/published.test.ts` > "a document with other content under a published id is refused, a changed sentence included, and no file changes"; "a version that another catalog was released under is refused, whatever its content"; "the order of components, of settings and of choices is no change" |
| M-17 | [README.md](README.md), AU-14 | The CLI builds, checks and compares catalogs, and reports a changed published catalog by its documented code. | FORMA-504 | `packages/cli/tests/catalog.test.ts` > "a published catalog that changed without a new id is reported with its code" |
| M-18 | [README.md](README.md), G4 | The reference dashboard's catalog is one declaration. | FORMA-505 | The reference dashboard's page tests, unchanged, and a comparison of the old and the generated document |
| M-19 | [ARCHITECTURE.md](ARCHITECTURE.md), section 10 | A Forma Data catalog is a design first, in a package of its own. | FORMA-506 | A design ticket: its note is reviewed |
| M-20 | [README.md](README.md), AU-12 | What the first HTML holds, and how the browser takes over, is written down before it is built. | FORMA-507 | A design ticket: [SSR.md](SSR.md) is reviewed. M-21 to M-26 test the result |
| M-21 | [README.md](README.md), AU-12; [ARCHITECTURE.md](ARCHITECTURE.md), D20; [SSR.md](SSR.md) section 3 | Bindings, and the functions that need no language data, give the same value on the server as in the browser. Every other function gives nothing there. | FORMA-508 | `crates/forma-a2ui/tests/eval.rs` > "every_expression_of_the_shared_corpus_gives_the_expected_value"; "a_binding_that_reaches_a_late_function_is_null", and `functions.yaml` and `expressions.yaml` through it<br>`packages/a2ui/tests/functions/corpus.test.ts` > "every expression of the shared corpus gives the expected value" |
| M-22 | [README.md](README.md), AU-12 | The walker draws components arranged at request time, and existing pages keep every byte. | FORMA-509 | `crates/forma-ir/tests/request_time_tree.rs` > "a_nested_surface_with_a_list_renders_with_adoption_markers"; "existing_pages_render_byte_for_byte_as_before" |
| M-23 | [README.md](README.md), AU-12; [SSR.md](SSR.md) sections 2 and 4.1 | A surface is written as HTML, with every string escaped, and the message that paints it stands beside it. | FORMA-510 | `crates/forma-a2ui/tests/ssr.rs` > "every_basic_component_renders"; "a_hostile_string_is_written_as_text"; "the_block_paints_the_surface_that_the_html_shows"; "a_late_function_leaves_its_binding_empty"; "a_view_with_a_child_position_that_the_parser_moves_is_refused_at_startup" (each row of the table in section 2, directly and with a `span` between, such as a `span` inside a `p`; and each element that ends the search is accepted) |
| M-24 | [README.md](README.md), AU-12; [SSR.md](SSR.md) section 4 | The browser adopts the server's nodes, and mounts its own drawing in their place when it cannot. | FORMA-511 | `packages/a2ui/e2e/adoption.spec.ts` > "every server node is the same object after adoption"; "text typed before the scripts load is kept, with the focus and the caret"; "a mismatch mounts the surface in the frame's place, and later messages work"; "a block of another version leaves the served surface inert"; "an inert surface is drawn in its place when the paint that was asked for arrives"; "a paint that the engine refused still names the state it was drawn from"; "a late function is computed when the page has taken over"; "a call from the %s of an island elsewhere draws a refused surface as elements" (ref, effect); "an island on the host element is refused and the served surface is still there to take over"; "of two frames with one surface id the first is kept and the second is removed"; "a host function finds each frame under the element it gives"; "the same media origins in another order are no refusal"; "the radio button that a person chose before the scripts load is the one that is checked" |
| M-25 | [README.md](README.md), AU-12 | The first response of a page already shows the surface. | FORMA-512 | `crates/forma-a2ui/tests/server.rs` > "the_first_response_holds_the_surface_and_its_block"; "a_second_surface_for_a_place_stands_after_the_first"; "a_surface_in_another_language_than_the_page_is_an_error"<br>`e2e/agent-ui/surfaces.test.mjs` > "the first press on a served surface keeps the state it was drawn from"; "a request that started no run leaves the served state to the next one"; "a served surface that the page refused is painted from the state it was served with" |
| M-26 | [README.md](README.md), G5 | The same messages give the same DOM from the server and from the browser. | FORMA-513 | `packages/a2ui/e2e/server-parity.spec.ts` > "%s gives the same DOM on both sides"; "%s is taken over without a write"; "%s is the same after the takeover as on a page that only mounted" |
