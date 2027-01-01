# The A2UI renderer against the official ones

This benchmark compares `@getforma/a2ui` with the official A2UI renderer for Lit, `@a2ui/lit`: the same screen, the same updates, the same picture. It decides gate G3 of the [agent UI plan](../../docs/design/agent-ui/README.md) (AU-13, FORMA-499), which is whether our own renderer goes on. The rule was written, with its tests, before the first run: [`scripts/agent-ui-g3.mjs`](../../scripts/agent-ui-g3.mjs).

**`results.json` holds the last run. If it says `"dry": true`, it decides nothing, and nobody should quote its numbers.**

## Run it

You need Node 24, Google Chrome, and `npm ci` and `npm run build` at the root of the repository. Close other programs, and connect the power supply.

```sh
npm run bench:agent-ui              # the run that decides: a clean checkout, about 45 minutes
npm run bench:agent-ui -- --dry     # the same run, marked as one that decides nothing
npm run bench:agent-ui -- --dry --rounds=1 --runs=5 --out=/tmp/result.json   # a look, in a few minutes
npm run bench:agent-ui -- --check   # only whether all show the same picture
```

The first run installs the other renderers into `contestants/node_modules`, which git ignores, exactly as `contestants/package-lock.json` has them and with install scripts off. No `package.json` of a published package names them, and they are development dependencies here. Their versions are the ones that were measured, so a security alert for one of them is not answered with an update: it can concern whoever runs this benchmark, and nobody else. None of their code runs in Node: esbuild reads it, and headless Chrome runs it in a page that can reach nothing but the small server of the benchmark. CI tests the rule and the trace, and never runs the benchmark. What CI holds of our own page, writes and memory, is in [BUDGETS.md](../../docs/design/agent-ui/BUDGETS.md).

## Who is compared

| Name | Package | Part |
|---|---|---|
| `forma` | `@getforma/a2ui`, with `@getforma/core` | Ours |
| `lit` | `@a2ui/lit` 0.17.3, with `@a2ui/web_core` 0.19.1 | **The one that decides** |
| `react` | `@a2ui/react` 0.17.3, with the same core and React 19.3.1 | For information |
| `solid` | `a2ui-solid` 0.2.0, with `@a2ui/web_core` 0.17.0 and Solid 2.0.6 | For information. Made by the community. It asks for that older core |

On 2026-12-24 npm had one more renderer for Solid that speaks A2UI 1.0, `@ui-sdk-a2ui/solid`. It is a beta that needs a component library of its own, so it is left out.

Each page in `pages/` is what the README of its package shows for a new 1.0 project, with the Markdown that the same README describes. The standard's `Text` is Markdown, and only so do headings look like headings. These lines differ from a README:

- The messages come from the benchmark, not from an agent.
- `lit.ts` imports `@a2ui/lit` for its effect. A TypeScript build drops an import whose name is not used, and then nothing would be drawn.
- `solid.ts` has the calls that Solid's compiler makes of the JSX in the README, because the compiler would run in Node.

All pages are built with the same settings: esbuild, minified, `es2022`, production.

## The trace

`trace.mjs` makes one list of A2UI 1.0 messages, and `trace.json` is that list as every page gets it. Its hash is in the result.

- **The first message** is a whole screen, the desk of a boatyard: 99 components, which draw 195. It uses all 18 components and all 14 functions of the Basic Catalog, data bindings, a list with a template and twelve rows, and rules on five components.
- **200 updates follow**, twenty times these ten: three values, three steps of a text that grows, a row that is added, a row that goes, a rule that starts or stops failing, and a component that is sent again.

Every message is valid by the standard's schema, and every contestant takes it, also with strict validation. Two things were left out for all, because they do not draw the same:

| Left out | What happens | Who is right |
|---|---|---|
| `null` at an index of a list, to take a row away | The row stays, and is empty, in all four. An agent sends the list without it | All |
| A growing text that ends in the sign of a heading without words, `###` | The official renderers draw an empty heading. Ours shows the sign until the first word comes | They are, by CommonMark. The standard only says "simple Markdown". So each step ends with a word |

## The same picture, or no race

A renderer that draws less is not faster. Before any time is taken, every contestant gets the trace, and after **each** of the 201 messages the visible words, the number of controls and what each control holds, the images and the lines must be the same. The picture must also be complete in the frame that is measured. During the timed runs the picture is compared again after each measurement. One difference, one warning in the console or one failed request ends the run.

