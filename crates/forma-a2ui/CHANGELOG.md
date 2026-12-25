# Changelog

## [Unreleased]

- Start the crate, on the experimental 0.x line.
- serde types for the A2UI 1.0 messages in both directions, the common types, the capabilities, the catalog document and the error codes, generated from the official schemas. A component stays open data beside its id, type and catalog id.
- A check table and a checker for what a type cannot carry.
- `Catalog::from_json`: a catalog document read and compiled once. An unknown reference, keyword or format is an error at load, and nothing is fetched.
- `check_message`, `check_component` and `check_call`: every reason a page would refuse a message, with the standard's code, a JSON Pointer and the component id. `references`, `nested_calls` and `read_older_keys` beside them.
- The generated check table is `forma_a2ui::table`.
- `Validator`: holds each surface of a page and checks every message against it before it is sent, with `ValidationConfig` and `complete` for the end of a run. `refusal_of` makes one report of several problems.
- `Surface::component` and `Surface::add` refuse a pattern of `regex` that a page would not run. Before, the surface was painted, and the field said that it could not be checked.
- `check_pattern`: whether a page runs a pattern of the `regex` function, by the standard's dialect and safety check. The model kit asks it about each pattern that a model writes, and sends a refused one back.
- `Surface`: components with their actions, and data, checked while they are added and written as one `createSurface`.
- `diff`: the least that takes a page from one surface to the next, or a full paint. Its messages are applied to the old surface before it gives them back.
- `IssuedActions`, `decode_action` and `take_once`: only an action that a surface of this thread offers now is taken, with the context it was offered with, and held to what the catalog declares in `dev_getforma_actions`.
- `read_message` reads any message of a page, and `read_data_model` the data it returns, up to 1,048,576 bytes and only for a surface that was created to return it.
- A reserved key and a malformed binding are also refused in a component's plain data, as in the browser.
- A `@path` or a `@call` where a catalog asks for an object of settings is refused, as in the browser, also when the catalog leaves that object open.
- A key beside `extensions` in the metadata of a message is refused with any settings, as in the browser.
- The conformance harness for the validator's side: every case of upstream's that the profile takes on passes. [CONFORMANCE.md](../../docs/design/agent-ui/CONFORMANCE.md) has the counts.
- `ServedCatalogs`: the catalogs that a page and a server have in common, in the page's order. An older version is served until a moment the application states. Nothing in common is `CATALOG_NOT_FOUND`. Upstream's 13 cases on agreeing about catalogs pass.
- `read_renderer_capabilities` reads what a page declares, and `ServedCatalogs::agent_capabilities` is what this server declares: the catalogs it serves, and that it accepts none that a page describes (FORMA-479).
- The feature `agui`, off by default: surfaces in the runs of `forma-ag-ui` (FORMA-484). `PageRequest` reads what a request says about its page: the catalogs both have, a press, the returned data, error reports, and whether the page wants changes only. `PageSurfaces` makes the full paint or the change that takes the page to the next surface, and paints in full when the page would refuse a change. `examples/surface_server.rs` is a whole server.
- `PageSurfaces::remove_again` sends the removals once more that a page may have lost with its connection. Returned data of a surface that the thread does not have no longer costs the data of the others, and a refused press on a surface that the thread has brings a full paint (FORMA-484).
- `IssuedActions::issue_state` records what a surface offers that a `Validator` holds, such as one a model wrote. Only components that the root reaches offer anything.
- The `agent` feature, off by default: `ModelKit` makes the system text and one tool from a catalog, and `draw` asks a model, checks the answer and has it corrected at most twice. An answer is drawn whole or not at all. The application implements `Provider`; the crate makes no network call. Its own data goes to the page under `/app`, and the model gets only the shape of it. `Recorded` answers from a list, for tests.
- The `build` feature, off by default: `build::write_builders` writes Rust builders from a catalog document, for a build script. What is not in the catalog does not compile, and neither does a required setting that was forgotten. `Surface::add` takes them and ends in `Surface::component`. `typed` has what their settings take: a value, a `path`, or a call. An event that a catalog declares in `dev_getforma_actions` binds its own context (FORMA-502).
- `PageSurfaces::of` and `keep`: a thread keeps what its surfaces offer, so it goes when the thread is deleted or expires, and after a replay the server knows the surfaces that its page was given (FORMA-520). `PageRequest::shown` is `None` for a page that has not the thread's last run. After 256 messages with changes a surface is painted in full.
- `PageSurfaces::show` refuses a surface whose full paint is over 1,048,576 bytes, before anything is recorded and also when little of it changed: a page reads no larger event.
- `PageSurfaces::show` sends a full paint once its changes since the last one hold more than 50,000 JSON values: a page refuses a change that fills an activity past 100,000. It counts from what the thread was shown.
- `PageSurfaces` and `IssuedActions` read what a later version of this crate saved, so a release can be taken back.
- The `eval` feature, off by default: `eval::resolve_dynamic` works out what a setting stands for, and `eval::evaluate_checks` what its check rules say, with the answers of a page. `fit` brings a value to its declared type, and `derive` adds the keys, states and rules of a view. Nine functions of the Basic Catalog run; what needs the browser's language data is late. One `Budget` holds the work of a drawing (FORMA-508).
