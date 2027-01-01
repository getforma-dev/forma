# Changelog

## [Unreleased]

- A page no longer goes blank when its reader comes back to the tab a second
  time, and a link to an address outside the routes works at every click
  (FORMA-658). The guard against reload loops allows one automatic reload for
  each address and reason in a tab, and it counted what the reader did as if
  the page had done it. So the second return to the tab left an empty page with
  "Recovery stopped. Refresh this page", the second click on such a link did
  nothing, and Back after a reload could show one page under the address of
  another. Now only what a page does by itself is counted. A click or a key
  press of the reader, a return to the tab, Back and Forward always get their
  fresh page, also where sessionStorage cannot be used. A loop is stopped as
  before.
- In the first second after the router starts, a return to the tab takes no
  fresh page: the page has just come from the server. Before, a quick second
  switch of tabs could leave it empty, and a browser that reports a return at
  each load cost every page a reload. With `checkContext` the check is asked
  as before.
- A page that stopped with "Recovery stopped. Refresh this page" takes a fresh
  page when its reader comes back to the tab. Before, it stayed empty until it
  was refreshed by hand.
- A reload that the router asks for also arrives where the address has a
  fragment, such as `/about#team`. Before, a return to the tab or Back to such
  an address emptied the page and loaded nothing.

## [3.2.0] - 2026-10-27

- Release optional owned routing with browser, generated-HTML and typed native
  adapters, persistent layouts, safe links, cancellation and history handling.
- Preserve islands within compatible native owner groups and ordinary document
  navigation across rendering profiles. Include typed actions, mutation
  uncertainty, context revocation, bounded recovery, focus and scroll behavior.
- Apply core's URL policy to `Link`, announce uncertain outcomes once, and remove
  the unused `PreparedView.focus` type field.

## Historical preparation checkpoints

## [Unreleased]

- Guard `Link` URLs with core's existing policy without requiring an ambient
  document when the caller supplies one.
- Avoid repeating the unknown-submission warning in the live region while
  retaining the persistent uncertainty marker and no-resend behavior.
- Remove the unused `PreparedView.focus` declaration before stable 3.2.
- Explain how islands and native navigation work together and how one
  application can use different rendering profiles across document boundaries.

The coordinated [3.2.0-rc.3 prerelease](https://github.com/getforma-dev/forma/releases/tag/v3.2.0-rc.3)
is published; the changes above are subsequent work. Stable 3.1.0 remains
available. The [dated publication outcome](../../docs/release/3.2-RC3-PUBLICATION.md)
supplements the historical preparation entry below.

## Original router development scope

- Add optional owned client navigation with ranked routes, persistent layouts,
  History API coordination, safe links, bounded speculation and three explicit
  browser/generated-HTML/native adapters.
- Integrate typed native owner branches and actions with core's optional scoped
  adoption entry and compiler/build navigation groups. Preserve ordinary SSR and
  static routes without router code.
- Add mutation-generation fencing, one-shot POST semantics, persistent unknown
  outcome handling, context revocation, bounded recovery and accessible status,
  focus and scroll behavior.
- Include source and real-browser regressions, packed release integration and an
  opt-in typed Rust starter. These capabilities are included in published RC2
  and RC3 and absent from stable Forma 3.1.0.

## [3.2.0-rc.3] - Prepared; publication pending

- Coordinate this package with the eight-package RC3 set. No package runtime
  behavior changes are introduced by these release-record and harness repairs.
- The finite router placeholder receipt and duplicate-work reduction require new
  exact-source qualification. Published RC2 and all historical entries remain
  unchanged. See [RC3 preparation](../../docs/release/3.2-RC3-PREPARATION.md) for
  evidence and remaining acceptance.
