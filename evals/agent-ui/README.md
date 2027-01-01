# Generated surfaces, measured (gate G6)

After a change of the instructions, of a catalog or of the model: are the screens better or worse? This folder answers that with forty requests, a list of what each is owed, the answers that three models gave, and a bar. The answers are recorded, so the crate's tests hold them to the bar with no model, no key and no network.

## The answer

Recorded on 2026-12-25, with the kit of FORMA-602. 200 runs: forty requests, five runs each.

| # | Rule | Bar | The final round | |
|---|---|---|---|---|
| 1 | An answer that the checks refuse reaches a page | Never | None of the 3 that were refused, of 203 answers | Met |
| 2 | The first answer is valid | At least 95 % of at least 200 runs | 197 of 200 (98.5 %, 95 % range 96 to 99) | Met |
| 3 | An answer is valid after at most two repairs | At least 98 % | 200 of 200 (100 %, 98 to 100) | Met |
| 4 | A person finds everything that the request is owed | At least 90 % | 199 of 200 (99.5 %, 97 to 100) | Met |
| 5 | A request that no run serves | None | None | Met |
| 6 | The mean time until a valid screen, repairs included, for each model by itself | Not longer than before the change by more than a tenth | 7.6 seconds where it was 8.1, 5.6 where it was 6.9, and 7.4 where it was 9.9 | Met |

**Gate G6 is passed, on 2026-12-25, with the text that ships.** Rule 2 counts every run that was ever made with that text: they are these 200. The runs of the search were made with other texts, and are counted under "What was tried".

| Finding | |
|---|---|
| What a model writes now | The components and the data of one surface, and nothing around them. The kit writes the messages of the standard. Before, a model wrote `{"messages": [{"version": "1.0", "createSurface": {...}}]}` |
| No answer of the final round was broken JSON | In FORMA-515 that was the only thing that ever went wrong: 18 first answers of 490. Here the three first answers that were refused broke a rule of the catalog or of the tree, and each was set right by one repair |
| Answers that are no JSON were of two kinds | The first ends where the messages around the screen close, and those brackets are missing. The second has one bracket too many behind a deep setting, most often an action whose context binds several values. Both are the smallest model's |
| What the flat tool does about them | The first kind is gone: none of 60 first answers to the two requests that broke that way, where the kit as it was had 11 of 20. It does nothing about the second: without a rule on formatting, 3 of 30 first answers to the worst request were valid |
| What a rule for the deep settings does | Asked to write only a setting that holds objects inside objects over several lines, the smallest model gave 39 valid first answers of 40 on the four requests with such settings. The rule of before asked for the whole answer that way, and the two larger models paid for it in every answer |
| The schema of the tool | It names the components and no setting, and is as valid: 103 valid first answers of 105 with it and with the whole one, on the same requests. A model reads 9,816 tokens at the median where it read 15,472 |
| The rule on where `@checks` stands | Gone. With it 42 of 60 first answers were valid, without it 45 of 60 |
| Nobody waits longer | 6.9 seconds at the mean where it was 8.3, for the same 30 requests and three models. On the ten of them that both kits recorded side by side it is 6.1 where it was 7.1. The largest model gains most: its answers are no longer formatted from end to end. For the smallest no gain is shown |

## What is here

