# Conformance: every upstream suite, and who runs it

Both standards ship their tests as data. We run them as they are, from the [vendored copy](../../../spec/vendor/README.md).
This page lists every suite, how to run a case, and what each gate must print. [`PROFILE.md`](PROFILE.md) says why a case is left out.

| File | What it is | Who writes it |
|---|---|---|
| [`profile.json`](profile.json) | What we do with each feature and suite | People |
| [`conformance.json`](conformance.json) | The answer for every case on every side | `node scripts/agent-ui-profile.mjs --write` |
| [`scripts/agent-ui-profile.mjs`](../../../scripts/agent-ui-profile.mjs) | The check, the writer, and the lookup for JavaScript harnesses | People |

`node --test scripts/agent-ui-profile.test.mjs` fails when an upstream case has no answer, or when a generated file is out of date.

## Sides

| Side | What runs there |
|---|---|
| engine | `@getforma/a2ui` without a browser |
| renderer | `@getforma/a2ui` drawing in a real browser |
| validator | `forma-a2ui`, the Rust crate: catalog loader, validator, and the decoder for what a page sends |
| reader | `@getforma/ag-ui` |
| producer | `forma-ag-ui`, the Rust crate |
| none | Upstream's own SDK interfaces. No harness loads these suites |

## What each gate must print

<!-- generated: gates -->
| Gate | Side | Run and pass | Later | Declined | All |
|---|---|---|---|---|---|
| G1 (FORMA-474) | reader | 273 | 7 | 7 | 287 |
| G1 (FORMA-474) | producer | 219 | 0 | 0 | 219 |
| G2 (FORMA-485) | engine | 691 | 128 | 267 | 1086 |
| G2 (FORMA-485) | validator | 407 | 123 | 98 | 628 |
| adapter (FORMA-498) | renderer | 43 | 1 | 20 | 64 |
| catalogs (FORMA-503) | validator | 13 | 0 | 15 | 28 |
<!-- end: gates -->

