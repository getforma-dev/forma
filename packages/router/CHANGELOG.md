# Changelog

## [Unreleased]

## [3.2.1]

[Published package](https://www.npmjs.com/package/@getforma/router/v/3.2.1) ·
[Source and release record](https://github.com/getforma-dev/forma/releases/tag/router-v3.2.1)

- A page no longer goes blank when its reader comes back to the tab a second
  time, and a link to an address outside the routes works at every click
  (FORMA-658). The guard against reload loops allows one automatic reload for
  each address and reason in a tab, and it counted what the reader did as if
  the page had done it. So the second return to the tab left an empty page with
  "Recovery stopped. Refresh this page", the second click on such a link did
  nothing, and Back after a reload could show one page under the address of
  another. Now the guard knows three kinds of causes:
  - A click or a key press of the reader and a return to the tab start the
    count anew and always get their fresh page, also where sessionStorage
    cannot be used.
  - Back and Forward get their page however often an address was there before.
    Each takes one of the guard's 32 places, so a script that goes Back and
    Forward by itself is stopped when the 32 places are taken. The first view
    of a tab that was opened in the background is taken the same way.
  - Everything else is counted as before. A page that reloads by itself is
    stopped at the second time, and a page that was stopped stays empty with
    its message until it is refreshed.
- A return to the tab is a tab that was seen, left and shown again. A browser
  that reports "visible" by itself no longer costs a page its reload, and in
  the first second after the router starts a return takes no fresh page: the
  page has just come from the server. A tab that was opened in the background
  takes its fresh page at its first view. With `checkContext` the check is
  asked as before.
- A reload that the router asks for also arrives where the address has a
  fragment, such as `/about#team`. Before, a return to the tab or Back to such
  an address emptied the page and loaded nothing.
- A move to a fragment outside the router, by a link outside its root or by
  `location.hash`, is left to the browser, and nothing is loaded. Before, it
  was counted as a reload and could write "Recovery stopped" into the status
  region.
- This standalone patch works with the 3.2.0 framework. Follow the
  [installation steps](README.md#install) to update an affected app.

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