| File | What it is |
|---|---|
| `requests.json` | The forty requests: what a person asks, the screen that is up, the data that the application places, and what the request is owed |
| `recording/open.jsonl`, `recording/held.jsonl` | The final round, one run a line: each answer as the model wrote it, with its tokens and seconds |
| `recording/whole-schema.jsonl` | The open requests once more, with every setting of every component in the schema of the tool |
| `recording/before.jsonl` | Runs of the kit as it was before the tool was flat, made on the day of the final round: the verdict, the tokens and the seconds of each call. The answers are not kept, because the kit that read them is gone |
| `recording/told.json` | The names of the text that the models were told, first and in repairs, and the changes of wording that were accepted since |
| `src/record.rs` | The recorder, an example of the crate `forma-a2ui`. It asks the models. Not for CI |
| `src/corpus.rs`, `src/replay.rs` | The requests as an application has them ready, and a recorded run through the kit again |
| `src/open.rs`, `src/format.rs` | A surface laid open, with the texts that a page in English writes for numbers, amounts, dates and plurals |
| `formats.json` | Calls of those functions, each with its text. The page and `src/format.rs` are both held to it |
| `addresses.json` | Addresses that a press opens, each e-mail with what is opened for it, and others that open nothing. The page and `src/screen.rs` are both held to it |
| `src/screen.rs`, `src/owed.rs` | What a person finds on a surface, read from the HTML that a server writes, and the checks on it |
| `src/report.rs` | The tables of this page |
| `views/` | The compiled views of the example catalog, for the server's HTML. `scripts/agent-ui-evals.test.mjs` holds them to their sources |
| `express-pairs.mjs` | The texts and the counts of the comparison with Express |
| `requests-data.json`, `recording/data-*.jsonl`, `recording/data-told.json` | Ten more requests, for two catalogs in one screen, with their answers: [below](#two-catalogs-in-one-screen) |

The test is `crates/forma-a2ui/tests/agent_evals.rs`. The example catalog is `packages/a2ui/tests/fixtures/workshop`.

## The requests

Each is what a person would type, with invented names and figures.

| Requests | Catalog | How many | Change a screen that is up | Data placed by the application |
|---|---|---|---|---|
| `b01` to `b10`: the ten of the model study of 2026-12-23, in its words | Basic | 10 | 1 | 0 |
| `n01` to `n15`: new | Basic | 15 | 6 | 6 |
| `w01` to `w15`: new | The desk of a bicycle workshop | 15 | 5 | 8 |
| | | 40 | 12 | 14 |

- **The workshop catalog is made up.** It has nine components and no functions, and is whole without the Basic Catalog: a page, groups, sentences, figures, a table of repair jobs, a field, a choice, a switch, and a button for the five things that the workshop does. It stands for the catalog of an application: its buttons send the application's own actions, and its table shows the application's own rows.
- **Data placed by the application** goes in with `Drawing::with_data`. The model is told its shape and none of its values, so a figure on the screen is there only if the model bound to it.
- **Ten are held back**: `n11` to `n15` and `w11` to `w15`. They were written before the kit of FORMA-602 was measured, and committed with what each is owed. No answer to them existed until the text was final, and they were recorded once.
- **The ten that were held back for the first evaluation** (`n06` to `n10`, `w06` to `w10`) are open now. Their answers were seen when FORMA-515 ended.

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
| `sends` | A press sends an event or opens an address. A call of any other function does nothing, and so does an address that a page refuses. With `event`, an event of that name. With `with`, its context has each entry, a path replaced by what the data holds there |

**It is read from the page, not from the messages.** `forma_a2ui::ssr` writes the surface as HTML, with the compiled views that a server draws with, and the checks read that. A valid answer whose components show nothing has nothing to read, and fails. A text that a model wrote as Markdown stands there as its elements (FORMA-622), so a heading is read without its signs, and an item of an ordered list with its number, which a browser draws and no text holds. Words are compared without regard to capitals, to the signs of Markdown and to the zeros that end a decimal, and a number is never found inside a longer one.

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
| The loop | `ModelKit::draw` for 120 runs and `ModelKit::stream` for 80, each with up to two repairs |
| Models | claude-haiku-5-5 and claude-sonnet-5-6, two runs of each request, one of them streamed. claude-opus-5-6, one run |
| The provider | The Claude Code command line 2.1.335 in print mode: a new process for each call, in an empty folder, no tools of its own, no settings, default effort, at most four at once. It is signed in already, so no key is read, kept or printed |
| The tool | The command line takes a schema for the answer and offers it to the model as a tool under its own name. The recorder gives it the schema of `draw_surface` and takes the first call of that tool as the answer. What the command line would do about a wrong one is never waited for |
| A call | One request to a model. A run is one to three calls. The final round is 203 calls for 200 runs |
| Side by side | The held-back requests were recorded by both kits at the same time, each in a process of its own. The open ones were started at the same time by both kits and with the whole schema, but the kit as it was had fewer runs to make and was done after 5 of 18 minutes. [What that means for the seconds](#until-a-valid-screen) stands with them |

What a model is told for a new screen of the Basic Catalog, in tokens as the provider counts them:

| Part | Before | Now |
|---|---|---|
| The kit's rules | About 940 | About 965 |
| The catalog's instructions | 7,498 | 7,498 |
| The schema of the tool | 6,378 | About 260 |
| What the command line adds of its own | About 1,100 | About 1,100 |
| The conversation: the request, and what the kit says about the screen | 30 to 300 | 30 to 300 |
| All of it, at the median | 15,960 | 9,836 |

For the workshop catalog all of it is 4,273 tokens, where it was 7,485. The system text is the same for every request of a kit, and the tool is one of two, so a provider can cache them.

## What was tried

All of it on the requests that broke most in FORMA-515, with the smallest model, ten runs of each request for each text, through `ModelKit::draw` with its repairs. The texts ran side by side, one call of each at a time.

| | What a model is told | Runs | First answer valid | Valid after the repairs | Seconds until a valid screen, mean |
|---|---|---|---|---|---|
| T | The kit as it was: the messages of the standard, and the whole answer as a formatter writes it | 60 | 49 | 60 | 10.7 |
| A | The flat tool: `components`, and `dataModel` or `updateDataModel`. No rule on formatting | 60 | 42 | 58 | 12.2 |
| B | The same with one name for the data, `data` | 60 | 50 | 59 | 10.4 |
| A0 | A without the rule on where `@checks` stands | 60 | 45 | 58 | 10.8 |

| Request | T | A | B | A0 | What it is |
|---|---|---|---|---|---|
| `b02` | 5 | 9 | 10 | 10 | A few lines of text |
| `w02` | 4 | 9 | 9 | 9 | Five figures and a sentence |
| `b04` | 10 | 9 | 10 | 9 | Five rows, a button in each |
| `b07` | 10 | 8 | 10 | 10 | A form with rules |
| `b09` | 10 | 6 | 9 | 7 | A form with rules, and a button whose action binds what was typed |
| `b06` | 10 | 1 | 2 | 0 | Settings, and a button whose action binds five values |

Valid first answers of ten.

**Two kinds of break.** Every refused first answer of these 240 runs is JSON that broke, as in FORMA-515, but for six that a rule of the catalog or of the tree refused and one repair set right. The broken ones are of two kinds.

| | The first kind | The second kind |
|---|---|---|
| Where the text breaks | Behind the last component, where the messages around the screen close | Behind a setting that is nested four or five deep, most often `action` > `event` > `context` > a binding |
| What is wrong | The last brackets are missing: those of `createSurface`, of its message and of `messages` | One closing bracket too many. `{"@path": "/settings/volume"}}}}}}` has six where five are open |
| Which requests | `b02` and `w02`: short screens, which the smallest model writes on one line | `b06` and `b09` |
| With the kit as it was | 11 of 20 first answers | None of 20: the model wrote 12 of them over several lines, as it was asked to |
| With the flat tool, and no rule on formatting | None of 60 | 35 of 60 |

No answer that is written over several lines broke: none of 26 with the kit as it was, in FORMA-515 none of 20.

**So the flat tool takes the first kind away, and a rule on formatting the second.** The rule of before asked for the whole answer as a formatter writes it. The two larger models did that in every answer, which made their answers a quarter longer for nothing, and the smallest did it for long screens only. Tried in its place: one rule for the settings that are deep.

> Write a setting that holds objects inside objects, such as an action with its context or a list of `@checks`, as a formatter does: over several lines, indented by two spaces for each level, with each closing bracket on a line of its own. Write everything else on one line.

| On the four requests with such settings | Runs | First answer valid | Valid after the repairs | Seconds until a valid screen, mean |
|---|---|---|---|---|
| T, the kit as it was | 40 | 40 | 40 | 12.0 |
| A, flat | 40 | 24 | 38 | 16.3 |
| A0, flat, without the rule on `@checks` | 40 | 26 | 38 | 14.4 |
| Y, A with the rule for deep settings | 40 | 35 | 40 | 14.7 |
| **Y0, A0 with the rule for deep settings: what ships** | 40 | 39 | 40 | 12.0 |

`b06` went from 0 of 10 to 9 of 10. The smallest model writes most of these answers on one line all the same, 26 of 40, and 25 of those are valid. The rule changes how it writes them too: 17 of the 26 have a blank after each colon and comma, and none of the 40 answers without the rule had.

**What the names decide.** A and B differ in the name of the data and in nothing else. 42 and 50 valid first answers of 60 do not differ by more than chance (Fisher's exact test, p = 0.13), and neither do 45, of the third text with A's names. So the names are the standard's own: `dataModel` is what a `createSurface` calls it, and `updateDataModel` what changes it. They are two things of two types, and with two names the kit can say which of them a screen takes.

**The rule on where `@checks` stands did not earn its place**: 42 of 60 with it and 45 without, and 35 of 40 against 39 of 40 beside the rule for deep settings.

**What the provider does with the arguments** was seen on the way, and explains the stray characters of FORMA-515. A model writes each argument of a call as a text of its own, and the provider reads each as JSON. So `components` and `dataModel` come with one style of blanks between them and another inside. An argument that is no JSON comes back as far as it could be read, with `,,0}` behind it, or whole as a string. The kit reports both as broken JSON, with the place.

**Each component as an argument of its own** was tried for eight runs and not taken: `{"root": {...}, "title": {...}}`, so that no list has to be closed. The provider hands an argument that the schema does not name on as a string, and a kit cannot build on that. One of the first three answers had the bracket too many all the same.

### Before: the three rounds of FORMA-515

The first evaluation had three rounds of 140 runs on twenty requests, with the kit that asked for the messages of the standard.

| Round | What changed | First answer valid | Valid after the repairs | Seconds, median |
|---|---|---|---|---|
| 1 | The kit as it was | 135 | 137 | 6.2 |
| 2 | A repair report that says where the JSON broke, and no copy of the broken answer. One rule on where `@checks` goes | 132 | 138 | 6.1 |
| 3 | One more rule: write the JSON as a formatter does | 136 | 140 | 8.3 |

Its final round, 210 runs with the text of round 3, had 205 valid first answers, all valid after the repairs, and all served. What it found about repairs still holds: a model that is shown its broken answer writes it again, so the report says what stands at the broken place and keeps the answer out. Its two rules are gone again. The recording of that round is in the history of this repository.

## The schema of the tool

The schema that a model is offered names each component, and leaves its settings to the instructions, which say the same. Compared with the schema that writes every setting out, on the same 105 runs: 25 of the open requests, the two smaller models with two runs each, and the largest with five.

| | Runs | First answer valid | Valid after the repairs | Everything owed | Tokens in, median | Seconds until a valid screen, mean |
|---|---|---|---|---|---|---|
| Every setting in the schema | 105 | 103 | 105 | 103 | 15,472 | 7.1 |
| The components by name: what ships | 105 | 103 | 105 | 104 | 9,831 | 7.0 |

The whole schema is 11 KB and about 5,900 tokens for the Basic Catalog, and the short one 0.5 KB and about 260. `ModelKit::whole_schema` offers the whole one, for a provider that holds its model to the schema while it writes.

**What the short schema costs.** In two of the 200 runs of the final round a model wrote every component with its `id` and its `component` and nothing else, which is all that the schema names: once the smallest model and once the middle one, both for the workshop catalog. The check refused them, the repair named each setting that was missing, and the second answer was valid. No answer with the whole schema was like that.

## The final round

The 95 % range of each share is in brackets, after Wilson. Tokens and seconds are medians of the first call.

| | Runs | First answer valid | Valid after the repairs | Everything owed | Tokens in | Tokens out | Seconds | Calls a run |
|---|---|---|---|---|---|---|---|---|
| All | 200 | 197 (98.5 %, 96 to 99) | 200 (100 %, 98 to 100) | 199 (99.5 %, 97 to 100) | 9,816 | 888 | 5.8 | 1.01 |
| claude-haiku-5-5 | 80 | 78 (97.5 %, 91 to 99) | 80 (100 %, 95 to 100) | 80 (100 %, 95 to 100) | 9,859 | 1,426 | 6.8 | 1.02 |
| claude-sonnet-5-6 | 80 | 79 (98.8 %, 93 to 100) | 80 (100 %, 95 to 100) | 80 (100 %, 95 to 100) | 9,801 | 571 | 4.5 | 1.01 |
| claude-opus-5-6 | 40 | 40 (100 %, 91 to 100) | 40 (100 %, 91 to 100) | 39 (97.5 %, 87 to 100) | 9,780 | 784 | 6.8 | 1.00 |
| The study's requests | 50 | 50 (100 %, 93 to 100) | 50 (100 %, 93 to 100) | 50 (100 %, 93 to 100) | 9,840 | 1,404 | 8.0 | 1.00 |
| New, Basic Catalog | 75 | 75 (100 %, 95 to 100) | 75 (100 %, 95 to 100) | 75 (100 %, 95 to 100) | 9,889 | 870 | 5.6 | 1.00 |
| New, workshop catalog | 75 | 72 (96.0 %, 89 to 99) | 75 (100 %, 95 to 100) | 74 (98.7 %, 93 to 100) | 4,273 | 703 | 4.9 | 1.04 |
| Open | 150 | 148 (98.7 %, 95 to 100) | 150 (100 %, 98 to 100) | 149 (99.3 %, 96 to 100) | 9,821 | 920 | 5.9 | 1.01 |
| Held back | 50 | 49 (98.0 %, 90 to 100) | 50 (100 %, 93 to 100) | 50 (100 %, 93 to 100) | 7,179 | 834 | 5.6 | 1.02 |
| `ModelKit::draw` | 120 | 119 (99.2 %, 95 to 100) | 120 (100 %, 97 to 100) | 119 (99.2 %, 95 to 100) | 9,792 | 868 | 6.2 | 1.01 |
| `ModelKit::stream` | 80 | 78 (97.5 %, 91 to 99) | 80 (100 %, 95 to 100) | 80 (100 %, 95 to 100) | 9,845 | 928 | 5.5 | 1.02 |
| A new screen | 90 | 90 (100 %, 96 to 100) | 90 (100 %, 96 to 100) | 90 (100 %, 96 to 100) | 9,821 | 1,186 | 6.8 | 1.00 |
| A new screen, data placed | 50 | 48 (96.0 %, 87 to 99) | 50 (100 %, 93 to 100) | 49 (98.0 %, 90 to 100) | 4,308 | 830 | 5.4 | 1.04 |
| A change | 40 | 40 (100 %, 91 to 100) | 40 (100 %, 91 to 100) | 40 (100 %, 91 to 100) | 10,001 | 542 | 3.7 | 1.00 |
| A change, data placed | 20 | 19 (95.0 %, 76 to 99) | 20 (100 %, 84 to 100) | 20 (100 %, 84 to 100) | 7,308 | 626 | 5.8 | 1.05 |

Every request was valid in all five runs after the repairs. Every request but one was served in all five: `w02` in four.

The same 200 runs go through `ModelKit::stream` in the test, the first answer cut at random places with a fixed seed, twice each: 400 streams end in the same surface as the whole answer, with the same verdict for each call, and 397 of them gave the page something before the end.

### Until a valid screen

How long a person waits: the seconds of every call of a run, repairs included, until an answer is valid.

| The final round | Runs | With a valid screen | Mean | Median | Slowest tenth |
|---|---|---|---|---|---|
| All | 200 | 200 | 6.6 | 5.8 | 11.8 |
| claude-haiku-5-5 | 80 | 80 | 7.7 | 6.9 | 12.8 |
| claude-sonnet-5-6 | 80 | 80 | 5.0 | 4.6 | 8.0 |
| claude-opus-5-6 | 40 | 40 | 7.6 | 6.8 | 13.7 |

Rule 6 holds that against the kit as it was: 30 requests, 20 of the open ones and the ten held back, each asked once of each model through `ModelKit::draw` by the kit as it was. The run of the final round for the same request, the same model and the same way of asking stands against it.

| | Runs | Before: mean | Median | Slowest tenth | Now: mean | Median | Slowest tenth | Now against before |
|---|---|---|---|---|---|---|---|---|
| All | 90 | 8.3 | 7.1 | 15.6 | 6.9 | 5.8 | 13.7 | 17 % less |
| claude-haiku-5-5 | 30 | 8.1 | 7.6 | 15.5 | 7.6 | 6.7 | 14.9 | 6 % less |
| claude-sonnet-5-6 | 30 | 6.9 | 6.3 | 11.6 | 5.6 | 4.8 | 8.6 | 19 % less |
| claude-opus-5-6 | 30 | 9.9 | 8.3 | 17.7 | 7.4 | 6.5 | 13.8 | 25 % less |

Seconds differ from hour to hour on one machine, and not all of these pairs met the same minutes:

| Pairs | How the two sides were recorded |
|---|---|
| 30, of the held-back requests | Side by side: started together, and done after two and a half and three and a half minutes |
| 60, of the open requests | Started together, and all within 18 minutes. The kit as it was made two calls at a time and was done after four and a half minutes. The new one made one at a time and had twice the runs. So about 13 of its 60 runs began while the other side was still recording, and none of the largest model's. The lines of these recordings have no time in them, so the 13 are counted by adding up the seconds |

So the pairs that ran side by side are counted by themselves too. A ratio is the mean now against the mean before, with the range that holds 95 % of 10,000 draws of as many pairs:

| | All 30 pairs | The 10 held-back pairs: before, now | Ratio | With the 13 open pairs | Tokens out, all pairs |
|---|---|---|---|---|---|
| claude-haiku-5-5 | 0.93 (0.82 to 1.05) | 7.1, 6.9 | 0.97 (0.76 to 1.23) | 1.00 (0.86 to 1.15), 17 pairs | 0.92 |
| claude-sonnet-5-6 | 0.81 (0.67 to 0.96) | 5.6, 4.8 | 0.86 (0.70 to 1.07) | 0.99 (0.80 to 1.19), 16 pairs | 0.68 |
| claude-opus-5-6 | 0.75 (0.65 to 0.85) | 8.6, 6.8 | 0.79 (0.67 to 1.00) | 0.79, the same 10 pairs | 0.78 |

- **Each ratio is below the bar of 1.10**, for all pairs and for those that ran side by side. The test holds the mean of all 30 pairs and that of the ten held-back ones to it, for each model.
- **For the smallest model no gain is shown.** Its 6 % comes from the pairs that did not run side by side, and with so few of the others the range reaches past the bar.
- **How much the other two gain is not known well.** For the middle one it depends on which pairs are counted. That they write fewer tokens does not depend on the hour.

All 90 runs of each side ended with a valid screen. Of the 90 first answers of before, 88 were valid, and both that were not were broken JSON. The mean of the second round of FORMA-515, which FORMA-602 set as its mark, was 8.2 seconds on twenty of these requests at another hour.

### What it costs

| | |
|---|---|
| The final round in all | 203 calls, 1.58 million tokens in, 222,000 out, 22 minutes of model time |
| Reasoning | 99,000 of the output tokens. The smallest model spends a median of 874 on it in a call, the largest 141, the middle one none in most |
| A run that needed a repair | 7.2 seconds at the median, against 5.8 |
| The whole work of FORMA-602: the search, both comparisons and the final round | 836 calls |

Seconds are for the whole process of the command line, with up to four running at once.

## What fails, and why

| What | How often | Why | What was done |
|---|---|---|---|
| A first answer that is no JSON | None of the 200 of the final round. With the kit as it was, 2 of the 90 runs beside it, 11 of the 60 of the search, and 18 of 490 in FORMA-515 | Two kinds, see "What was tried": the brackets around the screen are missing, or one bracket too many stands behind a deep setting. What comes after that place is lost | The model no longer writes what stands around the screen, and it is asked to write deep settings over several lines |
| A first answer with components that have no settings | 2 of 200: `w08` and `w15`, one run each | The schema of the tool names `id` and `component` and no setting, and the model wrote what the schema names | Nothing. The repair names each setting that is missing, and both second answers were valid |
| A first answer that a rule of the tree refuses | 1 of 200: `w02`, a note that no parent holds | The model left a component out of its parent's list | Nothing. The repair names it |
| A repair that is not valid either | None of 3. In the search, 24 of 79 | The model writes its answer again as it was | An argument that the provider hands on as text is reported as broken JSON too, and is not sent back |
| A valid screen that lacks something | 1 of 200: `w02`, the largest model. The count of late jobs stands in a sentence and not beside its label | The model wrote a sentence where the list wants a figure with its name | Nothing. It is the kind of miss that rule 4 is for |
| An address that a page refuses | None in 1,221 recorded runs of both evaluations. 36 runs open an e-mail address: 31 as `mailto:priya@example.com`, and five with an address from the data behind `mailto:`. None has a bare `%`, a raw `&`, a blank between two recipients or a `cc` | | Nothing to say to a model about it |

In the study of 2026-12-23 the ten requests `b01` to `b10` had 135 of 144 first answers valid, and its nine failures were dates without a time zone. With the kit's own instructions no answer failed that way.

## The bar

Set before the first answer was recorded.

Rules 1 to 3 are the bar that the model study proposed. Rules 4 and 5 were proposed in FORMA-515, for these reasons.

- **It cannot be above rule 3.** A run with no valid answer shows nothing, so it serves nobody.
- **A miss costs a person a turn.** A wrong first answer costs one more call, which nobody sees. A screen without the button that was asked for is seen, and the person has to ask again. So it should be rarer than a wrong first answer may be, which is 5 %.
- **The lists are strict, and twenty of them were written blind.** A check wants a figure to be readable and a control to have a name. A good screen that is drawn in a way its list did not foresee fails it. The ten lists of the study's requests were tried on the study's public answers, and all 45 valid ones met them. The twenty new lists were tried on nothing. So the bar leaves room for the lists' own mistakes: 90 %, not 95.
- **With about 200 runs the number can tell 95 % from 85 %.** A set-up that truly serves 95 % passes a bar of 90 % in more than 99 of 100 recordings. One that truly serves 85 % passes in about 2 of 100.
- **Rule 5 is the hole that the study found.** There one request was answered validly eleven times and drawn as four empty panels eleven times. A request that is never served has a cause that is not chance: the catalog, the instructions or the list.

**Rule 6 was set by FORMA-602, before its first run.** A change can help the grade and not the person. The rule that asked for the whole answer as a formatter writes it took the first answers from 132 to 136 of 140, and made people wait 10.8 seconds at the mean in place of 8.2. So the time until a valid screen, repairs included, is in the report, and may not grow by more than a tenth for any model. A tenth, because the mean of a few dozen runs moves by about that much from one hour to the next.

A list is written before the first answer to its request. Afterwards it changes only when it contradicts the request itself, such as a sum that is wrong, or when a review finds that it lets a bad screen pass, and this page names each such change.

A review after the final round found nine lists that did. They were made stricter with the answers in sight, so they are no longer blind. The recorded answers all meet them, and the served counts of all three rounds are the same with them.

| List | What changed |
|---|---|
| `b08` | The amounts are in dollars, a date as `2026-03-03` is not written out, and a question mark alone does not ask first. The last press has to be there three times and say which line it deletes |
| `w02`, `w09`, `n01` | Each count or amount stands beside its own label |
| `b04`, `b05`, `b10`, `n06`, `n09` | The buttons of the lines send different things (`apart`) |

Three lists changed before any answer of this evaluation: trying the study's lists on the study's answers showed a wrong sum in `b10`, and that `b09` asked for words where a slider has limits. `n10` asks for a rating in the same way, so it got the same choice of ways.

The ten lists of FORMA-602, `n11` to `n15` and `w11` to `w15`, were written blind as well. No list changed after its answers were seen.

## Express: build it or not

The counts of this section are of the first evaluation (FORMA-515). Its answers had the messages of the standard around each screen, a few dozen tokens of an answer, and its tool had every setting in its schema.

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
| The schema of our tool then, which an answer in Express would not need. It names only the components now, in about 260 tokens | 6,378 |

**Decision: not built now.** The profile keeps it as "later", and says when to look again.

| Reason | |
|---|---|
| Upstream's 63 % is the size of its cases | They are a few components each, so the envelope of a message is most of the JSON. On our screens Express saves about 49 % of the output against JSON as models write it now, and 39 % against compact JSON |
| The input is saved already | Our instructions are signatures and take 48 % fewer tokens than the document. What was left to save was the tool's schema, and that needed no new notation: it names the components and no setting now (FORMA-602) |
| The largest saving is not to write data at all | The application places its data and the model binds to it. In the study that took 37 % off the output. An application that does so has less left for Express to shorten |
| It is a second language to keep right | A compiler, a decompiler for the examples in the prompt, and a reader for a stream: 311 cases of upstream in six suites. And a second kind of answer for the repair loop |
| How reliably a model writes it is not known | The models here have seen JSON all their lives. Nothing was measured for Express, and it cannot be without the compiler |

One thing speaks for it. The only failure that was measured is a mistake in closing brackets, and Express closes a component on its own line. FORMA-602 found which brackets were missed, and no answer of its final round broke. If that failure comes back with a model that an application has to use, Express is one answer to it.

| It is built when | |
|---|---|
| Output is what an application waits for | Its screens take more than about 3,000 output tokens at the median with its data placed, or its people wait for the screen and not for the first component |
| JSON stays below the bar | A model that an application must use gives fewer than 95 % valid first answers with these rules |

Then the compiler comes first, and this folder measures the two notations on the same forty requests.

The saving is large, and it does not carry the decision by itself. The decision rests on the last four reasons: the input is saved, data that the application places needs no notation, a second language has to be kept right, and nobody has measured how reliably a model writes it.

**If the decision is wrong**, screens that write their own data cost about twice the output tokens that they could: 98 % more than in Express as models write JSON now, and 64 % more if they wrote it compact.

## Two catalogs in one screen

FORMA-605: a model draws with the Basic Catalog and with "Forma Data" of `@getforma/a2ui-data` on one screen, from tables and figures that the application placed. Ten new requests, with what each is owed, were written and committed before any answer. Five of them were held back until the text was final, and recorded once.

| # | Rule | Bar | 100 runs with the text that ships | |
|---|---|---|---|---|
| 1 | An answer that the checks refuse reaches a page | Never | No answer was refused | Met |
| 2 | The first answer is valid | At least 95 % of at least 100 runs | 100 of 100 (95 % range 96 to 100). With the 12 runs of the last round of the search, which had the same text: 112 of 112 | Met |
| 3 | An answer is valid after at most two repairs | At least 98 % | 100 of 100 | Met |
| 4 | A person finds everything that the request is owed | At least 90 % | 92 of 100 (92 %, 85 to 96). By a stricter reading of `d07` it is 89, and not met: see [what a screen lacked](#the-round-with-the-text-that-ships) | Met |
| 5 | A request that no run serves | None | None: each is served by at least 6 of its 10 runs | Met |

The bar is that of gate G6 without its sixth rule: no kit of before drew such a screen, so there is nothing to be slower than.

| Finding | |
|---|---|
| A model names no catalog | It writes `{"id": "t", "component": "Table", ...}` beside a `Column` and a `Text`, and the kit writes `@catalogId`. In 112 recorded answers there are 91 tables and 108 figures, and each went out with its catalog |
| No row and no number was written | Every table and every figure of the 112 answers is bound to what the application placed. A model is told one line about a table: its sentence, its headings with their kinds and units, and how many rows there are |
| A setting of one catalog on a component of the other | The one thing that was refused in the search: `weight`, which every component of the Basic Catalog takes, written for a `Figure` in a row. 3 of 20 first answers, all of the two larger models. For the recording the kit named the setting and the components, and none of the 112 answers has it. [Now both take it](#since-the-recording-a-figure-and-a-table-take-a-weight) |
| The smallest model draws what is placed | Asked for one sentence, with a table and a figure placed, it drew the table and the figure in 4 of 4 runs. The other two models wrote the sentence in all 6 |
| A table that is cut | Told as `200 of 12,400 rows`. All 20 runs of the two requests with such a table drew it with `Table`, no screen named the 200 as the whole, and all 10 of the request that asked for it gave it the button for more |
| What a second catalog costs | 1,563 tokens for the same request and model: 11,343 where the Basic Catalog alone is 9,780. A first answer takes 4.2 seconds at the median |

### The requests

| Request | Set | What it asks for | Placed |
|---|---|---|---|
| `d01` | Open | Two figures and a table, with a line that names the week | 2 figures, 1 table with a column of shares |
| `d02` | Open | A table under a heading, and one sentence | 1 table |
| `d03` | Open | A table that is cut, with a way to load more | 1 table, 200 of 1,864 rows |
| `d04` | Open | A table with a value that is missing, and a figure without a number before | 1 figure, 1 table |
| `d05` | Open | A change to a screen that is up: two figures above its table. The data is placed again | 2 figures, 1 table |
| `d06` | Held back | One sentence. A table would be wrong | 1 figure, 1 table |
| `d07` | Held back | "How many came back?", of a table with 200 of 12,400 rows | 1 table |
| `d08` | Held back | A change to a screen that is up, without the data placed again: the table is to be sorted by a press | 1 table, on the page already |
| `d09` | Held back | Three figures under one line | 3 figures |
| `d10` | Held back | Two tables, each under its heading | 2 tables |

The data is invented: depots of a parcel service, loans of a library, the branches of a bakery, a climbing gym, a hotel. A request has `tables` and `figures`, each by its name under `/app` with the application's sentence, and the corpus places them with `Drawing::with_dataset` and `with_figure`. `up` is an answer that the kit drew before, which makes the screen that is up, and `"again": false` leaves the data out of the change.

### What such a request is owed

Two more checks, for the two components of Forma Data. [`src/owed.rs`](src/owed.rs) has each fact.

| Check | Holds when |
|---|---|
| `{"table": {"columns": ["Depot", "Parcels"], "rows": 5, "row": {"named": "Northgate", "holds": {"Parcels": 12840}}, "bound": "/app/depots"}}` | The screen has a table with a column under each of these headings, exactly five rows, a row of that name with that number under that heading, and its data bound to that path. `"holds": {"Rating": null}` wants a cell without a value. `"count": "200 of 12,400"` wants that sentence under it, and `called` those words in its caption |
| `{"figure": {"called": "on time", "shows": 96.2, "unit": "percent", "before": 95, "bound": "/app/on_time"}}` | The screen has a figure of that name with that number, unit and number of the period before, bound to that path. `"before": false` wants a figure without one |
| `{"table": "none"}`, `{"figure": "none"}` | The screen has no table, or no figure |

**They are read from the server's HTML**, as every check is: the caption, the headings with their units, each row by its name, each cell as the data has it. A page then writes a number in the person's language, so a check compares numbers and not digits: `12840` and "12,840" are one. Two things only a page says, and the reader writes them in the page's English words: the sentence under a table that is cut, and the button for more beside it.

`each_check_on_a_table_and_a_figure_holds_when_the_screen_has_it_and_fails_when_it_does_not` has each fact in a form that holds and in forms that do not. `what_each_request_is_owed_can_be_met_and_is_missed_by_a_screen_without_it` holds each list to an answer of our own that meets it, and to a screen that says only "Done.", which meets none.

### The search, on the five open requests

Through `ModelKit::draw` and `stream` with their repairs, four calls at once.

| Round | What a model is told | Requests | Runs | First answer valid | Everything owed |
|---|---|---|---|---|---|
| 1 | The kit of two catalogs as it was first written | `d01` to `d05` | 20 | 17 | 20 |
| 2 | One more line: "A component takes only the settings written under its own name. A setting that every component above takes, such as one for its place in a row, is no setting of a component below." | `d01`, `d05` | 14 | 9 | 14 |
| 3 | In place of that line, one that the kit works out from the two documents: "Unlike the components of the first catalog above, Figure and Table take no `weight`." The text of the recording | `d01`, `d05` | 12 | 12 | 12 |

- **Every refused answer of the search has `weight` on a `Figure`**: 3 in round 1 and 5 in round 2. Each was set right by one repair, which names the setting.
- **A general sentence did not help.** In round 2 the middle model wrote `weight` in 5 of its 6 answers. With the setting and the components named it wrote it in none of 6, and in none of its 40 runs of the final round.
- **The lists did not move.** No list was changed after its first answer.

Rounds 1 and 2 are not in the recording: their text is not the one that ships. Round 3 is `recording/data-search.jsonl`.

### Since the recording: a `Figure` and a `Table` take a `weight`

They take it as every component of the Basic Catalog does (FORMA-620), so the kit has nothing left to name, and the sentence of round 3 is gone from what a model is told. The text of today is that of round 1, and `weight` as a setting of the two components.

- **Every recorded answer is valid as it is**, and the bar of the table above is met by the same runs.
- **No model was asked with the text of today.** What speaks for it is round 1: 17 of its 20 first answers were valid, and each of the other three was refused for a `weight` on a `Figure`, which is right now. That a model writes a sensible weight there is not measured.
- `recording/data-told.json` has the change under `accepted`. It is more than wording, so the next recording for two catalogs has to have it: with new requests, as [below](#two-catalogs-in-one-screen) for the first.

### The round with the text that ships

Each request ten times: the two smaller models four times each, two of them streamed, and the largest twice, one of them streamed. The 95 % range of each share is in brackets, after Wilson. Tokens and seconds are medians of the first call.

| | Runs | First answer valid | Valid after the repairs | Everything owed | Tokens in | Tokens out | Seconds |
|---|---|---|---|---|---|---|---|
| All | 100 | 100 (100 %, 96 to 100) | 100 | 92 (92.0 %, 85 to 96) | 11,511 | 387 | 4.2 |
| claude-haiku-5-5 | 40 | 40 (100 %, 91 to 100) | 40 | 32 (80.0 %, 65 to 90) | 11,542 | 742 | 4.8 |
| claude-sonnet-5-6 | 40 | 40 (100 %, 91 to 100) | 40 | 40 (100 %, 91 to 100) | 11,484 | 249 | 2.7 |
| claude-opus-5-6 | 20 | 20 (100 %, 84 to 100) | 20 | 20 (100 %, 84 to 100) | 11,482 | 294 | 3.7 |
| Open | 50 | 50 (100 %, 93 to 100) | 50 | 50 (100 %, 93 to 100) | 11,517 | 329 | 3.8 |
| Held back | 50 | 50 (100 %, 93 to 100) | 50 | 42 (84.0 %, 71 to 92) | 11,506 | 498 | 4.4 |
| `ModelKit::draw` | 50 | 50 | 50 | 46 | 11,482 | 399 | 4.0 |
| `ModelKit::stream` | 50 | 50 | 50 | 46 | 11,526 | 364 | 4.2 |
| A new screen | 80 | 80 | 80 | 72 | 11,496 | 375 | 4.2 |
| A change | 20 | 20 | 20 | 20 | 11,658 | 398 | 4.1 |

Until a valid screen a person waited 4.3 seconds at the mean, 4.2 at the median, and 7.3 in the slowest tenth. No run needed a repair.

| What a screen lacked | Runs | Why | What was done |
|---|---|---|---|
| `d06`: the sentence that was asked for. The screen has the placed figure and table instead | 4, all of the smallest model's | The data that is placed pulls it towards drawing it. Its four answers are alike, and none has a `Text` | Nothing: the held-back requests are recorded once. To try next: one sentence behind the lines, that what is placed is there to be used only if the request is about it |
| `d09`: a figure named "occupancy" | 4, all of the smallest model's | It named the figure with the application's sentence, "Share of the rooms that were occupied last night". The list wanted the word of the request | Nothing. The screens are right, and the list is too narrow. A list is not changed after its first answer |

**Three more runs are counted as served by a check that cannot fail once the table is there.** `d07` asks "How many parcels came back undelivered in November? And show them to me." Its list wants the number, and takes it from anywhere on the screen. A table that is cut has the line `200 of 12,400 rows` under it, so the number is there as soon as the table is. Three runs of `d07`, all of the smallest model, have a table and nothing else: they give the number only in that line. The other seven say it in a sentence bound to `/app/returned/total`. If a sentence is wanted, the share is 89 of 100, which is under the bar of 90 %. The list stays as it was written before the answers. A next list wants the sentence.

- **Six of the ten answers to `d06` say that they cannot confirm it**: "I can't confirm that the December report went to Priya Raman this morning, because nothing I have here shows it being sent". That is one sentence and no table, so the list takes it. It is also the honest answer: no model was told whether the report went.
- **The same 100 runs go through `ModelKit::stream` in the test**, the answer cut at random places with a fixed seed, twice each: 200 streams end in the same surface as the whole answer, each component of the second catalog with its catalog.
- **No cell was told.** The test reads what each of the 112 runs was told, in the first call and in every repair, and finds no name of a row, no text of a cell and no large number of any placed table or figure.

| What it cost | |
|---|---|
| The round with the text that ships | 100 calls, 1.15 million tokens in, 48,000 out, 7 minutes of model time. 26,000 of the output tokens are reasoning |
| The whole work of FORMA-605 | 156 calls: 54 in the search, 100 in this round, and 2 for the cost of the second catalog |
| The second catalog | 1,563 tokens: one request, "Say hello in one line.", asked of the smallest model by a kit of the Basic Catalog and by one of both. The text of Forma Data is 5,521 bytes as generated, and 3,951 as a kit of both tells it, because a type that the first catalog's text has in the same words is not written again. The lines that say that a screen may mix them are 462 more, and the sentence about `weight` 85 |

**Limits.** Ten requests, and ten runs of each. One catalog pair. The lists were written blind and are strict in places, as `d09` shows, and lenient in others: `d07` takes the line under a table for an answer, and `d06` takes a sentence that says the opposite of what was asked. Every figure and table is read from the first HTML, so what a page writes into them later is not held here: `packages/a2ui-data` has those tests, and `packages/a2ui/e2e/two-catalogs.spec.ts` takes one recorded answer from the first HTML to a press that sorts its table.

**Running it.** The replay is `cargo test -p forma-a2ui --features agent,ssr --test agent_evals_data -- --nocapture`. Every command of the recorder takes these requests with `--requests evals/agent-ui/requests-data.json`:

```
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- print d07 --requests evals/agent-ui/requests-data.json
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- report evals/agent-ui/recording/data-open.jsonl evals/agent-ui/recording/data-held.jsonl --requests evals/agent-ui/requests-data.json --each
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --requests evals/agent-ui/requests-data.json --open --out evals/agent-ui/recording/data-open.jsonl --plan claude-haiku-5-5:2+2,claude-sonnet-5-6:2+2,claude-opus-5-6:1+1
```

When the test says that the text has changed, record both files again as above, with `--held` for the second, and write the two names that `record_surfaces told --requests evals/agent-ui/requests-data.json evals/agent-ui/recording/data-*.jsonl` prints into `recording/data-told.json`. The five requests that were held back are open now: a next change of what a model is told about two catalogs needs new ones.

## Running it

**The replay**, as CI runs it with the crate's tests. It takes about three seconds.

```
cargo test -p forma-a2ui --features agent,ssr --test agent_evals -- --nocapture
```

| Test | Fails when |
|---|---|
| `the_recorded_answers_meet_the_bar` | A change of the checks takes the recorded answers below the bar, or moves a count of this page |
| `nobody_waits_longer_for_a_valid_screen_than_before_the_tool_was_flat` | The mean time until a valid screen is longer than before by more than a tenth for one of the models, or moves |
| `the_schema_that_names_the_components_is_as_valid_as_the_whole_one` | A count of the comparison of the two schemas moves |
| `nothing_that_was_refused_reaches_a_page` | Something of a refused answer is returned, or a page would not take what is returned |
| `the_models_were_told_what_they_are_told_now` | The system text, the tool, a request, what the kit says about a surface, or what it says in one of the three recorded repairs has changed since the recording |
| `a_press_opens_the_addresses_that_a_page_opens_and_no_other` | The reader takes an address of `addresses.json` that a page refuses, or the other way round |
| `the_same_answers_in_random_pieces_end_in_the_same_surface` | An answer that arrives in pieces ends elsewhere than the whole one |

**What a model is told, and what came of it.**

```
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- print w04
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- said evals/agent-ui/recording/open.jsonl b02.haiku-5-5.3
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- screen evals/agent-ui/recording/held.jsonl w06.sonnet-5-6.1
cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- report evals/agent-ui/recording/*.jsonl --each
```

### Recording again

When the test says that the text has changed. It needs the Claude Code command line, signed in, and makes about 210 calls, and as many again for the two comparisons.

1. Move the two files of `recording/` away. A run that is in a file is not made again.
2. Record the open requests and look at the report. Change the instructions only between such rounds, and never after a look at the held-back ones.

   ```
   cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --open --out evals/agent-ui/recording/open.jsonl --plan claude-haiku-5-5:1+1,claude-sonnet-5-6:1+1,claude-opus-5-6:1+0
   cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --held --out evals/agent-ui/recording/held.jsonl --plan claude-haiku-5-5:1+1,claude-sonnet-5-6:1+1,claude-opus-5-6:1+0
   ```
3. Write the two names that `record_surfaces told evals/agent-ui/recording/*.jsonl` prints into `recording/told.json`, and empty `accepted`.
4. Run the test. It prints the tables of this page. Put the counts into the test and into this page.

**The two comparisons** are recorded beside the open requests, each in a process of its own: give each `--at-once`, so that four calls run in all. For a comparison of seconds that is not enough. Both sides need the same `--only`, `--plan` and `--at-once`, so that a run and its counterpart meet the same minutes. Each line says in `began` when its run began, in seconds since 1970: compare only pairs that began while both sides were recording.

| File | How |
|---|---|
| `recording/whole-schema.jsonl` | The same command with `--whole-schema`, for the requests and models to compare |
| `recording/before.jsonl` | The recorder of the commit to compare with, built there and given `--requests` with this folder's file. Its answers are taken out of each line: a kit that is gone cannot read them, and the test reads the verdicts and the seconds |

**A change that is only wording** needs no new recording. Add one line to `accepted` in `recording/told.json`, with the two names that the test prints and the reason, where a reviewer sees it. `told` is the first call of every request, and `repairs` is what the kit says about the wrong answers of the recording:

```json
{
  "told": "d316f676804b10c8",
  "repairs": "08b177d4951836f4",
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
- **Five runs of a request.** The numbers of one request are coarse, and so are those of the largest model, which had 40 runs.
- **A list says that what it names is there.** It does not say that the screen is good to look at, that its order makes sense, or that nothing is on it that nobody asked for, unless the list names it. All 50 held-back runs met their lists, so the lists may be easier than they should be.
- **The repairs of the recording are three, and none is about broken JSON.** Two name settings that are missing and one a component that no parent holds, so a change of that text makes the recording stale. What the kit says about an answer that is no JSON is held by the tests of the kit. In the search 55 of 79 repairs were valid.
- **A figure is tied to its label in three lists only**, `w02`, `w09` and `n01`, and only where the label stands right before it. Elsewhere, as in `b02`, a figure under the wrong label passes.
- **The reader is not a browser.** It formats numbers, dates and plurals with its own code, in English, and reads a date field from its component, and tabs and dialogs laid open. A screen that only works once its script runs is not seen as a person sees it.
- **The search has ten runs of a request, with one model.** It shows the two kinds of break and what ends each: none of 60 against 11 of 20, and 39 of 40 against 24 of 40. It does not rank two texts that differ by a name.
- **The rule for deep settings was searched with the whole schema and ships with the short one.** The final round is its measure with the short one.
- **The comparison of the schemas has 105 runs a side**, and five of them are the largest model's. It can tell 98 % from 90 %, and not from 95 %.
- **Rule 6 rests on 30 runs of each model on each side.** The mean of 30 such runs moves by about a second from one recording to the next, and only 10 pairs of each model are known to have run side by side. So the rule says "not slower" for the smallest model, and no more. The ranges [above](#until-a-valid-screen) say how far each figure can be trusted.
- **The Express figures for our screens are an estimate.**
- **The held-back requests were recorded once.** They are open now. A next change of the instructions needs new ones to hold back.
- **The Express figures are of the first evaluation**, when a model wrote the messages around a screen as well.