A gate also needs 0 failed, 0 unexplained and no pending case in its own suites. `conformance.json` names the gate of each suite.
The validator has two gates, because catalog agreement (FORMA-503) is built after G2.
G1 counts the event streams and the schema documents together. The [AG-UI table](#ag-ui-suites) has them apart. It has a half for each language, and each prints its row:

| Half | Command |
|---|---|
| reader | `(cd packages/ag-ui && npx vitest run tests/conformance/gate.test.ts)` |
| producer | `cargo test -p forma-ag-ui --test gate` |

Each half runs every case itself, reads the folders of upstream as well as the profile, and compares its counts with the table above. A failed case, one that did not run, one that upstream has and the profile does not, and any entry in a pending list each stop it, and a test plants one of each. The reader's half prints apart the passes that check little. It also reads all 68 streams as a newer producer would send them, with unknown events, unknown members and the members that the draft of 1.1 adds, and each must end as it does without them.

G2 counts the suites of the engine and of the validator, each as its own half:

| Half | Command | What it prints |
|---|---|---|
| engine | `(cd packages/a2ui && npx vitest run tests/conformance/gate.test.ts)` | The engine's row, by suite and in sum |
| validator | `cargo test -p forma-a2ui --test conformance` | The validator's row, by suite and in sum |

What stops either half:

| What | Note |
|---|---|
| A case that failed or did not run | |
| A case in an upstream file that the profile does not answer, or a case of the profile that no file holds | Also two cases with one name |
| A suite file in upstream's folders that the profile does not list, or a listed one that is not there | Also a suite that only another side runs |
| An entry of the pending list for a suite of G2 | The key of FORMA-503 is for its own gate and does not count here |
| A count that differs from the table above | |
| A pass that checks little and is not in `weak.json`, or an entry there that is no such pass | |

A test of each half plants each of these and expects the gate to stop.

**Passes that check little.** A pass checks little when the case refuses nothing, and all it expects is that what was sent is there. `checksLittle` in the engine's harness and `checks_little` in the validator's read that from the case. An expected `null` stands for a key that is gone, so it is a real check. `weak.json` beside each harness names these passes, so no case joins or leaves them unnoticed. The validator does not compare a surface's `sendDataModel` and `metadata`, so there they are no check.

**The harness has to look.** Each half runs every other pass a second time with its expectation changed: every value under a member `expect...`, and `valid`, and the components that must be valid change places with those that must not. An expected category becomes another known one, so the case fails on the comparison and not on a word the harness cannot read. Each such case has to fail, so a case that nothing checks is found. A single check that stops looking may not be: everything the case expects is changed at once, and another check can still fail it. The tests of the harness give the checks of errors, surfaces and catalogs one wrong value at a time: `harness.test.ts` for the engine, and `surfaces.rs` for the validator. The three timing cases expect a ratio and no value, so they are not changed.

**A newer peer.** Each half sends the messages of its passing cases twice, plain and decorated. The places are written in the test, not read from our tables.

| Added to a message | [`PROFILE.md`](PROFILE.md) says | With Forma's default | With upstream's permissive settings | Strict, and our own server |
|---|---|---|---|---|
| An unknown extension in `metadata`, and a later version of one of ours | Kept and ignored | Same result | Same result | Same result |
| An unknown property on the message or its body | Ignored with a warning | Same result | Same result | Refused |
| A message of an unknown kind beside it | Ignored with a warning | Same result | Refused | Refused |
| A key beside `extensions` in `metadata` | Refused | Refused | Refused | Refused |
| A setting the catalog does not give a component | Refused | Refused | Refused, for a component the catalog has | Refused |
| `"version": "1.1"` | Refused: any version but `1.0` ([`BRIDGE.md`](BRIDGE.md), section 6) | Refused | Refused | Refused |

A newer 1.x peer therefore still works when it adds kinds and properties and goes on to say `1.0`. The validator has no permissive settings. Its half also reads what a page sends:

| From a page | Result |
|---|---|
| An unknown extension in an action's `metadata` | Read, and kept |
| An unknown property on the message or on an action, an unknown kind, another version, a key beside `extensions` | Refused, as the published schema asks |
| Capabilities with an entry for a later version, or an unknown key beside the version entries | The same capabilities |
| An unknown property in the entry for `1.0` | `read_renderer_capabilities` refuses it, as upstream's reader does. `ServedCatalogs::agree` still agrees on the same catalogs |

The adapter gate is `npx playwright test conformance.spec.ts` in `packages/a2ui`, after `npm run build`. It draws in a real browser, so each case is a test of its own, and a last test compares the counts with the table above.

| What stops it | Note |
|---|---|
| A case that fails | There is no pending list and no time that a case may wait |
| A case with one value of its expectation changed that still passes | Each case runs again for one value of every kind that it expects, such as the label of a control after the second turn. It has to fail because the value was compared |
| A case that upstream's file has and the profile does not, or the other way round | |
| A count that differs from the table | |
| A pass that checks little and is not in `weak-renderer.json`, or an entry there that is no such pass | For a renderer a pass checks little when the case only sends, and expects to see nothing but values that stand in the components as they were sent. There is one: `multi_catalog_mixed_surface_rendering` |

## Gate G6

G6 (FORMA-515, FORMA-602) is no suite of upstream either. It asks whether the screens that a model draws with the kit are valid and show what was asked for, and it is answered on recorded answers: [`evals/agent-ui`](../../../evals/agent-ui/README.md) has the forty requests, what each is owed, the method and every count.

```
cargo test -p forma-a2ui --features agent,ssr --test agent_evals
```

It runs with the crate's tests, with no model, no key and no network, in about three seconds.

| Rule | Bar | The recording of 2026-12-25, 200 runs |
|---|---|---|
| An answer that the checks refuse reaches a page | Never | None |
| The first answer is valid | At least 95 % | 197 (98.5 %) |
| An answer is valid after at most two repairs | At least 98 % | 200 (100 %) |
| A person finds everything that the request is owed | At least 90 % | 199 (99.5 %) |
| A request that no run serves | None | None |
| The mean time until a valid screen, for each model | Not longer than before the change by more than a tenth | 6 %, 19 % and 25 % shorter over 30 pairs of runs for each model. 3 %, 14 % and 21 % over the 10 of them that ran side by side. For the smallest model that is no gain: it is not slower |

The gate was passed on 2026-12-25 with the kit of FORMA-602, which is the one that ships and in which a model writes the components and the data of a surface and the kit writes the messages around them ([ARCHITECTURE.md](ARCHITECTURE.md), D58). A press counts when a page opens its address, and [`addresses.json`](../../../evals/agent-ui/addresses.json) holds the evaluation and the page to the same answer.

The test also fails when what a model is told has changed since the recording, and says how to record again. It sends the same answers through `ModelKit::stream` in random pieces, which have to end in the same surface.

**Two catalogs in one screen (FORMA-605)** have a round of their own beside the gate: ten more requests for the Basic Catalog with Forma Data, and the first five rules of the bar on 100 runs. All 100 first answers are valid, and 92 show what their request is owed, or 89 by a stricter reading of one request ([ARCHITECTURE.md](ARCHITECTURE.md), D59). `cargo test -p forma-a2ui --features agent,ssr --test agent_evals_data` plays it. The recording of the gate stays as it is.

## Gate G5

G5 (FORMA-513) is no suite of upstream. It asks whether a surface is the same from the server and from the browser, and runs `packages/a2ui/e2e/server-parity.spec.ts`:

```
(cd packages/a2ui && npx playwright test server-parity.spec.ts)
```

`forma-a2ui` writes the HTML, with views that are compiled as a build compiles them, and a browser reads it: Chromium on every pull request, and Firefox and WebKit by `npm run test:engines` ("Three engines" below says what is compared in which). `npm run check` runs it in the job `check` of CI, which has Rust and a browser, with the other browser tests of the package. It takes a little over a minute on an Apple M-series, and less than one more to build the example of the crate first.

| Comparison | What is held against what |
|---|---|
| The same HTML | The HTML as the browser parses it, against the tree that the page describes at the moment it takes over, node by node. Only a label that is not ASCII may be missing, with the attributes that come with it. And the paint beside it, against the surface that the server was given |
| Taken over | No surface is refused, no node goes or moves, and each write has a rule that explains it |
| The same afterwards | The page a moment later against a page that only mounted: every element with its attributes, its texts, the state of a field, its place and its size, and what Chrome tells a screen reader. A picture without an address gets one size on both, see below |

Each must find no difference:

| Surfaces | All | Written by the server | The same HTML | Taken over | The same afterwards |
|---|---|---|---|---|---|
| The gallery | 154 | 151 | 151 | 151 | 151 |
| Upstream's examples | 43 | 43 | 43 | 43 | 43 |
| Upstream's cases for a renderer, after each step | 37 | 29 | 29 | 29 | 29 |
| The catalogs of an application | 16 | 16 | 16 | 16 | 16 |
| The gallery of Forma Data | 33 | 33 | 33 | 33 | 33 |
| Texts with Markdown, in a Column and in a Button | 183 | 183 | 183 | 183 | 183 |
| Fields that a rule asks something of | 38 | 38 | 38 | 38 | 38 |
| What random surfaces found, made small | 15 | 15 | 15 | 15 | 15 |
| Random surfaces | 240 | 240 | 240 | 240 | 240 |
| All | 759 | 748 | 748 | 748 | 748 |

- The page of the gate starts with what reads a pattern loaded, as a page does that asks for it before it takes over ([SSR.md](SSR.md) section 4.2). The gate is about what the two sides draw, and `packages/a2ui/e2e/pattern-file.spec.ts` holds a page that waits for the file.
- **Texts with Markdown** (FORMA-622) are the 183 texts of `spec/agent-ui/corpus/markdown/cases.json`, which hold the page's reader and the server's to one tree. Each stands on a surface three times: as it is sent, in a Button, where a block is its words, and as a value of the data. The server writes a heading as an `h2`, and the page takes each element and each text over and writes nothing: of the 549 Texts of this group none has a write.
- The server writes only a surface that is whole. The others are surfaces that are still arriving, or that need a catalog, a component or a function that is not there. A component that nobody refers to is in none of the HTML, on either side (FORMA-603).
- **Fields that a rule asks something of** (FORMA-681) are each kind of field with a rule that fails or holds, for an empty value and for one that the data has, in rows, in a closed dialog and in another language, and a field of an application's own. A test reads the sentence under each with scripts off, and that the page writes none over it, but where a rule or the value itself is late.
- **Random surfaces** are made from the documents of three catalogs, with bindings, templates with and without keys, checks, calls in calls, states, choices, and texts in several scripts and with markup in them. The number of one is its seed. Each run takes the first 240. `FORMA_PARITY=1000` takes a thousand, or any other number. A surface with a difference is made as small as it goes before it is reported.
- **The comparisons can fail.** A test puts faults into the HTML and into the page: an attribute more, less or other, a text, a marker, an order, a key, a node, or what stands in a field. The first comparison finds 710, the second 763 and the third 221, and none is missed. Each judges as it does for the gate. Core keeps three kinds by its contract, so the second cannot find them: an attribute that the page does not describe and rows in another order are found by the third, and rows without a key by the first.
- **Only the first comparison sees a wrong attribute that the page puts right**, such as an `aria-description`: core does not compare what the page does not describe. Until the page takes over, and with scripts off, a person is told the wrong thing. So the first comparison does not take what the page writes later for a reason, and a second test holds it to every attribute of every surface that somebody wrote: less, other, or one more, 45,404 faults in all.
- A Button in a Button is the one arrangement that is refused on purpose: the parser takes the two apart ([SSR.md](SSR.md) section 2). The page then draws the surface itself, and a test holds that.

**What a server leaves out** is a list in `packages/a2ui/e2e/support/parity/rules.ts`. Each entry has its reason and the section that decides it, and each is used by a surface above. Nothing else may differ.

| Left out | Decided by |
|---|---|
| What a late function gives, and the sentence of a check rule that reaches one | [SSR.md](SSR.md) section 3 |
| The place of the sentence under a field whose own value is late: the field counts as empty until the page has the value, and then the sentence is said in the line of an error | [SSR.md](SSR.md) section 3, D89 in [ARCHITECTURE.md](ARCHITECTURE.md) |
| A value that only the page works out (`inPage`) | [DEFINITION.md](DEFINITION.md) sections 8 and 9 |
| The mark on every option but the first that the data chooses, where one can be chosen. The server marks each, so a browser shows the last one until the page takes over, and with scripts off | [DEFINITION.md](DEFINITION.md) section 9, ChoicePicker |
| What only a page knows, such as whether a picture is there, and the words of the package | [SSR.md](SSR.md) section 2 |
| An address of media that browsers read in more than one way, and the text node of an empty text | D50 in [ARCHITECTURE.md](ARCHITECTURE.md) |
| Of `@accessibility`: a label that is not ASCII, the label as the `alt` of a picture, words that are joined, and what the page takes away | [SSR.md](SSR.md) section 2, D46 |
| A `weight` that a browser writes another way | [SSR.md](SSR.md) section 2 |
| A component without a view | [SSR.md](SSR.md) section 2 |
| Line ends other than a line feed, and the character 0 | [parity-rules.md](../../parity-rules.md), rule 1 |
| For a screen reader, a space beside a marker: Chrome leaves out a space that stands after a comment. No component of the Basic Catalog has one there | [parity-rules.md](../../parity-rules.md), the marker vocabulary |

**A picture without an address** has no size of its own. What Chrome draws in its place hangs on how the element came to be, in any page: it makes no room for words that come later than the picture, as the `alt` that the page works out does ([DEFINITION.md](DEFINITION.md) section 8), and it makes room for its sign of a broken picture when the element was in another document before, as one in a row that core copies from a template. So the third comparison gives such a picture a size, and everything around it is held to that. A test says when Chrome no longer needs it.

**What came late, by component**, in all surfaces above but the random ones. "Without a write" are those in which the page wrote nothing when it took over, but for the place of an empty text, which nobody sees.

| Component | All | Without a write | What the page wrote in the others |
|---|---|---|---|
| Amount | 2 | 1 | an element |
| AudioPlayer | 12 | 0 | `aria-labelledby`, `data-state`, `hidden`, `lang`, `src`, a text |
| Button | 286 | 279 | `aria-describedby`, `aria-description`, a text |
| Card | 127 | 127 | Nothing |
| CheckBox | 23 | 20 | `aria-describedby`, `aria-description`, `aria-invalid`, a text |
| ChoicePicker | 30 | 0 | `aria-describedby`, `aria-description`, `aria-invalid`, `aria-label`, `aria-labelledby`, `checked`, `id`, a text |
| Column | 370 | 370 | Nothing |
| DateTimeInput | 19 | 1 | `aria-describedby`, `aria-description`, `aria-invalid`, `max`, `min`, `value`, a text |
| Divider | 26 | 26 | Nothing |
| Entry | 2 | 1 | a text |
| Figure | 26 | 0 | `data-direction`, `data-tone`, `dir`, `lang`, a text |
| Icon | 132 | 130 | `aria-hidden`, `d` |
| Image | 57 | 1 | `alt`, `data-state`, `src` |
| Level | 1 | 0 | `step` |
| List | 20 | 20 | Nothing |
| Modal | 15 | 8 | `role`, `tabindex` |
| Panels | 2 | 2 | Nothing |
| PeriodPicker | 1 | 1 | Nothing |
| Photo | 2 | 1 | `alt` |
| Player | 1 | 1 | Nothing |
| Popup | 1 | 1 | Nothing |
| Question | 3 | 2 | `value`, a text |
| Reference | 1 | 1 | Nothing |
| Row | 179 | 179 | Nothing |
| Sections | 1 | 1 | Nothing |
| Sheet | 2 | 1 | `hidden` |
| Slider | 16 | 0 | `aria-describedby`, `aria-description`, `aria-invalid`, `aria-valuetext`, `data-empty`, `step`, a text |
| SummaryTable | 1 | 1 | Nothing |
| Table | 19 | 0 | `hidden`, `lang`, a text |
| Tabs | 10 | 0 | `aria-controls`, `aria-labelledby`, `id` |
| Text | 1155 | 1119 | a text |
| TextField | 62 | 53 | `aria-describedby`, `aria-description`, `aria-invalid`, `value`, a text |
| Trend | 1 | 0 | an element |
| Video | 11 | 1 | `data-state`, `hidden`, `lang`, `poster`, `src`, a text |

**What a person sees.** The gallery and upstream's examples are 194 screens that the server writes. With scripts off each is there, and 154 have all their words. When the page takes over, nothing moves in 174 of them, by the count of layout shift that Chrome keeps, on macOS. The others:

| Screen | Layout shift | Why |
|---|---|---|
| `example-advanced-form-validator` | 0.0068 | a late value; a value that only the page works out |
| `example-live-invitation-builder` | 0.0032 | a value that only the page works out; a late value; what only a page knows, and the words of the package |
| `example-account-balance` | 0.0018 | a late value |
| `example-product-card` | 0.0012 | a late value; what only a page knows, and the words of the package |
| `example-track-list` | 0.0011 | a late value; what only a page knows, and the words of the package |
| `example-stats-card` | 0.0009 | a late value |
| `choice-picker-invalid` | 0.0009 | a value that only the page works out |
| `accessibility-choice-picker-wrong` | 0.0009 | a value that only the page works out; words that are joined, and an attribute that is taken away |
| `example-purchase-complete` | 0.0007 | a late value; what only a page knows, and the words of the package |
| `example-calendar-day` | 0.0007 | a late value |
| `example-coffee-order` | 0.0007 | a late value |
| `example-step-counter` | 0.0003 | a late value |
| `example-user-profile` | 0.0001 | a late value; what only a page knows, and the words of the package |
| `example-weather-current` | 0.0001 | a late value |
| `choice-picker-invalid-chips` | 0.0001 | a value that only the page works out |
| `example-flight-status` | 0.0001 | a late value |
| `example-task-card` | under 0.0001 | a value that only the page works out |
| `example-workout-summary` | under 0.0001 | a late value |
| `booking-open` | under 0.0001 | a value that only the page works out; what only a page knows, and the words of the package |
| `image-failed` | under 0.0001 | what only a page knows, and the words of the package; a value that only the page works out |

## Three engines

Every browser test of the agent UI runs in Chromium, Firefox and WebKit (FORMA-534, FORMA-618). Before, all of them ran in Chromium only.

| Command | Runs |
|---|---|
| `npm run test:engines -w packages/a2ui -w packages/a2ui-data` | Every browser test of the two packages, in the three engines |
| `FORMA_BROWSER=webkit node --test e2e/agent-ui/served.test.mjs` | The served example behind `forma-server`, with its policy and Trusted Types. `chromium` is the default, `firefox` the third. `examples.test.mjs`, `starter.test.mjs` and `guides.test.mjs` beside it take the same variable. `npm run check` runs the four in Chromium, in the job `check-agent-ui-apps` of CI |
| `npm run test:browser -w packages/a2ui -w packages/a2ui-data` | Chromium alone. `npm run check` runs it, in the job `check-agent-ui-pages` of CI |
| `npm run test:engines:differ -w packages/a2ui` | In Firefox and WebKit, the files that say "yes" below |

A pull request runs everything in Chromium. Beside that the job `agent-ui-engines` runs, in Firefox and in WebKit, what can differ between engines: the files that say "yes", which are the takeover, the focus and the keyboard, dialogs, dates and numbers, text in fields, media, streams, the policy and the look from right to left. It runs on macOS, where WebKit is the engine of Safari. `scripts/agent-ui-engines.test.mjs` holds this table to the files that are there and to the job.

| File | Every pull request, in Firefox and WebKit | About | Tests that end early in Firefox |
|---|---|---|---|
| `packages/a2ui/e2e/accessibility.spec.ts` | no | What a person hears and reaches with a keyboard | 13 |
| `packages/a2ui/e2e/actions.spec.ts` | no | An action and the gesture that it came from |  |
| `packages/a2ui/e2e/adoption.spec.ts` | yes | The takeover of what a server drew, and what a person did before it | 1 |
| `packages/a2ui/e2e/adoption-gallery.spec.ts` | yes | Every surface of the gallery is taken over |  |
| `packages/a2ui/e2e/announce.spec.ts` | no | What a person hears of an agent that goes on working | 5 |
| `packages/a2ui/e2e/approval.spec.ts` | yes | The form for a question of the agent | 1 |
| `packages/a2ui/e2e/ask-person.spec.ts` | yes | `askPerson`: the forms as a file that comes at once, late and not at all, and a page that is never asked |  |
| `packages/a2ui/e2e/bounds.spec.ts` | no | What a row of a template multiplies | 1 |
| `packages/a2ui/e2e/budgets.spec.ts` | no | What one change writes, and what many leave in memory ([BUDGETS.md](BUDGETS.md)) | 10 |
| `packages/a2ui/e2e/button.spec.ts` | yes | Button | 1 |
| `packages/a2ui/e2e/check-box.spec.ts` | yes | CheckBox | 1 |
| `packages/a2ui/e2e/choice-picker.spec.ts` | yes | ChoicePicker | 1 |
| `packages/a2ui/e2e/conformance.spec.ts` | no | Upstream's cases for a renderer (gate G3) | 16 |
| `packages/a2ui/e2e/controls.spec.ts` | yes | Controls of an own catalog, and an agent that sends meanwhile | 5 |
| `packages/a2ui/e2e/conversation-pattern.spec.ts` | yes | A page that arrives drawn and holds its conversation with one call |  |
| `packages/a2ui/e2e/date-time-input.spec.ts` | yes | DateTimeInput, in the browser's own control |  |
| `packages/a2ui/e2e/drawn-again.spec.ts` | yes | Why a page did not keep what a server drew, as a build for development says it, and the time zone that a page takes from the server |  |
| `packages/a2ui/e2e/entered.spec.ts` | yes | What a person enters while the agent answers, or while the page waits for its screen |  |
| `packages/a2ui/e2e/fallbacks.spec.ts` | no | What stands in for a component, and the words of the package |  |
| `packages/a2ui/e2e/field-rules.spec.ts` | yes | When a rule that failed is held against the person, in the five fields of the Basic Catalog | 1 |
| `packages/a2ui/e2e/first-paint.spec.ts` | no | The first paint |  |
| `packages/a2ui/e2e/focus.spec.ts` | yes | What a person was doing when something else changes |  |
| `packages/a2ui/e2e/gallery.spec.ts` | no | Every component in each state, with the stylesheet |  |
| `packages/a2ui/e2e/hidden-tab.spec.ts` | no | The reader in a tab that nobody sees | 1 |
| `packages/a2ui/e2e/icon.spec.ts` | no | Icon | 12 |
| `packages/a2ui/e2e/inspector.spec.ts` | no | The inspector | 3 |
| `packages/a2ui/e2e/inspector-drawn.spec.ts` | no | The inspector beside a page that a server drew |  |
| `packages/a2ui/e2e/kernel.spec.ts` | no | The renderer's core, by what the DOM was asked to do |  |
| `packages/a2ui/e2e/language.spec.ts` | yes | A page in another language, from right to left: no English word in what is seen and in what is read out |  |
| `packages/a2ui/e2e/layout.spec.ts` | yes | Row, Column, List and Card around what a person is doing |  |
| `packages/a2ui/e2e/list-action.spec.ts` | no | A press in a row of a list |  |
| `packages/a2ui/e2e/list-keys.spec.ts` | yes | A reorder, and a person in a row that moves | 1 |
| `packages/a2ui/e2e/listen.spec.ts` | no | The page of [A11Y-CHECK.md](A11Y-CHECK.md) | 1 |
| `packages/a2ui/e2e/media.spec.ts` | yes | Image, Video and AudioPlayer: what is asked for, seen and heard | 3 |
| `packages/a2ui/e2e/modal.spec.ts` | yes | The dialog of a surface | 4 |
| `packages/a2ui/e2e/page-tools.spec.ts` | yes | What runs the tools of a page, a file that comes fast, slow and not at all. An engine may keep an import that failed, and the test takes either |  |
| `packages/a2ui/e2e/pattern-file.spec.ts` | yes | What reads a pattern, a file that comes fast, slow and not at all |  |
| `packages/a2ui/e2e/policy.spec.ts` | yes | AS-9: nothing that the policy of forma-server refuses |  |
| `packages/a2ui/e2e/print.spec.ts` | yes | A surface on paper: dark on white, whole, and nothing that can only be pressed |  |
| `packages/a2ui/e2e/repaint-focus.spec.ts` | yes | Where a person is after the agent painted the surface again |  |
| `packages/a2ui/e2e/rich-text.spec.ts` | no | Text with its Markdown drawn |  |
| `packages/a2ui/e2e/rules.spec.ts` | no | What an agent may send at any moment |  |
| `packages/a2ui/e2e/second-tab.spec.ts` | yes | A page that is sent its thread again, and a person who is typing in it. The test page of `forma-a2ui` is held to the same steps |  |
| `packages/a2ui/e2e/server-parity.spec.ts` | no | Gate G5: the same surface from the server and from the browser | 2 |
| `packages/a2ui/e2e/signed-out.spec.ts` | yes | What a person reads when the sign-in has ended: a 401, a redirect that the browser follows to a page, and one to another origin, which it does not follow. And a route of the agent that has moved |  |
| `packages/a2ui/e2e/slider.spec.ts` | yes | Slider | 1 |
| `packages/a2ui/e2e/streaming.spec.ts` | yes | What a person sees while a surface arrives |  |
| `packages/a2ui/e2e/style.spec.ts` | yes | The stylesheet: what it promises a page, also from right to left |  |
| `packages/a2ui/e2e/surfaces.spec.ts` | no | More than one surface on a page |  |
| `packages/a2ui/e2e/tabs.spec.ts` | yes | Tabs |  |
| `packages/a2ui/e2e/teardown.spec.ts` | no | A surface that goes takes everything with it | 7 |
| `packages/a2ui/e2e/testing.spec.ts` | no | The testing kits in a browser, as an application uses them |  |
| `packages/a2ui/e2e/text-field.spec.ts` | yes | TextField, and an agent that sends meanwhile | 3 |
| `packages/a2ui/e2e/two-catalogs.spec.ts` | no | A screen that a model drew with two catalogs, from its first HTML to a press that sorts |  |
| `packages/a2ui/e2e/walker.spec.ts` | no | What the walker draws for a server's components |  |
| `packages/a2ui/e2e/working.spec.ts` | yes | The sign that a request of the page is on its way, and a browser without a network |  |
| `packages/a2ui-data/e2e/table.spec.ts` | yes | Table and Figure of Forma Data | |
| `e2e/agent-ui/served.test.mjs` | yes | The application that `forma-server` answers, under its policy | |
| `e2e/agent-ui/examples.test.mjs` | yes, six of its tests | The two applications of `examples/agent-ui` | |
| `e2e/agent-ui/starter.test.mjs` | no | The starter, as a person takes it | |
| `e2e/agent-ui/guides.test.mjs` | no | The guides, as a newcomer does them | |

Measured on an Apple M-series, two tests at once (2026-12-26):

| What | Chromium | Firefox | WebKit |
|---|---|---|---|
| All of `packages/a2ui` | 5.5 min, with the tests of the development build | 8.5 min | 7 to 11 min |
| The files that say "yes" | | 3.0 min | 2.1 min |
| `packages/a2ui-data` | 8 s | 35 s | 13 s |
| The served example, without the server's own tests | 28 s | 52 s | 44 s |
| The first three steps of tests in the job `agent-ui-engines` together | | 4.1 min | 3.0 min |

How many tests there are, `npx playwright test --list` says in the folder of a package.

### A test that does not run to its end

A test ends early in Firefox and WebKit, and counts as skipped, where it needs something that only Chromium gives a test. The last column above counts them for Firefox. In WebKit three more end early, for the last two rows here.

| Why | Where | In |
|---|---|---|
| It asks Chrome's own protocol: what a screen reader is told, an input method in the middle of a word, a collection of memory now, a slower processor. `chromeSession` in `e2e/support/engine.ts` is the one place | Every file with a number above, but for the next four rows | Firefox, WebKit |
| It holds numbers that were measured in Chromium: writes, which are the same in every engine, and memory, which only Chrome's protocol gives | `budgets.spec.ts` | Firefox, WebKit |
| It starts a Chrome of its own, because only Chrome's protocol opens a tab behind another one | `hidden-tab.spec.ts` | Firefox, WebKit |
| It holds Chrome to its own way with a picture without an address, and it reads the count of what moves on a page, which only Chromium keeps | `server-parity.spec.ts`, two tests | Firefox, WebKit |
| WebKit has no forced palette: a test can say that the person has one, and nothing is painted with it | `style.spec.ts` > "in a forced palette the new parts keep their edges and their words, and lose only the drawn sign" | WebKit |
| The keys of a player are the browser's own: in WebKit Space on the player does nothing | `media.spec.ts` > "is played and stopped from the keyboard", for Video and AudioPlayer | WebKit |

### The applications, in Firefox and WebKit

The starter, the two examples and the guides pass in all three engines, every test of them (FORMA-683). `e2e/agent-ui/engine.mjs` starts the browser for the four files, and has what the engines do each in their own way there: the key that goes to every control, how a day is typed, and a line that WebKit writes for a debug build of a server. No test of them is skipped in any engine.

Measured on an Apple M-series, each file by itself, with what it builds first (2027-01-02):

| File | Firefox | WebKit |
|---|---|---|
| `examples.test.mjs` | 148 s, with a first build of both servers | 104 s |
| Its six tests that the job runs | 28 s, and some 20 s more with that build | 30 s |
| `starter.test.mjs` | 79 s | 62 s |
| `guides.test.mjs` | 81 s | 86 s |
| `served.test.mjs`, with the server's own tests | 69 s | 63 s |

GitHub's machines take up to two and a half times as long. On 2027-01-02, before it had the tests of the examples, the job took 9.8 minutes there in Firefox, the middle of eight runs, and 11.5 at the most, and the aim is 12. The whole of the examples and the starter does not fit: that would be 5 to 9 minutes more. The six tests are expected to take about 80 seconds, which is an estimate until they have run there: then Firefox takes about 11 minutes in the middle, and about 13 in the slowest runs. The job runs the six tests of the examples where an engine could differ: a form by keyboard alone, a question and a half filled form after a reload and after Back, and the three on a telephone.

| Left out of the job | Why |
|---|---|
| `examples.test.mjs`, the other tests | They hold what the server answers, and what the page makes of a run, a lost response and a second tab. `served.test.mjs`, `conversation-pattern.spec.ts`, `second-tab.spec.ts` and `streaming.spec.ts` hold the part of the page in both engines, and `date-time-input.spec.ts` a day in another language and another time zone |
| `examples.test.mjs`, the two tests with a model, and the one of Clippy | They build the servers again, and ask what the model is told and what a compiler says |
| `starter.test.mjs` | It packs, installs and builds an application first. What a browser does in it is a field, two sliders and a button by keyboard, and a row on a small screen. The keyboard and the small screens of the examples, `slider.spec.ts` and `text-field.spec.ts` hold those |
| `guides.test.mjs` | It runs the commands of the guides and builds after each change. The page is the starter's |

`approval.test.mjs`, `browser.test.mjs` and `streaming.test.mjs` in the same folder start Chromium alone.

### What is compared where

| Claim | Chromium | Firefox | WebKit |
|---|---|---|---|
| G5, the same HTML, and taken over with no node gone and each write explained | All 515 surfaces | All 515 | All 515 |
| G5, the same afterwards: every element with its attributes, its texts, the state of a field, its place and its size | All 515 | All 515 | All 515 |
| G5, the same afterwards: what a screen reader is told | Yes | No: only Chrome says it to a test | No |
| G5, what moves when the page takes over | Yes | No: only Chromium keeps that count | No |
| G5, the faults that are put in and found | 710, 762 and 221 | The same numbers, without another name for a reader | 710, 762 and 222, also without it |
| The policy of `forma-server`: nothing refused, and no Trusted Types policy made by the packages | Yes | Yes | Yes |
| Upstream's cases for a renderer (G3) | All | All but the 8 that ask what a screen reader is told, and their 8 counterparts | The same |

- A picture without an address gets one size on both sides of the third comparison in every engine (above). In Firefox and WebKit a picture whose address failed gets it too, and so does a picture of an own component, which says nothing of whether it is there: where its place is as large as what is in it, such a picture is as large as its description was at that moment, and the server's document has none yet. Without that, 1 of the 240 random surfaces differed in Firefox and 2 in WebKit, each by a few pixels around such a picture. In Chromium those are compared as they are.
- WebKit has no `overflow-clip-margin`. It keeps the word in the text of the style attribute that a server wrote, and leaves it out of what a page sets: the same box, written in two ways, and no difference for the third comparison.
- All three engines enforce Trusted Types and tell a page of each refusal. The collector of `policy.spec.ts` and of `served.test.mjs` is the browser's own event, and each has a test that makes it speak.

### What differs between the engines

Each of these is what a browser does by itself. None is worked around, and each is in a test, in the line that says so.

| In | What a person has | Why |
|---|---|---|
| WebKit on macOS | A button, a box, a radio button or a slider that is pressed with the mouse has no focus, and the Tab key goes to fields only. With "Press Tab to highlight each item" it goes to every control, and so does Option with Tab, which is what the tests press | A setting of the system |
| WebKit | A slider that a finger moved sends `input` and no `change`, and has no focus. So the Slider of the Basic Catalog is judged when the finger lifts. An own component that waits for the `change` hears nothing. Seen in Playwright's build, and not tried on a telephone | Its own slider |
| WebKit | From the last radio button of a group the arrow key does not go on to the first | Its own way with a group |
| WebKit | After two digits a date stays in its part: the right arrow goes on. An empty date shows today's date in grey. The sentence about a limit names the day as the attribute has it: "Value must be less than or equal to 2025-12-31" | Its own control and its own sentences |
| WebKit | What a component draws outside the box of its surface, such as the ring of the focus, is cut at the edge of the box. With `basic.css` the box has 16 pixels of room, and nothing is cut | No `overflow-clip-margin` |
| WebKit | A picture that did not load has the browser's own mark in its middle, over the circle of the stylesheet, and its box is eight pixels off three to two | Its own drawing of a broken picture, and its count of the room around the words |
| WebKit | One step of undo takes back what was pasted and what was taken out after it | Its own steps |
| WebKit | A player without a sound is no stop for the Tab key | Its own player |
| WebKit | Under a policy that lets no element have a style attribute, the console says that a part of its own `<select>` was refused. The inspector has one. A page of `forma-server` allows such attributes | It holds its own control to the page's policy |
| WebKit | A component of an own catalog whose view gives thousands of radio buttons a `name` is slow to build: one with 10,000 of them takes 4.2 seconds, where Chromium takes 1.3 and Firefox 0.5. One with 1,000 takes 0.09, as in the others. The ChoicePicker of the Basic Catalog takes as long as in the others: "A radio button with a name, outside the document" below | Outside a document it looks at every node around such a button, each time the button or something that holds it is put into something else. A view puts its own list together with the names that it gives |
| WebKit | Once the browser has shown its own message about a field, as it does for a form that is sent with a wrong value, a group of thousands of radio buttons is slow in every page after that: 1,000 take a second, 2,000 nine, and 3,000 half a minute, in a plain page. Chromium and Firefox take 1 to 4 ms. "A group of radio buttons after WebKit's own message" below | Its own, and not worked around: how the buttons come into the group makes no difference. `bounds.spec.ts` has a browser of its own for it |
| Firefox | A year says nothing before its fourth digit: until then the date is the one before | Its own control |
| Firefox | Before the page has taken over, an arrow key moves a served slider without steps by a whole number. Afterwards by a hundredth of its range, as in the others | Its own step for such a slider |
| Firefox | In a forced palette a colour that is mixed from the palette's text and page stays the mix. Chromium paints the text colour | Its own rule for system colours |
| Firefox | From the last field of a page the Tab key leaves the page. The field is not left by that, so what is wrong with it is not said at that moment | Where its Tab key goes |
| Firefox, WebKit | A page is not told that a field with the focus was taken off it, so a page that moves the focus when it hears of the loss moves nothing. The person is in the field that came again | Only Chromium sends that event |
| All | A dark page has the browser's own colours where the stylesheet names none: `#121212`, `#1c1b22` and `#1e1e1e` | System colours |

What was a fault of ours, and is repaired with FORMA-534, is in the CHANGELOG of `@getforma/a2ui`: four in Firefox and four in WebKit.

### A radio button with a name, outside the document

The largest list that the bounds allow took 44 to 48 seconds to draw in WebKit, where Chromium took 1 and Firefox 3 (FORMA-630). The page's own work was 0.4 seconds of that. The rest was this: for a radio button that has a `name` and is in no document, WebKit looks at every node of the tree around it, each time the button or something that holds it is put into something else. In a document it does not, and neither does it for a check box or for a button without a name. A drawing is built from the leaves up and goes into the document last: an option into its list, the list into its choice, the choice into its row, and so on. So every level looked at every button again, with all that stood beside it by then.

A plain page with no library shows it. Radio buttons, each in a `label`, are put one by one into a list that is in no document, the list into three boxes inside each other, and the outermost box into the document. Milliseconds for all of it, the middle of three runs on an Apple M-series (2026-12-26):

| Buttons | Chromium | Firefox | WebKit |
|---|---|---|---|
| 2,500 with a name | 5 | 22 | 270 |
| 5,000 with a name | 9 | 36 | 1,055 |
| 10,000 with a name | 19 | 85 | 4,583 |
| 10,000 that get their name in the document | 18 | 33 | 26 |
| 10,000 whose name is taken away once they are in the list, and given back in the document | 20 | 75 | 720 |
| 10,000 check boxes with a name | 17 | 37 | 24 |

Twice the buttons take four times as long. Of the 4,583 ms, 724 go to the list, 692, 1,542 and 1,610 to the three boxes, and 12 to the document.

**What the package does.** It takes the name of a radio button away while the drawing is put together, and gives it back when the drawing is done: `nameLater` in `renderer/element.ts`. By then the drawing is in the document, and nobody can have pressed anything before. It does so in two places. The ChoicePicker of the Basic Catalog has it as the `ref` of each button, so its buttons never have a name outside the document. And the kernel does it for every radio button of a component, of any catalog, compiled or written by hand, with handlers or without, as soon as the component has given its element: nothing around it is built with a name in it. A button that a server drew is on the page already and keeps its name, so a page that takes over writes nothing for it. The name comes at the same moment in every engine: no package asks which browser it is in.

The time to draw, in seconds, from the message to the next turn of the page, script only: the middle of three runs, each in a new page, one at a time on an Apple M-series (2026-12-26). Each row is a ChoicePicker. The last column is WebKit before.

| Surface | Chromium | Firefox | WebKit | Before |
|---|---|---|---|---|
| 9,996 rows with 1,000 options each | 1.2 | 2.5 | 1.5 | 48.0 |
| The same rows beside one choice of 9,000 options | 1.2 | 3.1 | 1.6 | 32.2 |
| 2,500 rows with 1,000 options each | 0.4 | 0.9 | 0.4 | 20.0 |
| 9,996 rows without options | 0.7 | 1.4 | 0.8 | 0.7 |
| One choice of 4,000 options, no rows | 0.1 | 0.2 | 0.1 | 1.7 |
| One choice of 10,000 options, no rows | 0.3 | 0.5 | 0.3 | 12.3 |

- Chromium and Firefox are no slower for it. Measured the same way on the same day without the change, the first surface took 1.2 and 3.4 seconds there, and the last 0.2 and 0.5.
- In the first three surfaces ten rows have their options, for the 10,000 rows of the lists of a surface ([SECURITY.md](SECURITY.md) section 6). A row whose options find no room does not work them out. Before, some 250 rows of one drawing did, which took 0.2 to 0.5 seconds in each engine, and then the drawing had no work left for what came after them.
- `bounds.spec.ts` > "a radio button has no name while its drawing is put together outside the document, and the name of its group once that is done: in the Basic Catalog from the start, in an own catalog once its component is built" counts in every engine how often a radio button with a name is put anywhere outside the document: never for a ChoicePicker, and never for a component of an own catalog once it is built, with or without handlers or written by hand. The tests of that file have the time of every other test in Chromium and WebKit, and `npm run test:engines -w packages/a2ui -- --project=webkit bounds.spec.ts kernel.spec.ts` passed five times in a row. In Firefox they keep three times as long: it draws ten thousand rows in one to three seconds, and one test draws them fifteen times.

**An own catalog.** Two such surfaces with a component of an example catalog, whose view gives each radio button its `name` as a view usually does (`packages/a2ui/tests/fixtures/reports/PeriodPicker.tsx`). Seconds, measured as above:

| Surface | Chromium | Firefox | WebKit | Before |
|---|---|---|---|---|
| 9,996 rows with 1,000 radio buttons each | 1.5 | 2.7 | 2.0 | 69.8 |
| One component of 10,000 radio buttons, no rows | 1.3 | 0.5 | 4.2 | 23.8 |

What is left is the second row, and the row of WebKit in the table of differences: a view puts its own list together with the names that it gives, and that grows with the square of its buttons. With 1,000 the component takes 0.09 seconds, and 0.07 in Chromium. The view can give its buttons a `ref` that does what `nameLater` does. The package exports none.

**On the way off the page** WebKit looks once more: by then the buttons have their names, and a surface, or a part of one, leaves the document in one piece. So the renderer takes the radio buttons out first, one by one, and then the rest: `takeRadiosOut` in `renderer/element.ts`. The frame does it when a view ends, and the kernel for each instance that leaves. The one button that has the focus stays in and leaves with the rest: Chromium sends `focusout` while it is being removed, and a listener of the page that takes its row away then would make the removal fail. What only moves is outside the document for a moment too. So where the order of a list changes, and where a dialog goes back to its place, the buttons lose their name on the way and have it again when the drawing is done. Seconds for lists of 9,990 rows with 1,000 options each, of which ten are drawn with them, one run each, script only (2026-12-31). The last column is WebKit without it:

| What happens | Chromium | Firefox | WebKit | Before |
|---|---|---|---|---|
| The surface is deleted | 0.1 | 0.2 | 0.2 | 14.0 |
| Three such surfaces are deleted in one turn | 0.5 | 1.0 | 0.9 | 44.5 |
| The root is sent as another component | 0.2 | 0.2 | 0.2 | 11.6 |
| The list goes to the end of its column | 0.3 | 0.2 | 0.4 | 13.5 |
| A dialog around the list is closed | 0.2 | 0.2 | 0.4 | 14.5 |
| A dialog around the list is taken away while it is open | 0.2 | 0.3 | 0.3 | 23.4 |
| 4,990 rows with two options each, and the surface is deleted | 0.1 | 0.2 | 0.1 | 7.1 |

- The buttons are taken out, and not only their names away: after WebKit's own message about a field (below) a button that gives up its name costs far more than one that leaves. A choice of 1,500 options leaves in 0.02 seconds then. With the names taken away it took 2.2.
- `bounds.spec.ts` > "no radio button with a name leaves the document inside something else: not with a surface that is deleted or whose view ends, a root that is replaced, rows that go or move, or a dialog or a tab that closes" counts them in every engine.
- What is left: thousands of radio buttons in the own markup of one component of an own catalog, in a part that its view takes away by itself. The renderer hears nothing of that.

### A group of radio buttons after WebKit's own message

A second cost of WebKit's own was found on the way. It is not repaired (FORMA-638), and nothing in the packages can repair it by the way a button is named.

Once a WebKit has shown its own message about a field, each radio button that joins a group with a name, or leaves it, costs time that grows with the group, in every page of that browser from then on. `reportValidity()` on a field that is wrong shows that message, and so does a form that is sent with one. `checkValidity()`, a field with the focus, a date that is typed and a press on a button do not.

A plain page with no library: one page shows the message and is closed, and a new page of the same browser puts radio buttons into one group. Milliseconds in WebKit on an Apple M-series (2026-12-26):

| Radio buttons | Without the message before | After it |
|---|---|---|
| 500 in one group | 1 | 80 |
| 1,000 in one group | 1 | 900 to 1,050 |
| 2,000 in one group | 1 | 9,100 |
| 3,000 in one group | 1 | 31,500 |
| 2,000 in ten groups | 1 | 1,050 |
| 2,000 check boxes with one name | 1 | 1 |

- Twice the buttons take eight to ten times as long. Chromium and Firefox take 1 to 4 ms for 3,000 after the same message.
- **The way the buttons come into the group makes no difference:** given their name on the page, named first and put on the page one by one, or put there in one piece, 2,000 took 9.1 seconds each time. In a group inside a `form`, in a `fieldset` that is disabled, and in a box that is hidden, inert or kept from a screen reader, 300 took the same 18 to 21 ms. So neither `nameLater` nor what was there before it changes this.
- **A page of the packages can get there by itself.** The form for a question of the agent shows the browser's message for a date that is half typed (`approvals/forms.ts`). A ChoicePicker with one choice is such a group, inside every limit: in a browser that had shown the message, one of 5,000 options was not drawn within a minute, and of 10,000 buttons 3,857 had their name after 63 seconds. With several choices it is a group of check boxes, and takes no time.
- **Why WebKit does so was not looked into.** It is as if it kept, from then on, something that it tells of every button of a group whenever the group changes. That is a guess.
- **In the tests** `approval.spec.ts` > "half a date is not left out without a word" shows the message. In a whole run of WebKit, the two tests of `bounds.spec.ts` with a choice of 5,000 and of 9,000 options ran past their time whenever they came to the same browser after it: in two of three whole runs, and in three of four runs of one of them alone after it. That was most of what made a whole run red before. `bounds.spec.ts` now has a browser of its own, with the reason beside the line. Run after that test without it, the test with 5,000 options failed in two of three runs. With it, it passed in six of six, and three whole runs of WebKit in a row passed.

## The answer for a case

A harness asks one question: what should happen with this case on this side?

```js
import { answerFor, suitesFor } from '../../scripts/agent-ui-profile.mjs';

for (const { path, cases } of suitesFor('engine')) {
  for (const name of cases) {
    const answer = answerFor('engine', path, name);
    // { answer: 'run', rules: 'strict', feature: 'a2ui-validation', ticket: 'FORMA-477' }
    // { answer: 'later', feature, ticket, reason, reopens }
    // { answer: 'declined', feature, reason, reopens }
  }
}
```

A Rust harness reads `conformance.json`: `sides`, then the side, then the suite path, then the group whose `cases` holds the name. The group's other members are the answer. There is nothing to compute, so the two languages cannot disagree.

Suite paths are relative to `spec/vendor/a2ui/upstream/` or `spec/vendor/ag-ui/upstream/`. A case is named by its `name`, else its `id`, else its `description`. A document of `spec/1.0/fixtures` is named by its path without `.json`.

The answer comes from the most specific statement in the profile: the case by name, then its protocol version, then its action, then the whole suite. Two statements at one level are an error.

### Versions

A case's version is its `protocolVersion`, else its catalog's, else `args.version`, else the version the suite is read as, in the "Version labels" column. A version before 1.0 is Declined, with one exception: the actions `data_model` and `resolve_path` test the data model's own interface, which is the same in every version, so they run.

Seven cases of `core/actions.yaml` have no version. Four use nothing that changed, and run as 1.0. Three use a spelling that only 0.9 has (`path` for a binding, an action name without `event`), and are Declined.

### Rules for a case with no mark

| Rules | Meaning on the engine and the renderer | Meaning on the validator |
|---|---|---|
| strict | Every rule on, for every message | Each step is checked as one closed run: the tree must be complete when the step ends |
| streaming | Strict, except that a missing root, a missing child and an unreachable component are accepted | The run stays open: those three are not checked |
| permissive | Upstream's default: the tree is not checked, and unknown components and functions are accepted. Duplicate ids and the parent and child rules still count | Not offered. Such a case runs as streaming |

`conformance.json` gives the rules of each case. They come from the case's `strictMode`, else from the suite's "Rules" column. A `validationConfig` on a case or a step always wins, and a rule it leaves out is strict.

The column follows upstream's harness guide: an unmarked `validate` case is strict, and an unmarked `process_messages` case runs without a configuration. This matters. `test_v10_unknown_component_type` has no mark and expects a refusal, which permissive rules would not give.

### Reading a case

- Fail on any key the harness does not know, as upstream's guide asks. A key that is ignored is a check that never ran.
- Fail when a suite file yields no cases.
- Compare the error category, and the code, path and surface id where the case gives them. A `message` is upstream's wording: match it only where the case has no code or path that pins the cause.
- Many cases name a catalog by a placeholder id (`basic`, `test-catalog-v10`, or the older address of the Basic Catalog). Unless the case expects a `CatalogError`, register the Basic Catalog under that id.
- The renderer suites run in Chromium, Firefox and WebKit: "Three engines" above says which case ends early in the other two.
- The renderer harness reads the `text` of a Text in an `expectViewTree` as Markdown, because the page draws it (FORMA-622). A case names the text as it was sent, `### Sign in to your account`, and the page shows a heading that says "Sign in to your account". So the words of what the reader makes of the expected text are held against the words on the page, and a page that showed the signs would fail. No case of upstream asks for a `p` around words alone.
- The renderer harness sets `mediaOrigins` to the origins the case uses. The default is the page's own origin, which would leave the addresses of `media_components_bind_url_and_name` off the elements.
- In an AG-UI stream, skip `expectOverrides`: it describes another client. `errorContains` and `warnings` hold the reference client's wording, so tie each to the rule it stands for and check the rule.
- Print apart the passes that would hold for almost any implementation.

<!-- generated: readings -->
- `conformance/core/catalog.yaml`: On the engine only the cases that judge component instances run: the harness generates the validator from the case's catalog, as a build does. On the validator a document that names no version is read as 1.0, and `matchesBuiltinCatalog` compares the loaded document with the names in upstream's implementation guide, because the crate has no catalog built in.
- `conformance/core/error_responses.yaml`: One case names the 0.9 Basic Catalog, which is not vendored. The harness registers an empty catalog with that id and version.
- `conformance/core/expressions.yaml`: The six `validate` cases go through `formatString`. Two of them expect the step to refuse a bad template: `test_expression_parser_syntax_error_unclosed_brace` and `test_expression_parser_max_depth_exceeded_error`. For these two the harness resolves every bound property after the step, and the first error report is the step's error ([ARCHITECTURE.md](ARCHITECTURE.md), section 4.6).
- `conformance/core/functions.yaml`: In 1.0 the five check functions return an object with `valid`. An unlabelled case that expects true or false is compared with that member. One case names the 0.9 Basic Catalog: register an empty catalog with that id and version.
- `conformance/core/message_processor_scaling.yaml`: Timing cases: run apart from the other tests, one at a time. `args.validation_config` names the rules.
- `conformance/core/multi_catalog.yaml`: A `select_catalog` case becomes a processor holding `supportedCatalogIds`, a surface with `defaultCatalogId`, and one message with the components.
- `conformance/e2e/login_form_action.yaml`: The renderer's half: feed each turn's `expectWire` messages. The agent's half parses upstream's text formats and is not run.
- `conformance/agent/agent_functions.yaml`: The decoder cases run: `callbacks` says which kinds the server reads.
- `conformance/agent/renderer_state.yaml`: One turn is one run: it is closed after its messages. For a `direct_json` turn the harness takes the JSON between the tags.
- `spec/1.0/fixtures`: These cases judge the generated check table, not what the reader does with an issue. An unknown property counts as a refusal here, although the reader strips it with a warning and goes on. `AgentCapabilities` and its parts have a table of their own, which only tests load. In Rust the crate's table answers, because a serde type passes over an unknown member. The `.expect.json` beside an invalid case gives the keyword and the place.
<!-- end: readings -->

## Cases that are not built yet

While the packages are being built, a harness also needs to know what is merely unfinished. That is not a decision, so it does not belong in the profile. Each harness has its own pending list beside its tests. FORMA-553 builds the engine and the validator harness, with their lists.

| Harness | Pending list |
|---|---|
| engine | `packages/a2ui/tests/conformance/pending.json` |
| renderer | None. It runs every case of its side, and each one has to pass |
| validator | `crates/forma-a2ui/tests/conformance/pending.json` |
| reader | `packages/ag-ui/tests/conformance/pending.json` |
| producer | `crates/forma-ag-ui/tests/conformance/pending.json` |

The list maps the ticket that will make a case pass to suites and case names:

```json
{ "FORMA-478": { "conformance/core/expressions.yaml": ["test_expr_absolute_path"] } }
```

The harness runs every case the profile answers with `run`, pending ones too, and applies these rules. `judgeRun` in the script does it for JavaScript; a Rust harness does the same.

| What happened | Result |
|---|---|
| A case passes and is not pending | Good |
| A case fails and is pending | Allowed. Printed with its ticket |
| A case passes and is pending | **Red.** Take it off the list |
| A case fails, or did not run, and is not pending | **Red** |
| The list names a case that does not exist, that the profile leaves out, or that another ticket already lists | **Red** |
| A case the profile leaves out ran | **Red** |

A pending case may crash or hang, so run each one with a time limit and count a crash as a failure.
A list only shrinks. A ticket is done when its key is gone. A case that needs two tickets belongs to the one that is built last.

How the engine harness (`packages/a2ui/tests/conformance/`) reads what the rules leave open:

- A pass checks little by the rule above. `checksLittle` decides that from the case, and the summary counts these passes apart. A later ticket may find one off its list already: it passes because nothing refuses it, and it must go on passing once something could.
- A case that names only the category `ValidationError` is not satisfied by a surface that is missing or a tree that is too deep.
- Four cases of `message_processor_v1_0.yaml` expect a call without a catalog to be refused, and give no path. There the report must point into the component, because a component without a catalog gives the same code.
- A component that names a catalog by the older bare `catalogId` must be in that catalog after a step that refuses nothing, even where upstream expects only that the surface exists. A case that expects `catalogId` among the component's properties is about a schema that declares it, and is left alone.
- Two cases of `multi_catalog.yaml` name a catalog `basic` that they do not declare. It is the Basic Catalog.
- `initial_state_validation.json` refuses a component with the older bare `metadata`, and `message_processor_v1_0.yaml` reads one. Both hold: the harness asks the table about the message as it was sent, and the processor takes it.
- `null` for a member of a component that is expected means that it is not there.
- Each message of a `validate` case goes through `checkMessage` before the processor gets it, and the processor must refuse it with the same code, place and sentence.
- A `from_json` case judges a component by one catalog alone. A call into another catalog is for that one to judge, so the harness puts a catalog in its place that takes any arguments.
- A `select_catalog` case is about whose component it is, and its components leave settings out. So the harness gives every catalog of the case that type, with any settings.
- A case of `functions.yaml` without a surface is about the function alone, and gives values that a message cannot hold as literals, such as a text where a number belongs. They arrive by a binding, as they do in a page. One case leaves out the bound that the schema of `numeric` asks for, and gets one.
- `openUrl` runs in a gesture there, and the harness records what is opened and how.
- `item_index_2` is row 2 of the repeated component `item_index`. The engine draws nothing, so the harness finds the row by the list whose template holds the component.
- `validationResult` is the first entry of `validationResults`, compared by the members the case names.
- `A2UI_CONFORMANCE_DETAILS=1` also prints why each pending case fails and which passes check little.

How the renderer harness (`packages/a2ui/e2e/conformance.spec.ts`, `npm run test:browser -w packages/a2ui`) reads what the rules leave open:

- It draws with the published files, on a page with a strict Content Security Policy and Trusted Types. Each case is a test of its own on a page of its own.
- The view tree is what `describeView` gives, which fails when the elements on the page are not the ones the renderer holds.
- `occupiesLayout: false` holds when the parent has an element for each child that is drawn and no other.
- The data of a deleted surface counts no subscriptions, whatever its view did. So `expectActiveSubscriptions` is also checked at the moment the surface tells its listeners that it ends.
- A `validate` case that expects an error is about a binding, which the renderer reports when it draws it. Its code is `EXPRESSION_ERROR`, and the message says that it is the failure the case means.
- A step that names no error and no action must cause none, and nothing may reach the page's `onError` or its console.
- A step is read right after it. A page judges a rule with a pattern a moment later, when it has loaded what reads a pattern (D57 in [ARCHITECTURE.md](ARCHITECTURE.md)). So the page of the cases starts with that file there.
- A person's input is the keyboard and the pointer. For a slider and for a date the harness sets the control and fires its events, because their keys differ between systems. Nothing writes to the data from outside.
- The components of a catalog that a case brings are drawn as an application would: one line for each setting. The case compares each line with the setting.
- `label` of a control is the text of the `<label>` that the browser ties to it.
- The page is in the zone of Berlin. A date with a time and a zone names a moment, so the control must show that moment on the clock there. `2026-05-15T19:30:00Z` is shown as 21:30.
- One accessibility case has `messages` and `steps`. Both run, each on a page of its own.
- A whole conversation goes through `@getforma/ag-ui` and the bridge, as in the package's README. The test is the agent: it reads each request as it leaves the page, and answers with a text message and with one activity for each surface. A page that names the surface in its request gets a delta, and any other a snapshot ([`BRIDGE.md`](BRIDGE.md) 2.3 and 2.4).
- What a turn sends back is read from the next request, whole: the action, the error reports, and the data of each surface that was created with `sendDataModel`. After the last turn the page asks once more, so nothing can wait unseen.
- The request has nothing else under `forwardedProps`. It names the surface that the person used, else the one painted last, and none while no surface is live ([`BRIDGE.md`](BRIDGE.md) 4.1).
- Every message to the agent is also held against `renderer_to_agent.json`, as upstream's guide asks. So a value that a case leaves open, such as the time of an action, is a right one.
- In a conversation `targetNode` can be in a list. It is then the one in the first row.
- `modelChunks`, `formats` and `source` are about the text that a model wrote, which is the agent's half of the case. They are the only keys that this harness names and does not use.

How the validator harness (`crates/forma-a2ui/tests/conformance/`) reads them:

- A `strict` step is one run: its messages go through `ValidationConfig::outgoing()`, and `complete` closes every surface after the last. A case with a `validationConfig` is judged after every message instead, by those rules laid over `ValidationConfig::strict()`.
- `composition_constraints.yaml` refers to `#/$defs/ChildList`, which none of its catalogs has. The harness reads that as the one of `common_types.json`. The vendored file stays as it is.
- A catalog of another protocol version cannot be loaded, so the server does not have it.
- A surface's `sendDataModel` and `metadata` are not compared: they judge no message, so the validator does not hold them.
- Where only upstream's wording names the cause, a table in the harness gives this crate's sentence for the same cause.

A gate test judges only the suites of its own gate, with `{}` as the pending list, and any entry of its list for one of those suites stops it. So G2 can pass while the validator's list still holds the key of FORMA-503.
`node scripts/agent-ui-profile.mjs --pending engine` prints the list a new harness starts from.

<!-- generated: tickets -->
| Ticket | Side | Cases it makes pass |
|---|---|---|
| FORMA-476 | engine | 117 |
| FORMA-477 | engine | 149 |
| FORMA-478 | engine | 188 |
| FORMA-479 | engine | 3 |
| FORMA-480 | engine | 35 |
| FORMA-554 | engine | 94 |
| FORMA-556 | engine | 105 |
| FORMA-486 | renderer | 12 |
| FORMA-489 | renderer | 8 |
| FORMA-490 | renderer | 3 |
| FORMA-491 | renderer | 3 |
| FORMA-492 | renderer | 4 |
| FORMA-495 | renderer | 8 |
| FORMA-498 | renderer | 5 |
| FORMA-479 | validator | 16 |
| FORMA-482 | validator | 190 |
| FORMA-483 | validator | 19 |
| FORMA-503 | validator | 13 |
| FORMA-555 | validator | 182 |
| FORMA-465 | reader | 219 |
| FORMA-469 | reader | 28 |
| FORMA-470 | reader | 11 |
| FORMA-471 | reader | 7 |
| FORMA-473 | reader | 8 |
| FORMA-465 | producer | 219 |
<!-- end: tickets -->

## A2UI suites

Paths are under `conformance/`, and the last group is under `specification/v1_0/test/cases/`. The version labels are the ones upstream wrote. A suite on no side names the profile entry that leaves it out.

<!-- generated: inventory-a2ui -->
| Suite | Cases | Version labels | What it tests | Side, owner: run / later / declined | Rules |
|---|---|---|---|---|---|
| `core/accessibility.yaml` | 7 | 1.0 ×7 | The accessibility settings on the drawn tree: label, description, live, hidden, inferred labels and roles | renderer, FORMA-495: 7 / 0 / 0 | permissive |
| `core/actions.yaml` | 18 | none ×7 (read as 1.0), 1.0 ×11 | What an action becomes when a person uses a component: name, context, user message, metadata, local functions | engine, FORMA-476: 15 / 0 / 3 | permissive |
| `core/adapter_conformance.yaml` | 22 | 1.0 ×22 | A surface drawn, updated, used and removed, step by step | renderer, FORMA-498: 21 / 1 / 0 | permissive |
| `core/add_catalog.yaml` | 4 | 1.0 ×4 | Adding a catalog to a processor that already runs | engine, FORMA-476: 0 / 0 / 4 | permissive |
| `core/agent_function_routing.yaml` | 43 | 1.0 ×42, 0.9 ×1 | A function the page does not have is called on the agent | engine, FORMA-523: 0 / 42 / 1 | permissive |
| `core/agent_to_renderer.yaml` | 4 | 0.8 ×1, 0.9 ×1, 0.9.1 ×1, 1.0 ×1 | The message schema an SDK generates from its own models equals the published one | engine, FORMA-475: 0 / 0 / 4 |  |
| `core/catalog.yaml` | 79 | 0.8 ×4, 0.9 ×16, 1.0 ×45, none ×10 (read as 1.0), 0.9.1 ×4 | Reading, writing, deriving and checking catalog documents | engine, FORMA-477: 6 / 0 / 73<br>validator, FORMA-482: 35 / 0 / 44 | strict |
| `core/common_types.yaml` | 24 | 0.9 ×5, 0.9.1 ×5, 1.0 ×14 | The shared types: ids, extensions, dynamic values, function calls, child lists | engine, FORMA-477: 13 / 0 / 11<br>validator, FORMA-482: 13 / 0 / 11 | strict |
| `core/composition_constraints.yaml` | 10 | 1.0 ×10 | Which component may sit inside which | engine, FORMA-554: 10 / 0 / 0<br>validator, FORMA-555: 9 / 0 / 1 | strict |
| `core/data_context.yaml` | 11 | 0.9 ×11 | Relative and absolute paths | engine, FORMA-476: 11 / 0 / 0 |  |
| `core/data_deletion.yaml` | 7 | 1.0 ×7 | A null value deletes | engine, FORMA-476: 7 / 0 / 0<br>validator, FORMA-555: 7 / 0 / 0 | strict |
| `core/data_model.yaml` | 52 | 0.9 ×52 | The data model: read, write, delete, notify | engine, FORMA-476: 52 / 0 / 0 |  |
| `core/data_model_pointers.yaml` | 7 | 1.0 ×7 | JSON Pointer edge cases on a surface | engine, FORMA-476: 7 / 0 / 0<br>validator, FORMA-555: 7 / 0 / 0 | strict |
| `core/error_responses.yaml` | 24 | 0.9 ×1, 1.0 ×23 | The error report each refusal sends to the agent: code, surface, path | engine, FORMA-554: 20 / 3 / 1<br>validator, FORMA-555: 20 / 3 / 1 | strict |
| `core/expressions.yaml` | 111 | none ×105 (read as 1.0), 1.0 ×6 | The formatString template language, and its coercions | engine, FORMA-556: 111 / 0 / 0 | strict |
| `core/functions.yaml` | 160 | 1.0 ×95, none ×55 (read as 1.0), 0.9 ×10 | What each standard function returns, and which catalog a call runs in | engine, FORMA-478: 150 / 0 / 10 | strict |
| `core/index_function.yaml` | 4 | 1.0 ×4 | @index inside and outside a list template | engine, FORMA-478: 4 / 0 / 0<br>renderer, FORMA-486: 4 / 0 / 0 | strict |
| `core/message_processor_scaling.yaml` | 3 | 1.0 ×3 | Many small messages cost time in proportion to their number | engine, FORMA-554: 3 / 0 / 0 | permissive |
| `core/message_processor_v0_8.yaml` | 9 | 0.8 ×6, none ×3 (read as 0.8) | The message processor, protocol 0.8 | engine, FORMA-476: 0 / 0 / 9 | permissive |
| `core/message_processor_v0_9.yaml` | 48 | none ×36 (read as 0.9), 0.9 ×11, 0.9.1 ×1 | The message processor, protocol 0.9 | engine, FORMA-476: 4 / 0 / 44 | permissive |
| `core/message_processor_v1_0.yaml` | 87 | 1.0 ×79, none ×7 (read as 1.0), 0.9.1 ×1 | The message processor, protocol 1.0: lifecycle, batches, catalogs, calls, metadata, reports | engine, FORMA-476: 84 / 0 / 3<br>validator, FORMA-555: 75 / 0 / 12 | permissive |
| `core/multi_catalog.yaml` | 8 | 1.0 ×6, none ×2 (read as 1.0) | Which catalog a component or a call belongs to | engine, FORMA-480: 7 / 0 / 1 | strict |
| `core/node_resolution.yaml` | 34 | none ×34 (read as 1.0) | Upstream's tree of resolved node objects: identity, callbacks, disposal | engine, FORMA-476: 0 / 0 / 34 | permissive |
| `core/reserved_keys.yaml` | 10 | 1.0 ×10 | Keys that start with @, and how to escape them | engine, FORMA-477: 10 / 0 / 0<br>validator, FORMA-555: 8 / 0 / 2 | strict |
| `core/rpc_functions.yaml` | 38 | 1.0 ×38 | Function calls between renderer and agent | engine, FORMA-523: 0 / 38 / 0 | permissive |
| `core/url_security_policy.yaml` | 47 | none ×35 (read as 1.0), 1.0 ×10, 0.9 ×1, 0.9.1 ×1 | Upstream's draft policy for addresses | engine, FORMA-478: 0 / 45 / 2 | permissive |
| `core/validation_result.yaml` | 7 | 1.0 ×7 | Checks on a component and their results | engine, FORMA-478: 7 / 0 / 0 | strict |
| `core/validator_v0_8.yaml` | 27 | 0.8 ×27 | Message validation, protocol 0.8 | engine, FORMA-554: 0 / 0 / 27 | strict |
| `core/validator_v0_9.yaml` | 40 | 0.9 ×39, none ×1 (read as 0.9) | Message validation, protocol 0.9 | engine, FORMA-554: 0 / 0 / 40 | strict |
| `core/validator_v1_0.yaml` | 50 | 1.0 ×50 | Message validation, protocol 1.0: schema, ids, tree, depth, calls | engine, FORMA-554: 50 / 0 / 0<br>validator, FORMA-555: 50 / 0 / 0 | strict |
| `adapter/adapter_conformance_v0_9.yaml` | 16 | 0.9 ×16 | The adapter cases, lowered to protocol 0.9 | renderer, FORMA-498: 0 / 0 / 16 | permissive |
| `adapter/markdown_subset.yaml` | 7 | none ×7 (read as 1.0) | The rich text subset in Text | renderer, FORMA-489: 7 / 0 / 0 |  |
| `e2e/login_form_action.yaml` | 1 | 1.0 ×1 | A whole conversation: messages, the drawn tree, input, what is sent back | renderer, FORMA-498: 1 / 0 / 0 | permissive |
| `e2e/missing_surface_error.yaml` | 1 | 1.0 ×1 | A whole conversation: messages, the drawn tree, input, what is sent back | renderer, FORMA-498: 1 / 0 / 0 | permissive |
| `e2e/newsletter_signup.yaml` | 1 | 1.0 ×1 | A whole conversation: messages, the drawn tree, input, what is sent back | renderer, FORMA-498: 1 / 0 / 0 | permissive |
| `e2e/restaurant_list_booking.yaml` | 1 | 1.0 ×1 | A whole conversation: messages, the drawn tree, input, what is sent back | renderer, FORMA-498: 1 / 0 / 0 | permissive |
| `e2e/v0_9_1/login_form_action.yaml` | 1 | 0.9 ×1 | The same conversation, lowered to protocol 0.9.1 | renderer, FORMA-498: 0 / 0 / 1 | permissive |
| `e2e/v0_9_1/missing_surface_error.yaml` | 1 | 0.9 ×1 | The same conversation, lowered to protocol 0.9.1 | renderer, FORMA-498: 0 / 0 / 1 | permissive |
| `e2e/v0_9_1/newsletter_signup.yaml` | 1 | 0.9 ×1 | The same conversation, lowered to protocol 0.9.1 | renderer, FORMA-498: 0 / 0 / 1 | permissive |
| `e2e/v0_9_1/restaurant_list_booking.yaml` | 1 | 0.9 ×1 | The same conversation, lowered to protocol 0.9.1 | renderer, FORMA-498: 0 / 0 / 1 | permissive |
| `agent/agent_functions.yaml` | 64 | none ×64 (read as 1.0) | Functions an agent offers, and how an agent reads what a page sends | validator, FORMA-483: 7 / 57 / 0 |  |
| `agent/renderer_state.yaml` | 28 | none ×28 (read as 1.0) | The agent's mirror of a page's surfaces, turn by turn, with rollback | validator, FORMA-555: 6 / 7 / 15 | strict |
| `agent/renderer_capabilities.yaml` | 25 | 1.0 ×18, 0.9 ×4, 0.9.1 ×1, 0.8 ×2 | Reading the capabilities a page declares | validator, FORMA-479: 13 / 0 / 12 |  |
| `agent/catalog_resolution.yaml` | 28 | none ×28 (read as 1.0) | Agreeing on catalogs | validator, FORMA-503: 13 / 0 / 15 |  |
| `agent/renderer_function_calls.yaml` | 30 | none ×30 (read as 1.0) | Calling a page's function from the agent | validator, FORMA-523: 0 / 30 / 0 |  |
| `agent/atom/compiler.yaml` | 7 | none ×7 | The experimental Atom format | none: Decline, `a2ui-agent-sdk` |  |
| `agent/builder/builder.yaml` | 22 | none ×22 | Upstream's Python builder API | none: Decline, `a2ui-agent-sdk` |  |
| `agent/catalog_provider.yaml` | 10 | none ×10 | Upstream's catalog providers (files and overrides) | none: Decline, `a2ui-agent-sdk` |  |
| `agent/catalog_transformer.yaml` | 15 | none ×15 | Pruning a catalog before it reaches a prompt | none: Decline, `a2ui-agent-sdk` |  |
| `agent/direct_json/compiler.yaml` | 39 | none ×39 | One JSON block of model text to messages, with repair | none: Later, `a2ui-direct-json-text` |  |
| `agent/direct_json/decompiler.yaml` | 11 | none ×11 | Messages back to JSON text for prompt examples | none: Decline, `a2ui-agent-sdk` |  |
| `agent/direct_json/prompt_generator.yaml` | 15 | none ×15 | Upstream's prompt text for direct JSON | none: Decline, `a2ui-agent-sdk` |  |
| `agent/direct_json/response_parser.yaml` | 36 | none ×36 | Finding tagged JSON blocks in model text | none: Later, `a2ui-direct-json-text` |  |
| `agent/direct_json/response_streaming.yaml` | 140 | none ×140 | The same, chunk by chunk | none: Later, `a2ui-direct-json-text` |  |
| `agent/direct_json/scaling.yaml` | 7 | none ×7 | Time to parse direct JSON | none: Later, `a2ui-direct-json-text` |  |
| `agent/elemental/compiler.yaml` | 8 | none ×8 | The experimental Elemental format | none: Decline, `a2ui-agent-sdk` |  |
| `agent/experimental/catalog_inspector.yaml` | 17 | 1.0 ×14, 0.9 ×2, 0.8 ×1 | Upstream's catalog inspector | none: Decline, `a2ui-agent-sdk` |  |
| `agent/express/compiler.yaml` | 140 | none ×140 | The Express notation to messages | none: Later, `a2ui-express` |  |
| `agent/express/decompiler.yaml` | 52 | none ×52 | Messages to Express | none: Later, `a2ui-express` |  |
| `agent/express/prompt_generator.yaml` | 32 | none ×32 | Upstream's prompt text for Express | none: Later, `a2ui-express` |  |
| `agent/express/response_parser.yaml` | 39 | none ×39 | Finding Express blocks in model text | none: Later, `a2ui-express` |  |
| `agent/express/response_streaming.yaml` | 47 | none ×47 | The same, chunk by chunk | none: Later, `a2ui-express` |  |
| `agent/express/scaling.yaml` | 1 | none ×1 | Time to compile Express | none: Later, `a2ui-express` |  |
| `agent/legacy/inference_format.yaml` | 22 | none ×10, 0.8 ×6, 0.9 ×2, 1.0 ×4 | The interface before the current SDK | none: Decline, `a2ui-agent-sdk` |  |
| `agent/legacy/parser.yaml` | 23 | none ×23 | The interface before the current SDK | none: Decline, `a2ui-agent-sdk` |  |
| `agent/legacy/streaming_parser.yaml` | 88 | 0.8 ×39, 0.9 ×43, 1.0 ×6 | The interface before the current SDK | none: Decline, `a2ui-agent-sdk` |  |
| `agent/macros/macros.yaml` | 70 | none ×70 | Upstream's Python macros | none: Decline, `a2ui-agent-sdk` |  |
| `agent/multi_catalog_formats.yaml` | 36 | none ×36 | Both text formats with several catalogs | none: Decline, `a2ui-agent-sdk` |  |
| `agent/request_processor.yaml` | 29 | none ×29 | Upstream's request facade | none: Decline, `a2ui-agent-sdk` |  |
| `agent/skill.yaml` | 23 | none ×23 | Skill files generated from a catalog | none: Decline, `a2ui-agent-sdk` |  |
| `agent/streamed_answer.yaml` | 6 | none ×6 | Upstream's helper for an app that is agent and renderer at once | none: Decline, `a2ui-agent-sdk` |  |
| `extensions/a2a/a2a_integration.yaml` | 11 | 0.9.1 ×1, none ×7, 0.8 ×3 | The A2A binding | none: Decline, `a2ui-a2a` |  |
| `extensions/adk/adk_extensions.yaml` | 8 | none ×8 | Google's Agent Development Kit | none: Decline, `a2ui-adk` |  |
| `agent_capabilities.json` | 3 | none ×3 (read as 1.0) | What an agent declares about itself | validator, FORMA-479: 3 / 0 / 0 |  |
| `button_checks.json` | 8 | none ×8 (read as 1.0) | Button with checks | engine, FORMA-477: 8 / 0 / 0<br>validator, FORMA-482: 8 / 0 / 0 | streaming |
| `call_agent_function_message.json` | 8 | none ×8 (read as 1.0) | The call to an agent function | validator, FORMA-523: 0 / 8 / 0 |  |
| `call_function_message.json` | 8 | none ×8 (read as 1.0) | The call to a renderer function | validator, FORMA-523: 0 / 8 / 0 |  |
| `catalog_schema_relaxation.json` | 7 | none ×7 (read as 1.0) | What a catalog document may hold | validator, FORMA-482: 7 / 0 / 0 |  |
| `checkable_components.json` | 15 | none ×15 (read as 1.0) | Every input with checks | engine, FORMA-477: 15 / 0 / 0<br>validator, FORMA-482: 15 / 0 / 0 | streaming |
| `composition_constraints.json` | 6 | none ×6 (read as 1.0) | Allowed parents and children in a catalog document | validator, FORMA-482: 6 / 0 / 0 |  |
| `contact_form_example_test.json` | 3 | none ×3 (read as 1.0) | One complete form | engine, FORMA-477: 3 / 0 / 0<br>validator, FORMA-482: 3 / 0 / 0 | streaming |
| `dynamic_value_validation.json` | 12 | none ×12 (read as 1.0) | Bindings, calls and literals in dynamic values | engine, FORMA-477: 12 / 0 / 0<br>validator, FORMA-482: 12 / 0 / 0 | streaming |
| `function_catalog_validation.json` | 49 | none ×49 (read as 1.0) | The arguments of each standard function | engine, FORMA-477: 49 / 0 / 0<br>validator, FORMA-482: 49 / 0 / 0 | streaming |
| `function_definitions.json` | 9 | none ×9 (read as 1.0) | Function declarations in a catalog document | validator, FORMA-482: 9 / 0 / 0 |  |
| `function_response.json` | 10 | none ×10 (read as 1.0) | The answer to a function call | validator, FORMA-523: 0 / 10 / 0 |  |
| `icon_checks.json` | 6 | none ×6 (read as 1.0) | Icon names | engine, FORMA-477: 6 / 0 / 0<br>validator, FORMA-482: 6 / 0 / 0 | streaming |
| `initial_state_validation.json` | 22 | none ×22 (read as 1.0) | createSurface with components and data | engine, FORMA-477: 22 / 0 / 0<br>validator, FORMA-482: 22 / 0 / 0 | streaming |
| `renderer_messages.json` | 12 | none ×12 (read as 1.0) | Actions and errors as the agent receives them | validator, FORMA-483: 12 / 0 / 0 |  |
| `tabs_checks.json` | 2 | none ×2 (read as 1.0) | Tabs need at least one tab | engine, FORMA-477: 2 / 0 / 0<br>validator, FORMA-482: 2 / 0 / 0 | streaming |
| `text_variants.json` | 3 | none ×3 (read as 1.0) | Text variants | engine, FORMA-477: 3 / 0 / 0<br>validator, FORMA-482: 3 / 0 / 0 | streaming |
<!-- end: inventory-a2ui -->

## AG-UI suites

Paths are under `spec/1.0/`.

<!-- generated: inventory-ag-ui -->
| Suite | Cases | Version labels | What it tests | Side, owner: run / later / declined | Rules |
|---|---|---|---|---|---|
| `conformance/streams` | 68 | none ×68 (read as 1.0) | One event stream each, and what a client must do with it | reader, FORMA-474: 54 / 7 / 7 |  |
| `fixtures` | 219 | none ×219 (read as 1.0) | One JSON document per case against one definition of the schema, valid or invalid | reader, FORMA-465: 219 / 0 / 0<br>producer, FORMA-465: 219 / 0 / 0 |  |
<!-- end: inventory-ag-ui -->

## The Basic Catalog against upstream's document

Our Basic Catalog and upstream's `catalogs/basic/v1/catalog.json` must take and refuse the same component instances. `packages/a2ui/tests/validation/basic-catalog.test.ts` asks both. For us the message processor answers, with the catalog that a page gets. For the document ajv does, with every rule in it, also the formats: `uri` as RFC 3986 writes it, and `date`, `time` and `date-time` as RFC 3339 does. It also judges each call of a function of the catalog.

| Instances | Compared | Taken by the document |
|---|---|---|
| Every component in upstream's suites, whatever its case is about | 1,355 | 1,085 |
| Every component of upstream's 43 examples | 577 | 577 |
| Every component of our gallery | 823 | 823 |
| Each of the 18 components with all of its settings, changed in each way that the test knows | 9,487 | 2,047. The other 7,440 have a fault |
| Made at random from the document's schemas, with a fixed seed | 1,364 | 1,364 |
| The same, each with one thing changed, five times | 6,820 | 818. The other 6,002 have a fault |
| An `openUrl` and a DateTimeInput for each form of an address and of a limit that the test lists | 59 | 15 |

An answer that differs fails the test, unless one of these reasons explains it. The test looks up each sentence in the vendored standard, or in our own design where the standard leaves the question open.

| What differs | Who takes it | What decides |
|---|---|---|
| The older names `catalogId`, `metadata`, `accessibility` and `checks` on a component | The page | "renderers and Core SDKs still accept a legacy bare `catalogId`, `metadata`, `accessibility`, or `checks` on a v1.0 component" (`evolution_guide.md`) |
| A `min` or `max` of a DateTimeInput that is a fixed text and a time without its seconds or its offset, alone or after a date, such as `2026-01-31T09:30` | The page | "correctly parse ISO 8601 strings coming from the model into the input field" (the catalog's implementation guide). ISO 8601 lets a time go without them, and the document's `format`, which is RFC 3339, does not |
| A `min` or `max` of a DateTimeInput that is a fixed text and no such date or time, such as `soon` or `2026-13-45` | The page | "A page takes any address with a scheme and no white space, and reads the other three as notes" ([ARCHITECTURE.md](ARCHITECTURE.md) D20). The three are `date`, `time` and `date-time`. A server refuses the text, and on a page the control has no such limit |
| An address in `openUrl` that is no RFC 3986 URI, such as `https://example.com/ä` or `https://example.com/%zz` | The page | "A page takes any address with a scheme and no white space, and reads the other three as notes" ([ARCHITECTURE.md](ARCHITECTURE.md) D20). A server refuses each character that RFC 3986 does not have. Whether a page opens an address is judged again when it is pressed |
| A catalog that the page does not have | The document | "`createSurface` or `updateComponents` references an unregistered `catalogId`" is an error (`a2ui_protocol.md`). A catalog's document cannot know it |
| `@index` outside a list | The document | "The `@index` function MUST ONLY be available when evaluating template items within a list rendering context" (`a2ui_protocol.md`) |
| A `@path` that is no JSON Pointer | The document | "Data bindings in A2UI are defined using **JSON Pointers**" (`a2ui_protocol.md`) |
| A `@path` or a `@call` in an object that cannot be bound | The document | "Unrecognized or misplaced `@`-prefixed reserved key in a component or `DynamicValue` object" is an error (`a2ui_protocol.md`) |
| A binding or a call in a literal list that is not whole, such as one with a second property | The document | "`resolveDynamicValue` recurses into plain objects and arrays, resolving bindings at any depth" (`a2ui_core.blueprint.md`). The document says nothing of what a literal list holds |
| Calls nested more than 50 levels deep | The document | "Per-message JSON nesting depth limit (>50, depth 0 per message), which also bounds call nesting" (`a2ui_core.blueprint.md`) |

Two other tests stand beside it. `tests/messages.test.ts` compares the generated tables alone with the schemas. `tests/validation/differential.test.ts` compares whole messages with upstream's own validator.

## Rules only a declined suite tests

`core/node_resolution.yaml` tests upstream's node objects, which we do not have. A few of its cases also state rules of the 1.0 specification that no other suite states. Our own tests cover them, written as 1.0 messages.

| Rule | Upstream cases | Our test belongs to |
|---|---|---|
| Any value becomes a boolean where a boolean is expected: `"True"` is true, `"hello"` and `null` are false, a number is false only when 0, a check result gives its `valid` | `dynamic_boolean_coercion_*` (8) | FORMA-478 |
| Any value becomes text where text is expected: objects and lists as compact JSON, numbers as JavaScript prints them | `dynamic_string_coercion_*` (2) | FORMA-478 |
| Only an object whose single property is `event` is an action. A plain property named `event` is data | `event_property_is_not_an_action` | FORMA-476 |
| A property may be typed as a binding or a call directly | `direct_data_binding_and_function_call_schemas` | FORMA-478 |
| Data in `createSurface` is there before its components are drawn | `inline_create_applies_data_before_components` | FORMA-486 |

## Other upstream material

These are not suites with expected results, but we use them.

| Material | Used by |
|---|---|
| `catalogs/basic/v1/examples/` (43 surfaces) | The gallery (FORMA-494), and the comparison of our Basic Catalog with upstream's (FORMA-498) |
| `middlewares/a2ui-middleware/__tests__/fixtures/` | The bridge between the two standards (FORMA-484) |
| `middlewares/a2ui-middleware/__tests__/*.test.ts` | Read for the bridge contract (FORMA-461). They test the middleware's code and cannot run here |
