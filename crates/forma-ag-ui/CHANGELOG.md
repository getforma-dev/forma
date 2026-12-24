# Changelog

## [Unreleased]

- Start the crate, on the experimental 0.x line.
- `types`, `schema` and `check`: serde types for events, messages, run input, state and capabilities, and the check table for what a type cannot carry, generated from the official schema (FORMA-465).
- `Run` writes a run in order: it sends `RUN_STARTED` and the version itself, `Sequencer` refuses every event that breaks an order rule of AG-UI 1.0, and a run that is dropped still ends its stream (FORMA-466).
- `sse::frame` and, with the `axum` feature, `RunStream`: a run as an Axum response, through a channel of 64 events, cancelled when the page goes away, stalls or presses stop (FORMA-466).
- `Run::interrupt` ends a run with what it asks, and `PendingInterrupts::answer` takes the next request's `resume` list whole or refuses it with the reason. When nothing is pending it ignores the entries and names them, so a page that missed the response to its answer is not locked out. `rfc3339` writes an expiry (FORMA-472).