These differences are known and left out of the comparison:

| Difference | Ours | The others |
|---|---|---|
| Icons | Drawn from paths, which arrive in a file of their own after the first drawing. It is counted in the bytes | The name of the icon as text, until the page loads an icon font. The READMEs of the official renderers name none. Solid's asks for one from another server, which the page of the benchmark cannot reach. So none is loaded |
| The frame around a surface | A label of the application, and a line that only a screen reader hears | None |
| The order of a label, a control and its value | | Another one, so words and controls are compared apart |
| Options as chips | Checkboxes | Buttons that are pressed or not. Both count as a control that is on or off |
| A date with a time | One control | Two. The trace has one input for a date and one for a time |

## What is measured

Each run is a fresh page with an empty cache. The contestants take turns, and another one begins each turn. There are 20 runs in each of six rounds, and each round has a new browser.

| Name | From | To | In the rule |
|---|---|---|---|
| `start` | The last byte of the page's script and style | The page can take a message | Yes |
| `first` | Handing over the first message | The frame that has it, with style, layout and paint | Yes |
| `updates` | Handing over an update | Its frame. The next one follows, and the sum of 200 counts | Yes |
| `stream` | Handing over the first update. Each comes in a task of its own, and none waits for a frame | The frame after the last | Yes |
| `burst` | Handing over all 200 in one call | The frame after it | No |

- **Frames come as fast as Chrome can make them.** With the clock of a screen every update would take 16 ms, whoever draws it. A frame in which the surface does not change still takes time, and each of the 200 updates holds one: in the first looks between 0.1 and 0.5 ms with the surface on the page, and not the same for all. The result has it for each contestant (`emptyFrame`). The rule takes the times as they are, with nothing subtracted.
- **One pixel outside the surface changes in every frame, for all.** On a page without a surface Chrome waits 18 ms after a frame in which nothing changes. The pixel guards against that wait. With the surface of this trace the wait does not come: without the pixel the sum of the 200 updates changed by no more than a few percent, for every contestant.
- **Bytes** are all the script and style that the page loads, each file compressed by itself: raw, `gzip -9` and brotli. Ours are with `@getforma/core`, since Lit is in theirs. `withoutMarkdown` is the page without the lines for Markdown, for whoever does not need them.
- **Our two packages alone** are measured against their ceiling, as `scripts/agent-ui-size.mjs` does it.
- **Mutation records** are counted in a run without a clock, also inside shadow roots.
- **Memory** is the heap after garbage collection, after the first message and after 10,000 updates. For information.

Three profiles are measured. In `default` everyone has the validation it ships with, and only this one decides. In `strict` both ours and Lit have the standard's strict rules. In `slow` the processor is slowed down four times, as on a cheap phone.

### What changed after the first looks, and why

The rule is as it was before the first run. The clock was corrected three times after early numbers were seen, each time for all contestants:

- **The pixel**, so that no frame holds the wait of 18 ms.
- **A task before the frame.** React draws in a task of its own, and the clock stopped before its picture was complete.
- **The first state again before `stream` and `burst`.** The trace ends in the same state each time, so without a new drawing they would have ended where they began.

## The rule

- **Smaller:** our page has fewer bytes, gzip, than the decider's, and our two packages are under their ceiling.
- **Better** on a timing: our 95th percentile is below the decider's median.
- **Slower** on a timing: our median is above the decider's 95th percentile.
- **`continue`** if we are smaller, and slower on no timing. Anything else is **`stop`**, and so is a number that is missing. Then a person chooses between the options that the result names.

Percentiles are by nearest rank. The rule is applied to each of the six rounds, and to all of them together. One round in which we are slower is enough to be slower, and better means better in every round. So one noisy round cannot hide a loss.

## What it does not say

It is one screen, one browser and one computer. There is no network: a page that is four times larger also takes longer to arrive, and no timing here has that. Nobody types or scrolls. The pages have the look that each package brings, so style and layout are not the same work for all. While `hasStylesheet` in the result is `false`, ours has no stylesheet and less to do, so the run that decides refuses to start without one.

## Change a version

Write the exact version into `contestants/package.json`, then `npm install --package-lock-only --ignore-scripts` in that folder. Read the README of the new version, bring the page in line with it, and correct the table above.
