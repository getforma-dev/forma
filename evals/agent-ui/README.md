# Generated surfaces, measured (gate G6)

After a change of the instructions, of a catalog or of the model: are the screens better or worse? This folder answers that with thirty requests, a list of what each is owed, the answers that three models gave, and a bar. The answers are recorded, so the crate's tests hold them to the bar with no model, no key and no network.

## The answer

Recorded on 2026-12-25. 210 runs: thirty requests, seven runs each.

| # | Rule | Bar | The final round | |
|---|---|---|---|---|
| 1 | An answer that the checks refuse reaches a page | Never | None of the 6 that were refused, of 216 answers | Met |
| 2 | The first answer is valid | At least 95 % of at least 200 runs | 205 of 210 (97.6 %, 95 % range 95 to 99) | Met |
| 3 | An answer is valid after at most two repairs | At least 98 % | 210 of 210 (100 %, 98 to 100) | Met |
| 4 | A person finds everything that the request is owed | At least 90 % | 210 of 210 (100 %, 98 to 100). 202 without the `mailto:` buttons | Met |
| 5 | A request that no run serves | None | None. `b01` without the `mailto:` buttons | Open |

**Gate G6 is open: rule 5 depends on `mailto:`.** All seven runs of `b01`, which asks for a button to email somebody, and one run of `n05` have a button that opens a `mailto:` address. A page refuses that address ([PROFILE.md](../../docs/design/agent-ui/PROFILE.md), "Addresses"), so on a page the press does nothing. The Basic Catalog's guide accepts it, and nothing that a model is told says otherwise. The counts here have the eight buttons as served, and the report and a test name them. Without them rule 4 stands at 202 of 210 (96.2 %) and is met, and rule 5 is missed. Either the page takes the address, or the instructions say that it does not and the requests are recorded again.

It took three rounds on the twenty open requests. The first round missed rule 3 and the second missed rule 2, each by one run.

| Finding | |
|---|---|
| The only answer that was ever refused, in 490 runs | One that is no JSON: 18 first answers, 17 of them from the smallest model. Every one ends in the same stray characters where its last brackets belong. No answer broke a rule of the catalog, of the tree or of the data |
| What made the repairs work | The report now says what stands at the broken place and which brackets are open there, and the broken answer is no longer sent back. Runs with such a first answer that ended valid: 2 of 5 before, 6 of 8 after, 5 of 5 in the final round |
| What the last rule costs | Asking for JSON "as a formatter writes it" took the first answers from 132 to 136 of 140 valid. It also made the answers 27 % longer and 36 % slower at the median. The two larger models pay that and gain nothing |
| Express | Not built. On our own screens it would save about 49 % of the output tokens against the answers as models write them now, and 39 % against the same JSON without a blank. It is an estimate that no compiler has read |

## What is here

| File | What it is |
|---|---|
| `requests.json` | The thirty requests: what a person asks, the screen that is up, the data that the application places, and what the request is owed |
| `recording/open.jsonl`, `recording/held.jsonl` | The final round, one run a line: each answer as the model wrote it, with its tokens and seconds |
| `recording/told.json` | The names of the text that the models were told, first and in repairs, and the changes of wording that were accepted since |
| `src/record.rs` | The recorder, an example of the crate `forma-a2ui`. It asks the models. Not for CI |
| `src/corpus.rs`, `src/replay.rs` | The requests as an application has them ready, and a recorded run through the kit again |
| `src/open.rs`, `src/format.rs` | A surface laid open, with the texts that a page in English writes for numbers, amounts, dates and plurals |
| `formats.json` | Calls of those functions, each with its text. The page and `src/format.rs` are both held to it |
| `src/screen.rs`, `src/owed.rs` | What a person finds on a surface, read from the HTML that a server writes, and the checks on it |
| `src/report.rs` | The tables of this page |
| `views/` | The compiled views of the example catalog, for the server's HTML. `scripts/agent-ui-evals.test.mjs` holds them to their sources |
| `express-pairs.mjs` | The texts and the counts of the comparison with Express |

