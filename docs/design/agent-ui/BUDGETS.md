# Budgets: what is held, and where

What a page with an agent costs is lost in small steps, none of which anybody would stop. So what it costs is held by tests, and a change that costs more fails until somebody decides that it may. FORMA-533.

This page has every budget once, and the main limits on what may come in. `node scripts/agent-ui-budgets.mjs` prints the tables, and `--write` puts them here. Each number is read from where it is held: a constant of the code, a ratchet, or what was measured. `scripts/agent-ui-budgets.test.mjs` fails when this page says something else.

| Kind | Held as | Who moves it |
|---|---|---|
| [Bytes of a page](#1-bytes) | A ceiling, allowances, and a ratchet for each entry | A ceiling: a decision in [ARCHITECTURE.md](ARCHITECTURE.md), section 9. A ratchet: `--write` |
| [A route of an application](#2-a-route-of-an-application) | A limit of the build, which an application can change for itself | A decision, as above |
| [Writes of one change](#3-writes-of-one-change) | An exact count | `--measure` |
| [Memory](#4-memory) | A number of bytes that the heap may grow by, and no node and no listener more | `--measure` |
| [A conversation](#5-a-conversation-of-200-turns) | Exact counts | `--measure` |
| [What may come in](#6-what-may-come-in) | A limit in the code | The limit and its test together ([SECURITY.md](SECURITY.md), section 6) |
| [Time](#7-time-is-measured-and-not-held) | Not held | |

## 1. Bytes

<!-- bytes: node scripts/agent-ui-budgets.mjs --write -->
| What a page loads, gzip | Budget | Today | Held by |
| --- | --- | --- | --- |
<<<<<<< e12/p10
| Both packages with every component | 68,500 B | 64,550 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/approvals` adds to that | 4,950 B | 4,948 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/adopt` adds to that | 2,100 B | 1,922 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/conversation` adds to that, without `showTalk` | 5,150 B | 5,132 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui-data` adds to that | 3,500 B | 3,307 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `showTalk` adds to a page with `conversation` and `tellPerson` | under 450 B | 428 B | `packages/a2ui/tests/conversation/size.test.ts` > "a page that does not name showTalk has nothing of it, and one that does stays under its line" |
=======
| Both packages with every component | 68,500 B | 64,549 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/approvals` adds to that | 4,950 B | 4,938 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/adopt` adds to that | 2,100 B | 1,941 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui/conversation` adds to that, without `showTalk` | 5,150 B | 5,115 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `@getforma/a2ui-data` adds to that | 3,500 B | 3,335 B | `node scripts/agent-ui-size.mjs`, in `npm run check` |
| What `showTalk` adds to a page with `conversation` and `tellPerson` | under 450 B | 445 B | `packages/a2ui/tests/conversation/size.test.ts` > "a page that does not name showTalk has nothing of it, and one that does stays under its line" |
>>>>>>> e12/s10d
| A page of `@getforma/ag-ui` alone that names `text()`, `steps()` and `activities()` | 9,900 B | 9,898 B | `packages/ag-ui/tests/size.test.ts` > "text(), steps() and activities() together stay under the line of the byte plan" |
| What the tools and a registry add to a page with `text()`, `activities()`, `snapshots()` and `interrupts()`, before the first call of a tool | 1,300 B | 1,226 B | `packages/ag-ui/tests/size.test.ts` > "what a page with tools and a registry carries from the start stays under its line" |
| Each of the 17 entries by itself, raw, gzip and brotli | Its line in `scripts/agent-ui-size.json` | The same line | `node scripts/agent-ui-size.mjs`, in `npm run check` |
<!-- end -->

Minified, for production, without `@getforma/core` and `alien-signals`. The bytes of today may be off by a fortieth here and in section 2, so that not every change has to touch this page. The ratchets are exact.

- **Chosen:** the ceiling and the allowances are decisions, with their reasons in [ARCHITECTURE.md](ARCHITECTURE.md), section 9. A ratchet is the size that the entry had when it was last accepted. Raw bytes are exact. A compressor differs a little between processors, so its figures get 0.2 % on top.
- **Over a ratchet:** `node scripts/agent-ui-size-where.mjs` says which part grew. Make it smaller, or accept it with `node scripts/agent-ui-size.mjs --write`, and the pull request shows by how much.
- **Over the ceiling or an allowance:** `--write` refuses. Take something out, or move what few pages need into a file that a page loads later (sections 9.3, 9.6 and 9.7 of ARCHITECTURE.md did).

## 2. A route of an application

<!-- route: node scripts/agent-ui-budgets.mjs --write -->
| A route with an assistant, gzip | Warning above | The build stops above | Today | Held by |
| --- | --- | --- | --- | --- |
<<<<<<< e12/p10
<<<<<<< e12/p10
| Code of the agent UI | 68,157 B | 68,500 B | 66,550 B | `packages/build/tests/route-size.test.ts` > "fails a build whose agent UI code is over the allowance" |
| Forma's own code | No warning | 31,000 B | 24,337 B | `packages/build/tests/route-size.test.ts` > "passes at both ceilings and fails one byte over either, naming the figure" |
| All script of the route | 90 % of what stops it | 76,800 B and the agent UI code that the route has | 93,109 B | `packages/build/tests/route-size.test.ts` > "adds the measured agent UI bytes, up to 68,500 B, to the JavaScript ceiling of every class that may ship any" |
=======
| Code of the agent UI | 68,157 B | 68,500 B | 66,571 B | `packages/build/tests/route-size.test.ts` > "fails a build whose agent UI code is over the allowance" |
| Forma's own code | No warning | 31,000 B | 24,337 B | `packages/build/tests/route-size.test.ts` > "passes at both ceilings and fails one byte over either, naming the figure" |
| All script of the route | 90 % of what stops it | 76,800 B and the agent UI code that the route has | 93,129 B | `packages/build/tests/route-size.test.ts` > "adds the measured agent UI bytes, up to 68,500 B, to the JavaScript ceiling of every class that may ship any" |
>>>>>>> e12/s10d
=======
| Code of the agent UI | 68,157 B | 68,500 B | 66,544 B | `packages/build/tests/route-size.test.ts` > "fails a build whose agent UI code is over the allowance" |
| Forma's own code | No warning | 31,000 B | 24,337 B | `packages/build/tests/route-size.test.ts` > "passes at both ceilings and fails one byte over either, naming the figure" |
| All script of the route | 90 % of what stops it | 76,800 B and the agent UI code that the route has | 93,101 B | `packages/build/tests/route-size.test.ts` > "adds the measured agent UI bytes, up to 68,500 B, to the JavaScript ceiling of every class that may ship any" |
>>>>>>> origin/main
<!-- end -->

"Today" is the route of the example in `e2e/agent-ui/served-page`: a list that a server draws, with an assistant. A route without agent UI code has other limits, which did not change for this.

- **Chosen:** the limit for the agent UI is the ceiling above. Forma's own code has more room on such a route than on others, because an island and the renderer use different parts of it (FORMA-599). The limit for all script is that of any page and the agent UI code that the route has, of which no more counts than its own limit. So it is another number for each route, and the table has its two parts.
- **Over it, in an application:** the build says `BUILD-819` with the route and the bytes. `codeSplitting: true` is the first thing to look at. An application can set a limit of its own with `sizeBudgets`.
- **Over it, here:** as for the ceiling.

## 3. Writes of one change

A `MutationObserver` counts what one message writes into the frame of a surface, until a second and a half later. One record is one text, one attribute or one list of children. The surface has a list of 100 rows, a table of 300, a field and a button, and the page has the published files.

<!-- writes: node scripts/agent-ui-budgets.mjs --write -->
| One change of | Budget and today, in records | Held by |
| --- | --- | --- |
| a text that is bound | 1 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a text that is bound" |
| the text of a row, in a list of a hundred | 1 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: the text of a row, in a list of a hundred" |
| a cell, in a table of three hundred rows | 2 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a cell, in a table of three hundred rows" |
| a new row in the middle of a list of a hundred that names its key | 1 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a new row in the middle of a list of a hundred that names its key" |
| a new row in the middle of a list of a hundred without a key | 51 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a new row in the middle of a list of a hundred without a key" |
| a button that a check turns off | 2 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a button that a check turns off" |
| a surface that is painted again with one difference | 1 | `packages/a2ui/e2e/budgets.spec.ts` > "writes no more than it has to: a surface that is painted again with one difference" |
<!-- end -->

- **Chosen:** it is what the change takes today, and none can be less without another design. The count is the same on every machine, so it is held exactly. Three are not one:
  - A cell has its number twice: as the data has it, which is what a server writes and the page compares when it takes over, and as a person reads it, `7,654`.
  - A button that is turned off gets `aria-disabled` and the sentence that says why.
  - Without a key a row is known by its place, as the standard has it. So a row in the middle is 50 texts that move down by one, and one new row at the end. A list that names its key writes the new row alone.
- **More:** the failure lists what was written, and how often. Look for a value that is written though it did not change, or a list that is made anew. Accept it only if a person gets something for it.
- **Fewer:** good. `node scripts/agent-ui-budgets.mjs --measure` lowers the budget, so that it stays.

## 4. Memory

The heap after all garbage was collected, by Chrome's own protocol, at two points of the same work. What it grows by between them is what is kept.

<!-- memory: node scripts/agent-ui-budgets.mjs --write -->
| What the heap grows by | Budget | Today, the median | Least and most | Today, for each one | Room, for each one | Held by |
| --- | --- | --- | --- | --- | --- | --- |
| From 1,000 to 10,000 changes of one surface | 5,500 B | 4,272 B | 4,232 and 4,296 B | 0.5 B | 0.1 B | `packages/a2ui/e2e/budgets.spec.ts` > "holds no more after 10,000 changes of one surface than after 1,000" |
| From 250 to 1,000 surfaces that came and went | 1,000 B | 0 B | 0 and 12 B | 0.0 B | 1.3 B | `packages/a2ui/e2e/budgets.spec.ts` > "holds no more after 1,000 surfaces that came and went than after 250" |
| From 1 to 200 turns of a conversation | 226,800 B | 181,280 B | 181,208 and 181,320 B | 911.0 B | 228.7 B | `packages/a2ui/e2e/budgets.spec.ts` > "keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes" |

Measured on 2027-01-01 with Chromium 156.0.8078.4, darwin 25.1.0 arm64.
<!-- end -->

Three more things are held at the same two points, all exactly:

- The browser has as many nodes at the second point as at the first.
- It has as many listeners.
- No tree is held that is off the page. Core keeps one empty element of each name to copy from, and a list one empty fragment. Those are the only ones.

What is drawn is a screen of the Basic Catalog with a list, a field and a button with a check, and a table of Forma Data. Each change has a value that never came before, and none is longer than the one before it, so whatever keeps the values shows. The ten changes take turns: a text, a text in a row, a cell, a row that comes, a row that goes, a check that fails, one that holds, a field, and two components that are sent again. Each surface has an id of its own.

- **Chosen:** the median of ten runs, and the distance between the least and the most, and a quarter on top of both, in full hundreds. It is never less than 1,000 B, because a quarter of nothing is no room. `--measure` works it out. The ten runs differ by less than 100 bytes, so the quarter is for another build of the browser: an installed Chrome was within 1,100 bytes of Playwright's Chromium.
- **Without compiled code.** The browser runs with `--jitless`. With its compiler the heap also has the code that it made of ours and its notes for it. They come in steps for as long as a page runs, some 500 KB over these 9,000 changes, and a small leak would be lost in them. What our code keeps does not depend on it.
- **The surfaces** are counted from the 250th. There is one step of 64 KB between the 100th and the 150th, where a table of the engine gets larger, and it would hide what a surface leaves. After that the heap does not grow: it was the same after 2,000, within 100 bytes.
- **What it finds:** whatever is kept for each one and takes more than the last number of its row, the room. For a change and for a surface that is less than one number in a list, which takes 4 bytes.
- **What a turn may leak unseen:** more than 200 bytes, because a turn keeps what was said, and the quarter on top is of all that. An object with the words, the time and the id of each turn passes. What the store itself keeps is held exactly, in section 5.
- **What it does not see:** what the browser itself keeps for styles, pictures and layout. That is not in the heap of a script.
- **Over it:** if nodes or listeners grew too, something was not let go of when its component left. The failure prints the trees that are still held. If only bytes grew, look for a `Map` or a list that is written for each change and never read again. Compare two heap snapshots of `packages/a2ui/e2e/pages/budgets.ts` in the browser's own tools. Accept more only if a page needs what is kept, and say in the pull request what it is.

## 5. A conversation of 200 turns

A page with `conversation()`. In each turn a person says a sentence, and the agent answers with one and with two changes of its screen.

<!-- conversation: node scripts/agent-ui-budgets.mjs --write -->
| What the store of the page has after 200 turns | Budget and today | Held by |
| --- | --- | --- |
| Messages in the store | 401 | `packages/a2ui/e2e/budgets.spec.ts` > "keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes" |
| The longest log of the screen, in messages | 201 | `packages/a2ui/e2e/budgets.spec.ts` > "keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes" |
| Characters of all messages, as JSON | 60,251 | `packages/a2ui/e2e/budgets.spec.ts` > "keeps of a conversation of 200 turns what was said, and of its screen no more than the last paint and 200 changes" |
<!-- end -->

The store keeps what was said, because the page shows it: two messages for each turn and one for the screen. That grows with the conversation and has no limit on the page. What a server keeps and sends back of a thread has one (section 6). The log of the screen has a limit here too: after 200 messages the page asks for a whole paint, and the log begins anew.

- **Chosen:** what it takes today, exactly. The ids have one length, so the characters do not differ from run to run. What the same 200 turns take of the heap is in section 4.
- **More messages, or a longer log:** the page keeps something twice, or no longer asks for a paint. That is a fault.
- **More characters:** something new is kept with each message. `--measure` accepts it, if a page needs it.

## 6. What may come in

These do not say what our code costs. They bound what an agent, a person or an application can make it cost, so there is no number of today. The list has the main ones on a log, a message and a drawing. All of them, each with its reason, are in [SECURITY.md](SECURITY.md), section 6: also how much text one surface draws, what all surfaces and all threads take together, and how often the results of a page's tools go back.

<!-- inputs: node scripts/agent-ui-budgets.mjs --write -->
| What may come in | Limit | Where the number is | Held by |
| --- | --- | --- | --- |
| One event, as the page reads it | 1,048,576 B | `packages/ag-ui/src/limits.ts`, `maxEventBytes` | `packages/ag-ui/tests/reader/caps.test.ts` > "cap %s: one over ends the run with %s, and exactly at the cap passes" |
| One event with a surface, as the server writes it | 1,048,576 B | `crates/forma-a2ui/src/surface.rs`, `MAX_EVENT` | `crates/forma-a2ui/tests/agui.rs` > "a_surface_that_does_not_fit_into_one_event_is_refused_and_changes_nothing" |
| One response | 16,777,216 B | `packages/ag-ui/src/limits.ts`, `maxResponseBytes` | `packages/ag-ui/tests/reader/caps.test.ts` > "cap %s: one over ends the run with %s, and exactly at the cap passes" |
| Events in one response | 10,000 | `packages/ag-ui/src/limits.ts`, `maxResponseEvents` | `packages/ag-ui/tests/reader/caps.test.ts` > "cap %s: one over ends the run with %s, and exactly at the cap passes" |
| The log of a surface on the page, in messages. After that the page asks for a whole paint | 200 | `packages/a2ui/src/bridge/index.ts`, `MAX_MESSAGES` | `packages/a2ui/tests/bridge/activities.test.ts` > "names a surface with up to 200 messages in its activity, and after that asks for a new start" |
| The same log, in JSON values | 50,000 | `packages/a2ui/src/bridge/index.ts`, `MAX_VALUES` | `packages/a2ui/tests/bridge/activities.test.ts` > "names a surface with up to 50,000 values in its activity, so that a change of as many still fits" |
| The log of a surface on the server, in messages with changes | 256 | `crates/forma-a2ui/src/agui.rs`, `MAX_CHANGES` | `crates/forma-a2ui/tests/agui.rs` > "the_log_of_a_surface_stays_under_its_bound_after_10_000_changes" |
| A thread: messages that the server keeps | 200 | `crates/forma-ag-ui/src/store.rs`, `KEPT_MESSAGES` | `crates/forma-ag-ui/tests/thread_store.rs` > "a_thread_keeps_a_bounded_history" |
| A thread: what these messages take | 4,194,304 B | `crates/forma-ag-ui/src/store.rs`, `KEPT_BYTES` | `crates/forma-ag-ui/tests/thread_store.rs` > "a_thread_keeps_a_bounded_history" |
| A request | 2,097,152 B | `crates/forma-ag-ui/src/limits.rs`, `body_bytes` | `crates/forma-ag-ui/tests/limits.rs` > "a_body_one_byte_over_the_cap_gets_413_and_no_stream" |
| The data of all surfaces that a request brings back | 1,048,576 B | `crates/forma-a2ui/src/returned_data.rs`, `MAX_RETURNED` | `crates/forma-a2ui/tests/returned_data_model.rs` > "a_returned_data_model_over_the_cap_or_for_an_unknown_surface_is_refused" |
| A dataset: the rows that are placed, unless the application names another number | 200 | `crates/forma-a2ui/src/dataset.rs`, `ROWS` | `crates/forma-a2ui/tests/dataset.rs` > "a_table_is_cut_when_it_is_placed_and_says_how_many_rows_there_are" |
| Components in one surface | 10,000 | `packages/a2ui/src/engine/limits.ts`, `MAX_COMPONENTS` | `packages/a2ui/tests/validation/caps.test.ts` > "the 10,001st component and the 33rd surface are refused" |
| Live surfaces | 32 | `packages/a2ui/src/engine/limits.ts`, `MAX_SURFACES` | `packages/a2ui/tests/validation/caps.test.ts` > "the 10,001st component and the 33rd surface are refused" |
| Nodes of one drawing, each row of a template counted | 10,000 | `packages/a2ui/src/engine/limits.ts`, `MAX_NODES` | `packages/a2ui/tests/validation/caps.test.ts` > "nested templates past 10,000 expanded nodes are refused before any node is built" |
| Places in the data that one drawing listens to | 100,000 | `packages/a2ui/src/engine/limits.ts`, `MAX_SUBSCRIPTIONS` | `packages/a2ui/e2e/bounds.spec.ts` > "places in the data: of 9,998 rows that each listen to a thousand, 99 do, and the 100,000 subscriptions are not passed" |
| The HTML of one surface that a server draws | 2,097,152 B | `crates/forma-a2ui/src/ssr/mod.rs`, `MAX_HTML` | `crates/forma-a2ui/tests/ssr/caps.rs` > "a_surface_past_the_html_cap_is_refused_and_one_at_the_cap_is_written" |
| Events that the inspector keeps, in development only | 10,000 | `packages/a2ui/src/inspector/log.ts`, `MAX_EVENTS` | `packages/a2ui/tests/inspector/recording.test.ts` > "keeps the last ten thousand of each, and still begins where the first kept one found the page" |
<!-- end -->

- **Chosen:** in SECURITY.md, for each one, with what was measured.
- **When something honest does not fit:** change the limit, its row there, and its test in one pull request, and measure the dearest message that the new one lets through. Then run `--write` for this page.

## 7. Time is measured and not held

How long a first drawing or an update takes is not held by any test. The machines of CI are shared, and how fast one is differs from run to run. A limit would either fail without a fault or be too wide to find one. Bytes and writes are the same on every machine and memory is nearly so, and a page that gets slower often does because one of them grew.

Time is measured by the [benchmark](../../../bench/agent-ui/README.md), by hand, on one quiet computer and beside the official renderers: the start of the page, the first drawing, 200 updates and a stream. `npm run bench:agent-ui` runs it, and `bench/agent-ui/results.json` has the last result. What one served page takes is in [SSR.md](SSR.md), section 8. The tests on hostile input have time limits, but wide ones: they tell seconds from minutes, not a slow version from a fast one.

## Measure again

```sh
npm run build
node scripts/agent-ui-budgets.mjs --measure
```

It takes about four minutes. It writes `packages/a2ui/e2e/budgets.json` and the tables above, and git shows what moved. `npx playwright test budgets.spec.ts --project=chromium` in `packages/a2ui` only compares.
