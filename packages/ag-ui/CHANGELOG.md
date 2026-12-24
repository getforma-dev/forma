# Changelog

## [Unreleased]

- Start the package: AG-UI 1.0 for the browser, on the experimental 0.x line.
- Types for every AG-UI 1.0 definition and the check tables for events, run input and capabilities, generated from the official schema (FORMA-465). The types are exported from the base entry.
- The stream reader (FORMA-469): `createAgUiClient` sends a run to the page's own origin and reads the answer through middleware, enforcement and the standard's order, into `createRunStore`. Families for text messages, steps, activities and state, each imported by name. Caps on every size and count, two timeouts, and a stop when the page goes away. One client serves one thread. A flood of events never keeps the page from its timers and presses for long. `replayFetch` in `@getforma/ag-ui/testing` answers with events of your own.
- Interrupts (FORMA-472): `interrupts()` keeps what a run stopped to ask, `selectInterrupts` reads it, and `resume` builds the answer. A request that does not answer all of it, once each and in time, is not sent. A family may refuse a request through `checkRequest`.