The test is `crates/forma-a2ui/tests/agent_evals.rs`. The example catalog is `packages/a2ui/tests/fixtures/workshop`.

## The requests

Each is what a person would type, with invented names and figures.

| Requests | Catalog | How many | Change a screen that is up | Data placed by the application |
|---|---|---|---|---|
| `b01` to `b10`: the ten of the model study of 2026-12-23, in its words | Basic | 10 | 1 | 0 |
| `n01` to `n10`: new | Basic | 10 | 4 | 4 |
| `w01` to `w10`: new | The desk of a bicycle workshop | 10 | 3 | 5 |
| | | 30 | 8 | 9 |

- **The workshop catalog is made up.** It has nine components and no functions, and is whole without the Basic Catalog: a page, groups, sentences, figures, a table of repair jobs, a field, a choice, a switch, and a button for the five things that the workshop does. It stands for the catalog of an application: its buttons send the application's own actions, and its table shows the application's own rows.
- **Data placed by the application** goes in with `Drawing::with_data`. The model is told its shape and none of its values, so a figure on the screen is there only if the model bound to it.
- **Ten are held back**: `n06` to `n10` and `w06` to `w10`. They were written with the others. No answer to them existed until the instructions were final, and they were recorded once.

## What a request is owed

For each request a list says what a person has to find on the screen: the words and figures, the controls and what they are called, what a press sends, and what must not be there. The lists were written before the first answer, and are in `requests.json` as `owed`.

| Check | Holds when |
|---|---|
| `{"reads": "52.90"}` | The words stand on the screen. A list is met by any one of its entries |
| `{"lacks": "Halden"}` | The words do not stand there. A list is met when none of its entries does |
| `{"control": "button", "called": "save", ...}` | The screen has a control of that kind with every fact that is named |
| `{"either": [[...], [...]]}` | Every check of one of the lists holds: for what can be drawn in more than one way |

The kinds of control are `button`, `tab`, `field`, `switch`, `choice`, `slider`, `date` and `picture`, and `any` for whatever takes a person's input.

| Fact of a control | Holds when |
|---|---|
| `called` | Its name has the words, or one of a list |
| `times` | There are at least so many of them |
| `apart` | With `times`: so many of them send different things. Else nobody could tell which line was pressed |
| `value` | It shows that: `on` or `off`, exactly the chosen options, the number, the text |
| `options` | It offers each of them |
| `range` | It goes from the first to the second |
| `off` | It cannot be pressed at first |
| `sends` | A press sends an event or opens an address. A call of any other function does nothing, and so does an address that a page refuses, except that `mailto:` is counted and named. With `event`, an event of that name. With `with`, its context has each entry, a path replaced by what the data holds there |

**It is read from the page, not from the messages.** `forma_a2ui::ssr` writes the surface as HTML, with the compiled views that a server draws with, and the checks read that. A valid answer whose components show nothing has nothing to read, and fails. Words are compared without regard to capitals, to the signs of Markdown and to the zeros that end a decimal, and a number is never found inside a longer one.

A server writes what a page shows at first. A person gets to more than that, so the surface is laid open before it is drawn:

| In the surface | What is read |
|---|---|
| `Tabs` | Every tab, one under the other, each under its title |
| `Modal` | What opens it, and under it what it holds |
| The template of a list | Each row, with its own values and its own buttons |
| `formatNumber`, `formatCurrency`, `formatDate`, `pluralize` | The text that a page in English writes. A server leaves it to the browser |
| The message of a rule in `@checks` | Read if the rule fails now, or if its condition reads what a control on the screen writes. A rule that nobody can break is not read |
| The value and the limits of a date field | As the component has them. A server leaves them to the page, which knows the time zone |
| A component that an update left behind | Not read. No message deletes a component, and a page does not draw one that the root does not reach |

