# Changelog

## [Unreleased]

- Start the crate, on the experimental 0.x line.
- `types`, `schema` and `check`: serde types for events, messages, run input, state and capabilities, and the check table for what a type cannot carry, generated from the official schema (FORMA-465).
- `Run` writes a run in order: it sends `RUN_STARTED` and the version itself, `Sequencer` refuses every event that breaks an order rule of AG-UI 1.0, and a run that is dropped still ends its stream (FORMA-466).
- `sse::frame` and, with the `axum` feature, `RunStream`: a run as an Axum response, through a channel of 64 events, cancelled when the page goes away, stalls or presses stop (FORMA-466).
- `RunRequest`, an Axum extractor for a run request that believes nothing the client sends: cross-site requests are refused before the body is read, history comes from the server's `ThreadStore` by owner and thread, and state, tools, context and forwarded properties are taken only as `DefaultTrustPolicy` allows them. `Limits` and `RunBudget` bound what one owner can ask for (FORMA-467).
- `ThreadStore` and `MemoryThreadStore` keep the conversations, and `ThreadSink` writes a run into its thread (FORMA-467).
