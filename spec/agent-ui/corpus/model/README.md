# What models answered, recorded once

144 runs of 10 requests for the Basic Catalog, made on 2026-12-23 (FORMA-464). Three models answered, each request with up to three forms of the instructions, and twice. Every name and figure in them is invented.

`crates/forma-a2ui/tests/agent_replay.rs` sends them through the loop of the `agent` feature, with no key and no network. So it shows a change in our checks, and never one in a model.

| File | What it is |
|---|---|
| `replies.jsonl` | One run a line: `run` is request, form, model and round. `replies` has the first answer and, when the study refused it, the repaired one. `messages` is the text as the model wrote it. `valid` is the verdict of the study's own validator. `tokensIn`, `tokensOut` and `reasoning` are the counts that the provider gave with the answer. The test puts the first two into `Usage` |
| `requests.json` | What was asked, and in `shown` the screen that was already up |

The files are under the [license of this repository](../../../../LICENSE).

The models wrote the messages of the standard, as text between tags. The kit asks for a tool call with the components and the data of one surface, and writes the messages itself (FORMA-602). So the test gives it each answer without what stands around them: the list, the version, the kind of each message, the surface and the catalog. What else a model put into a message stays, and that is how the four answers with `sendDataModel` are still refused.

## The count

| | Study | The kit |
|---|---|---|
| Valid at once | 135 of 144 | 140 of 144 |
| Valid after one repair | 144 of 144 | 140 of 144 |

| Runs | Study | The kit | Why |
|---|---|---|---|
| 9, all of `b09` | Refused, then repaired | Valid | The limits of a date field were written without a time zone, `2026-04-01T00:00`. ISO 8601 allows it and so does `forma-a2ui`. The kit's rules still ask for a zone |
| 4: one of `b07`, three of `b08` | Valid | Refused | The model set `sendDataModel`. The study's instructions offered it. The kit's do not, and it refuses it, because only the application may ask for what a person types. The study recorded no repair of an answer it took, so these four stay refused here |

The study also had 138 runs for an application's own catalog. That application is not public, so they are not here. All of the study's broken JSON was among them; `crates/forma-a2ui/tests/agent_kit.rs` has that case, written by hand.

The numbers say how the checks judge these answers. They do not say how often a model is right with the kit's own instructions: that takes a new measurement (FORMA-515).
