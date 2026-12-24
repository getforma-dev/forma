# Changelog

## [Unreleased]

- Start the package: A2UI 1.0 for the browser, on the experimental 0.x line.
- Types for every A2UI 1.0 message, common type, capability and catalog document, and the standard's 14 error codes, generated from the official schemas. `@getforma/a2ui/basic` has the types of the Basic Catalog's components and functions.
- Check tables generated from the same schemas, for the engine. The Basic Catalog's are a module of their own.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all. It does not yet call a function, or draw.
- Checks before a message is applied: its schema, the settings of each component and the arguments of each call against their own catalogs, and the tree that the surface would have. `FORMA_VALIDATION` is the default. It takes a surface that is still arriving, and refuses an unknown component, an unknown function and a cycle. `STRICT_VALIDATION` and `PERMISSIVE_VALIDATION` are upstream's. Each rule is a setting, of a processor or of one `processMessages` call.
- `MessageProcessor.complete()`, for the end of a run: it reports a missing root, children that did not arrive and components that nothing reaches.
- Caps that no setting moves: 50 levels, 10,000 components, 10,000 drawn nodes with every row of every list, 32 surfaces.
- `catalogFromDocument` in `@getforma/a2ui/testing`: a catalog from its JSON Schema document.
