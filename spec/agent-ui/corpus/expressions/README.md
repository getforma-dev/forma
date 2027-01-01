# What an expression stands for, on the page and on a server

One corpus for two evaluators: the engine of `@getforma/a2ui` in the browser, and `forma_a2ui::eval` on a server (FORMA-508). A page takes over HTML that a server wrote only when both came to the same values ([SSR.md](../../../../docs/design/agent-ui/SSR.md), section 3).

| File | What it is | Who writes it |
|---|---|---|
| `cases.json` | Expressions with the value or the error that each has to give, and check rules with their results | People |
| `grammar.json` | What 21,000 random expressions are made of | People |
| `answers.txt` | What the page gives for each of them, and what it costs | The page's test, with `-u` |
| `matches.txt` | Whether the page matches a random value with each of the 25,000 patterns of `scripts/a2ui-regex-patterns.mjs` | The page's test, with `-u` |
| `views.json` | Random values and rules, and the props that the page gives a view for them | The page's test, with `-u` |

To write the recorded files anew after a change of the page: `npx vitest run tests/functions/corpus.test.ts tests/renderer/view-corpus.test.ts -u` in `packages/a2ui`. Read what changed before you commit it: a new answer of the page is a new answer that every server has to give.

## `cases.json`

Every case has the same `data`, the language `locale` and the time zone `timeZone`. The catalogs are the Basic Catalog, which is the surface's default, and `own`.

| Key | Meaning |
|---|---|
| `value`, or `rules` | The expression, or the value of `@checks` |
| `path`, `index` | The row of a template that it stands in. Without them it is the root |
| `catalog` | Another default of the surface. `null` is none |
| `expect` | What it stands for. For rules, those that did not pass; `failed` is the code of one that could not be worked out |
| `code` | The standard's code for its failure |
| `values` | For rules, how many values both sides look at |
| `late` | `true` when it reaches a function that a server leaves to the page. The page has to give `expect` or `code`, and a server has to say that it is late |

## `views.json`

| Key of a case | Meaning |
|---|---|
| `values` | The data. Each setting is bound to the place with its name |
| `written` | Settings that the component holds as they stand. Entries of these lists are bound, some to a place where nothing is |
| `derive` | The rules |
| `props` | What the page gives the view |
| `cost` | What bringing the settings to their types counted: characters, values, rows |

## The random ones

`grammar.json` has a list of rules for each name. Start with `start`, take one rule at random, and replace each `<name>` in it in the same way, one level deeper. After `levels` levels only the rules without a `<name>` are left, where there are any. The numbers come from a xorshift on 32 bits that starts with `seed`, and the first one of each expression chooses its row from `scopes`.

A line of `answers.txt` is the JSON of the value, `late` or the code of the failure, then the characters that functions worked on, then the values that were looked at. The cost is part of the answer, because both sides have to give up at the same place. Nothing before the first blank is `undefined`: a path that leads nowhere. The lines with a `#` are every thousandth expression.

In these answers a function that a server does not compute is late on the page too, as it will be while the page takes a server's drawing over.

The first line of `matches.txt` has one letter for each pattern: `y` for a match, `n` for none, `.` for a pattern that is refused. The second line has the work for each thousand of them.

## What the data never has

- **Another order of names than the sorted one.** The data of a surface has no order of names in `forma-a2ui`, which writes them sorted, and the page reads what the server wrote. JavaScript then puts whole numbers first, and so does the evaluator.
- **Half of a surrogate pair.** JSON can hold one as an escape and JavaScript keeps it, but a text in Rust cannot, so no server that uses `serde_json` has one in its data. Nothing that is computed there makes one either.

- **A number past the largest double.** `JSON.parse` makes `Infinity` of `1e999`, and `serde_json` refuses it. A template that has one fails on both sides.

## Tests

| Side | Test |
|---|---|
| Rust | `crates/forma-a2ui/tests/eval.rs`, with `tests/eval/pairs.rs` for the random expressions and `tests/eval/view.rs` for the views |
| Browser | `packages/a2ui/tests/functions/corpus.test.ts`, `packages/a2ui/tests/renderer/view-corpus.test.ts` |