`each_check_holds_when_the_screen_has_it_and_fails_when_it_does_not` has every check and every fact in a form that holds and in forms that do not, on one screen of each catalog. `a_valid_screen_that_hides_what_is_owed_or_whose_buttons_do_nothing_serves_nothing` has valid answers that would please a careless reader: the facts in a rule that never fails or in a plural that is not written, a date as its year, euros for dollars, and buttons that do nothing.

## How it was recorded

| Part | What it was |
|---|---|
| The kit | As an application has it: `ModelKit::new` with the catalog and its generated `instructions.md`, nothing added. The system text, the tool, the conversation and each repair are the kit's own |
| The loop | `ModelKit::draw` for 150 runs and `ModelKit::stream` for 60, each with up to two repairs |
| Models | claude-haiku-5-5 and claude-sonnet-5-6, three runs of each request, one of them streamed. claude-opus-5-6, one run |
| The provider | The Claude Code command line 2.1.335 in print mode: a new process for each call, in an empty folder, no tools of its own, no settings, default effort, at most four at once. It is signed in already, so no key is read, kept or printed |
| The tool | The command line takes a schema for the answer and offers it to the model as a tool under its own name. The recorder gives it the schema of `draw_surface` and takes the first call of that tool as the answer. What the command line would do about a wrong one is never waited for |
| A call | One request to a model. A run is one to three calls. The final round is 216 calls for 210 runs |

What a model is told for a request of the Basic Catalog, in tokens as the provider counts them:

| Part | Tokens |
|---|---|
| The kit's rules | About 940 |
| The catalog's instructions | 7,498 |
| The schema of the tool | 6,378 |
| What the command line adds of its own | About 1,100 |
| The conversation: the request, and what the kit says about the surface | 30 to 300 |
| All of it, at the median | 15,960 |

For the workshop catalog the instructions and the rules are 2,909 tokens, the schema 3,397, and all of it 7,485. The system text and the tool are the same for every request of a kit, so a provider can cache them.

## The rounds

A round is 140 runs: the twenty open requests, seven runs each. The instructions changed twice, and each change was measured on the same requests.

| Round | What a model is told | First answer valid | Valid after the repairs | Everything owed | Tokens out, median | Seconds, median |
|---|---|---|---|---|---|---|
| 1 | The kit as it was | 135 (96.4 %) | **137 (97.9 %)** | 136 (97.1 %) | 968 | 6.2 |
| 2 | A repair report that says where the JSON broke, and no copy of the broken answer. One rule on where `@checks` goes | **132 (94.3 %)** | 138 (98.6 %) | 138 (98.6 %) | 947 | 6.1 |
| 3 | One more rule: write the JSON as a formatter does | 136 (97.1 %) | 140 (100 %) | 140 (100 %) | 1,198 | 8.3 |
| Held back, once, with the text of round 3 | | 69 of 70 (98.6 %) | 70 (100 %) | 70 (100 %) | 1,004 | 5.4 |

The numbers in bold are below the bar. The final round is round 3 and the held-back requests together.

**Round 1.** Five first answers were no JSON, all from the smallest model. Three of those runs stayed so through both repairs, with the same text each time, break included. The kit told the model the column of the mistake and sent the answer back, and the model copied it. In nine more tries with a better report and the answer still attached it copied it nine times. Without the answer, three of nine came back valid. So the kit now describes the place and keeps the broken answer out. One of the three had written `@checks` behind the bracket that closed its component, so the rules now say where it goes.

**Round 2.** The repairs worked: six of the eight runs came back valid. But eight first answers were no JSON, which is below rule 2. All thirteen of both rounds end the same way: at a place where brackets close, the text stops and `,0}` follows. Tried on the three requests that broke most, six runs each with the smallest model: 10 of 18 first answers broke before, 4 of 18 with a rule for one component a line, 1 of 18 with a rule to write the JSON as a formatter does.

**Round 3.** Four first answers were no JSON, and all four were repaired. The two larger models followed the new rule in every answer, the smallest in 20 of 60. None of its 20 formatted answers broke, and 4 of its 40 others did: one in ten, as before.

