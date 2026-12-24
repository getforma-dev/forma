# Changelog

## [Unreleased]

- Start the crate, on the experimental 0.x line.
- serde types for the A2UI 1.0 messages in both directions, the common types, the capabilities, the catalog document and the error codes, generated from the official schemas. A component stays open data beside its id, type and catalog id.
- A check table and a checker for what a type cannot carry.
- `Catalog::from_json`: a catalog document read and compiled once. An unknown reference, keyword or format is an error at load, and nothing is fetched.
- `check_message`, `check_component` and `check_call`: every reason a page would refuse a message, with the standard's code, a JSON Pointer and the component id. `references`, `nested_calls` and `read_older_keys` beside them.
- The generated check table is `forma_a2ui::table`.
- `Validator`: holds each surface of a page and checks every message against it before it is sent, with `ValidationConfig` and `complete` for the end of a run. `refusal_of` makes one report of several problems.
- A reserved key and a malformed binding are also refused in a component's plain data, as in the browser.
- The conformance harness for the validator's side: 369 of upstream's cases pass, and the pending list names the rest.
- The conformance harness for the validator's side: 190 of upstream's cases pass, and the pending list names the rest.
- `ServedCatalogs`: the catalogs that a page and a server have in common, in the page's order. An older version is served until a moment the application states. Nothing in common is `CATALOG_NOT_FOUND`. Upstream's 13 cases on agreeing about catalogs pass.
- The `agent` feature, off by default: `ModelKit` makes the system text and one tool from a catalog, and `draw` asks a model, checks the answer and has it corrected at most twice. An answer is drawn whole or not at all. The application implements `Provider`; the crate makes no network call. Its own data goes to the page under `/app`, and the model gets only the shape of it. `Recorded` answers from a list, for tests.
