# What a text is when it is read as Markdown, on the page and on a server

One corpus for two readers: `packages/a2ui/src/basic/markdown.ts` in the browser, and `crates/forma-a2ui/src/markdown.rs` on a server (FORMA-622). The Text of the Basic Catalog draws the small part of Markdown that an agent writes, and a server writes the same elements into the first HTML. A page takes that HTML over only when both made the same of the text ([SSR.md](../../../../docs/design/agent-ui/SSR.md), section 2).

| File | What it is | Who writes it |
|---|---|---|
| `cases.json` | The texts, each once | People |
| `drawn.json` | What the page makes of each text | The page's test, with `-u` |

To write `drawn.json` anew after a change of the page: `npx vitest run tests/basic/markdown-corpus.test.ts -u` in `packages/a2ui`. Read what changed before you commit it: a new answer of the page is a new answer that every server has to give.

## `drawn.json`

| Key of a case | Meaning |
|---|---|
| `text` | The text, as an agent sends it |
| `tree` | What the reader makes of it: a text, or `{ "tag", "nodes" }` with `start` for an ordered list that begins elsewhere than at 1 |
| `block` | What stands in the element of a Text: the tree, or the words of a paragraph that is alone and has nothing but words. Nothing for a text without words |
| `phrasing` | The same in a place that takes no block, such as a Button: the words of each block on a line of their own, with their emphasis and their code |
| `counted` | What the text counts for in the room of a surface, in a block place and in a phrasing place: its length in UTF-16 units, and 1,000 for each element that the reader made, but for the first where no element of a block is drawn |

A NUL in a text is U+FFFD before it is read, as in every text that the page writes.

## What the texts are

Words alone, with the spaces and line ends that a reader takes away. Each kind of element, alone and inside the others. Marks that do not match, in the order that CommonMark gives them. What looks like a mark and is none: `snake_case`, `2 * 3`, `#a`. Letters, digits and signs of other scripts beside a `_`, also a character past U+FFFF, of which a page sees half. HTML, addresses and the marks of a server's HTML, which stay text. Links and pictures, which are their words. Lists up to twelve deep, of which eight are drawn. Fences that close, that never close and that are no fences. Lines that end at a character which only some readers call a line end.

## What the texts never have

- **Half of a surrogate pair.** JSON can hold one as an escape and JavaScript keeps it, but a text in Rust cannot, so no server that uses `serde_json` has one.
- **More than 100,000 characters.** Such a text is not read. A test on each side makes one.

## The random ones

`e2e/agent-ui/fuzz.test.mjs` changes these texts at random and asks both readers for the tree of each: "the page and the server read one text as Markdown". `FUZZ_SECONDS` makes the run longer.

## Tests

| Side | Test |
|---|---|
| The page | `packages/a2ui/tests/basic/markdown-corpus.test.ts`, which records; `tests/basic/markdown.test.ts` for the reader's bounds |
| Rust | `crates/forma-a2ui/tests/markdown.rs` for the tree and the bounds; `tests/ssr/text.rs` for `block`, `phrasing` and `counted`, and for the HTML |
| Both, in a browser | `packages/a2ui/e2e/server-parity.spec.ts`, the group "Texts with Markdown": each text from the server and from the page, node by node |