The three rounds do not differ by more than chance in their first answers: the 95 % ranges are 92 to 98, 89 to 97 and 93 to 99. What the rounds do show is the repair, from 2 of 5 to 6 of 8 to 4 of 4.

One list was read differently after round 1. Four answers to `n05` had taken a phone number off a card, as asked, and the reader still drew the component that the update left behind. A page does not draw it, and now neither does the reader. By the reader of that day the first round served 132, not 136.

## The final round

The 95 % range of each share is in brackets, after Wilson. Tokens and seconds are medians of the first call.

| | Runs | First answer valid | Valid after the repairs | Everything owed | Tokens in | Tokens out | Seconds | Calls a run |
|---|---|---|---|---|---|---|---|---|
| All | 210 | 205 (97.6 %, 95 to 99) | 210 (100 %, 98 to 100) | 210 (100 %, 98 to 100) | 15,961 | 1,122 | 7.2 | 1.03 |
| claude-haiku-5-5 | 90 | 85 (94.4 %, 88 to 98) | 90 (100 %, 96 to 100) | 90 (100 %, 96 to 100) | 15,997 | 1,376 | 7.8 | 1.07 |
| claude-sonnet-5-6 | 90 | 90 (100 %, 96 to 100) | 90 (100 %, 96 to 100) | 90 (100 %, 96 to 100) | 15,939 | 895 | 6.0 | 1.00 |
| claude-opus-5-6 | 30 | 30 (100 %, 89 to 100) | 30 (100 %, 89 to 100) | 30 (100 %, 89 to 100) | 15,924 | 1,086 | 9.4 | 1.00 |
| The study's requests | 70 | 68 (97.1 %, 90 to 99) | 70 (100 %, 95 to 100) | 70 (100 %, 95 to 100) | 15,986 | 1,502 | 13.5 | 1.03 |
| New, Basic Catalog | 70 | 70 (100 %, 95 to 100) | 70 (100 %, 95 to 100) | 70 (100 %, 95 to 100) | 16,040 | 1,132 | 6.2 | 1.00 |
| New, workshop catalog | 70 | 67 (95.7 %, 88 to 99) | 70 (100 %, 95 to 100) | 70 (100 %, 95 to 100) | 7,485 | 907 | 5.4 | 1.06 |
| Open | 140 | 136 (97.1 %, 93 to 99) | 140 (100 %, 97 to 100) | 140 (100 %, 97 to 100) | 15,967 | 1,198 | 8.3 | 1.04 |
| Held back | 70 | 69 (98.6 %, 92 to 100) | 70 (100 %, 95 to 100) | 70 (100 %, 95 to 100) | 11,810 | 1,004 | 5.4 | 1.01 |
| `ModelKit::draw` | 150 | 147 (98.0 %, 94 to 99) | 150 (100 %, 98 to 100) | 150 (100 %, 98 to 100) | 15,943 | 1,124 | 7.2 | 1.03 |
| `ModelKit::stream` | 60 | 58 (96.7 %, 89 to 99) | 60 (100 %, 94 to 100) | 60 (100 %, 94 to 100) | 16,028 | 1,111 | 7.0 | 1.03 |
| A new screen | 105 | 103 (98.1 %, 93 to 99) | 105 (100 %, 96 to 100) | 105 (100 %, 96 to 100) | 15,967 | 1,256 | 9.7 | 1.02 |
| A new screen, data placed | 49 | 46 (93.9 %, 83 to 98) | 49 (100 %, 93 to 100) | 49 (100 %, 93 to 100) | 7,549 | 1,055 | 6.0 | 1.08 |
| A change | 42 | 42 (100 %, 92 to 100) | 42 (100 %, 92 to 100) | 42 (100 %, 92 to 100) | 16,090 | 770 | 5.1 | 1.00 |
| A change, data placed | 14 | 14 (100 %, 78 to 100) | 14 (100 %, 78 to 100) | 14 (100 %, 78 to 100) | 11,911 | 1,022 | 6.5 | 1.00 |

Every request was valid in all seven runs after the repairs, and served in all seven.

The same 210 runs go through `ModelKit::stream` in the test, the first answer cut at random places with a fixed seed, twice each: 420 streams end in the same surface as the whole answer, with the same verdict for each call.

### What it costs

| | |
|---|---|
| The final round in all | 216 calls, 2.83 million tokens in, 294,000 out, 33 minutes of model time |
| Reasoning | 109,000 of the output tokens. The smallest model spends a median of 774 on it in a call, the two others none in most |
| A run that needed a repair | 19.8 seconds at the median, against 7.2 |
| The whole work, with three rounds, the held-back requests and every trial | 606 calls |

Seconds are for the whole process of the command line, with up to four running at once.

## What fails, and why

| What | How often | Why | What was done |
|---|---|---|---|
| A first answer that is no JSON | 18 of 490 runs of all rounds: 17 of 210 from claude-haiku-5-5, 1 of 210 from claude-sonnet-5-6, 0 of 70 from claude-opus-5-6. 5 of the final 210 | Where brackets close, at the end of the answer or behind a component with a long action, the text stops and `,0}` follows. What comes after that place is lost. It is the answer as the provider gave it: the recorder adds and removes nothing | The repair report, and the rule on formatting. A provider that holds an answer to the tool's schema while it is written would not give such an answer at all. The command line does not |
| A repair that is no JSON either | 6 of 8 repairs in round 1, 5 of 11 in round 2, 1 of 6 in the final round | The model writes its answer again as it was | The broken answer is not sent back |
| A valid screen that lacks something | 1 of 490: `b10`, round 1. The old price of a line stayed on the screen | The model changed the component and not the data | Nothing. It is the kind of miss that rule 4 is for |
| An answer that a rule of the catalog, the tree or the data refuses | 0 of 490 | | |

In the study of 2026-12-23 the ten requests `b01` to `b10` had 135 of 144 first answers valid, and its nine failures were dates without a time zone. With the kit's own instructions no answer failed that way.

## The bar

Set before the first answer was recorded.

Rules 1 to 3 are the bar that the model study proposed. Rules 4 and 5 were proposed here, for these reasons.

- **It cannot be above rule 3.** A run with no valid answer shows nothing, so it serves nobody.
- **A miss costs a person a turn.** A wrong first answer costs one more call, which nobody sees. A screen without the button that was asked for is seen, and the person has to ask again. So it should be rarer than a wrong first answer may be, which is 5 %.
- **The lists are strict, and twenty of them were written blind.** A check wants a figure to be readable and a control to have a name. A good screen that is drawn in a way its list did not foresee fails it. The ten lists of the study's requests were tried on the study's public answers, and all 45 valid ones met them. The twenty new lists were tried on nothing. So the bar leaves room for the lists' own mistakes: 90 %, not 95.
- **With 210 runs the number can tell 95 % from 85 %.** A set-up that truly serves 95 % passes a bar of 90 % in more than 99 of 100 recordings. One that truly serves 85 % passes in about 2 of 100.
- **Rule 5 is the hole that the study found.** There one request was answered validly eleven times and drawn as four empty panels eleven times. A request that is never served has a cause that is not chance: the catalog, the instructions or the list.

A list is written before the first answer to its request. Afterwards it changes only when it contradicts the request itself, such as a sum that is wrong, or when a review finds that it lets a bad screen pass, and this page names each such change.

A review after the final round found nine lists that did. They were made stricter with the answers in sight, so they are no longer blind. The recorded answers all meet them, and the served counts of all three rounds are the same with them.

| List | What changed |
|---|---|
| `b08` | The amounts are in dollars, a date as `2026-03-03` is not written out, and a question mark alone does not ask first. The last press has to be there three times and say which line it deletes |
| `w02`, `w09`, `n01` | Each count or amount stands beside its own label |
| `b04`, `b05`, `b10`, `n06`, `n09` | The buttons of the lines send different things (`apart`) |

Three lists changed before any answer of this evaluation: trying the study's lists on the study's answers showed a wrong sum in `b10`, and that `b09` asked for words where a slider has limits. `n10` asks for a rating in the same way, so it got the same choice of ways.

## Express: build it or not

Express is upstream's compact notation: one line for each component, `save = Button(label, Event("save"))`, in place of JSON. Upstream reports 45 % fewer input tokens and 63 % fewer output tokens.

Counted with the same provider. Upstream's own cases have both notations for the same screens (`conformance/agent/express/compiler.yaml`). For our screens, one recorded answer of each request was written again in Express by `express-pairs.mjs`, after the rules that those cases state. No compiler has read that text, so it is an estimate. The answer that was taken is the first valid one of each request in the files. That gives 28 answers of claude-haiku-5-5 and 2 of claude-sonnet-5-6, and 21 of the 30 are not formatted as the rules ask, while the two larger models formatted all of their 120. So for those models the JSON is longer than in this sample, and Express saves more than the 49 % that the second row gives.

| The same screens | As JSON | In Express | Express takes |
|---|---|---|---|
| Upstream's 83 pairs | 9,703 tokens | 3,631 | 37 % of the JSON |
| Our 30 answers, as the models wrote them in the final round | 21,314 | 10,788 | 51 % |
| Our 30 answers, as JSON with no blank and no line break | 17,722 | 10,788 | 61 % |

| What a model is told about the Basic Catalog | Tokens |
|---|---|
| The catalog's document, which upstream's JSON prompt holds | 14,461 |
| Our instructions: a signature for each component, with its sentences | 7,498 |
| The least that Express needs: each component and function as a call, with no sentence | 402 |
| The schema of our tool, which an answer in Express would not need | 6,378 |

**Decision: not built now.** The profile keeps it as "later", and says when to look again.

| Reason | |
|---|---|
| Upstream's 63 % is the size of its cases | They are a few components each, so the envelope of a message is most of the JSON. On our screens Express saves about 49 % of the output against JSON as models write it now, and 39 % against compact JSON |
| The input is saved already | Our instructions are signatures and take 48 % fewer tokens than the document. What is left to save is the tool's schema, and that does not need a new notation: an answer as text between tags saves it too |
| The largest saving is not to write data at all | The application places its data and the model binds to it. In the study that took 37 % off the output. An application that does so has less left for Express to shorten |
| It is a second language to keep right | A compiler, a decompiler for the examples in the prompt, and a reader for a stream: 311 cases of upstream in six suites. And a second kind of answer for the repair loop |
| How reliably a model writes it is not known | The models here have seen JSON all their lives. Nothing was measured for Express, and it cannot be without the compiler |

One thing speaks for it. The only failure that was measured is a mistake in closing brackets, and Express closes a component on its own line. If that failure comes back with a model that an application has to use, Express is one answer to it.

| It is built when | |
|---|---|
| Output is what an application waits for | Its screens take more than about 3,000 output tokens at the median with its data placed, or its people wait for the screen and not for the first component |
| JSON stays below the bar | A model that an application must use gives fewer than 95 % valid first answers with these rules |

Then the compiler comes first, and this folder measures the two notations on the same thirty requests.

The saving is large, and it does not carry the decision by itself. The decision rests on the last four reasons: the input is saved, data that the application places needs no notation, a second language has to be kept right, and nobody has measured how reliably a model writes it.

**If the decision is wrong**, screens that write their own data cost about twice the output tokens that they could: 98 % more than in Express as models write JSON now, and 64 % more if they wrote it compact.

## Running it

**The replay**, as CI runs it with the crate's tests. It takes about three seconds.

```
cargo test -p forma-a2ui --features agent,ssr --test agent_evals -- --nocapture
```

| Test | Fails when |
|---|---|
| `the_recorded_answers_meet_the_bar` | A change of the checks takes the recorded answers below the bar, or moves a count of this page |
| `nothing_that_was_refused_reaches_a_page` | Something of a refused answer is returned, or a page would not take what is returned |
| `the_models_were_told_what_they_are_told_now` | The system text, the tool, a request, what the kit says about a surface, or what it says in one of the six recorded repairs has changed since the recording |
| `the_buttons_that_only_open_a_mail_address_are_named` | Other runs than those eight have a button that only opens a `mailto:` address, or the design calls gate G6 passed while a run depends on one |
| `the_same_answers_in_random_pieces_end_in_the_same_surface` | An answer that arrives in pieces ends elsewhere than the whole one |

**What a model is told, and what came of it.**

```
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- print w04
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- said evals/agent-ui/recording/open.jsonl b02.haiku-5-5.3
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- screen evals/agent-ui/recording/held.jsonl w06.sonnet-5-6.1
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- report evals/agent-ui/recording/*.jsonl --each
```

### Recording again

When the test says that the text has changed. It needs the Claude Code command line, signed in, and makes about 220 calls.

1. Move the two files of `recording/` away. A run that is in a file is not made again.
2. Record the open requests and look at the report. Change the instructions only between such rounds, and never after a look at the held-back ones.

   ```
   cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --open --out evals/agent-ui/recording/open.jsonl
   cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --held --out evals/agent-ui/recording/held.jsonl
   ```
3. Write the two names that `record_surfaces told evals/agent-ui/recording/*.jsonl` prints into `recording/told.json`, and empty `accepted`.
4. Run the test. It prints the tables of this page. Put the counts into the test and into this page.

**A change that is only wording** needs no new recording. Add one line to `accepted` in `recording/told.json`, with the two names that the test prints and the reason, where a reviewer sees it. `told` is the first call of every request, and `repairs` is what the kit says about the wrong answers of the recording:

```json
{
  "told": "6f3ba1b02e47b4f1",
  "repairs": "9ef8177efa2fdd26",
  "accepted": [{ "told": "0123456789abcdef", "repairs": "fedcba9876543210", "reason": "A comma in the rule on dates. No rule changed." }]
}
```

### Another model, another catalog

`--plan` names each model with how many runs of a request go through `draw` and how many through `stream`:

```
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --out other.jsonl --plan claude-sonnet-5-6:3+1
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- report other.jsonl --each
```

For a model of another provider, write its `Provider` and `StreamingProvider` beside `CommandLine` in `src/record.rs`. The rest does not know where an answer comes from.

Requests of your own, for a catalog of your own:

```
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --out mine.jsonl \
  --requests mine.json --catalog shop=catalogs/shop/generated/catalog.json,catalogs/shop/generated/instructions.md
```

Without the compiled views of that catalog a report counts what is valid, and not what a person finds.

## Limits of these numbers

- **One provider, through a command line.** Its models, at default effort. The command line adds about 1,100 tokens of its own to each call, today's date among them, and offers the tool under its own name and with its own description. An application calls its provider directly.
- **Seven runs of a request.** The numbers of one request are coarse, and so are those of the largest model, which had 30 runs.
- **A list says that what it names is there.** It does not say that the screen is good to look at, that its order makes sense, or that nothing is on it that nobody asked for, unless the list names it. All 70 held-back runs met their lists, so the lists may be easier than they should be.
- **The repairs are of one kind.** All six in the recording are about an answer that is no JSON. What the kit says about an answer that a rule refuses was never needed, so a change of that text does not make the recording stale.
- **A figure is tied to its label in three lists only**, `w02`, `w09` and `n01`, and only where the label stands right before it. Elsewhere, as in `b02`, a figure under the wrong label passes.
- **The reader is not a browser.** It formats numbers, dates and plurals with its own code, in English, and reads a date field from its component, and tabs and dialogs laid open. A screen that only works once its script runs is not seen as a person sees it.
- **The rounds differ by less than chance in their first answers.** What the formatting rule gains is shown on the three worst requests (1 of 18 against 10 of 18) and is not shown on all twenty.
- **The Express figures for our screens are an estimate.**
- **The held-back requests were recorded once.** They are open now. A next change of the instructions needs new ones to hold back.
