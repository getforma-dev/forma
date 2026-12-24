# Changelog

## [Unreleased]

- Start the package: A2UI 1.0 for the browser, on the experimental 0.x line.
- Types for every A2UI 1.0 message, common type, capability and catalog document, and the standard's 14 error codes, generated from the official schemas. `@getforma/a2ui/basic` has the types of the Basic Catalog's components and functions.
- Check tables generated from the same schemas, for the engine. The Basic Catalog's are a module of their own.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all. It does not draw yet.
- Checks before a message is applied: its schema, the settings of each component and the arguments of each call against their own catalogs, and the tree that the surface would have. `FORMA_VALIDATION` is the default. It takes a surface that is still arriving, and refuses an unknown component, an unknown function and a cycle. `STRICT_VALIDATION` and `PERMISSIVE_VALIDATION` are upstream's. Each rule is a setting, of a processor or of one `processMessages` call.
- `MessageProcessor.complete()`, for the end of a run: it reports a missing root, children that did not arrive and components that nothing reaches.
- A `@path` or a `@call` where a catalog asks for an object of settings is refused, in a component and in the arguments of a call, also when the catalog leaves that object open.
- Caps that no setting moves: 50 levels, 10,000 components, 10,000 drawn nodes with every row of every list, 32 surfaces.
- One call of `processMessages` has a budget of work, counted and never timed. Thousands of small messages that are each dear to judge end in one report instead of a page that hangs.
- `@getforma/a2ui/define` and `@getforma/a2ui/build`: declare a catalog of your own components in TypeScript, or take a document that someone else wrote, and `writeCatalog` writes its document, its types, its page, its notes for the server and its text for a model. A mistake is reported in words, with its file, line and column. The generated page needs `createCatalog`, which is still to come.
- `catalogFromDocument` in `@getforma/a2ui/testing`: a catalog from its JSON Schema document.
- Functions: `{"@call": ...}` in a property, in an argument, in a `${...}` template and as an action, each in the catalog it belongs to, with the caller rule, the gesture rule and one budget for a whole evaluation. `evaluateChecks` runs the `@checks` of a component, and `coerce` gives a resolved value the type its table asks for.
- Metadata of surfaces, components and actions is kept as it is sent, whether an extension is known or not. Its keys are held to the standard's identifier rule.
- A list of messages may come in the wrapper `{"messages": [...]}`. The older names `catalogId`, `metadata`, `accessibility` and `checks` on a component are read as those with `@`, unless its catalog has a setting of that name.
- A catalog for another version of the protocol is not one of the page: what names it is refused with `CATALOG_NOT_FOUND`.
- The 14 functions of the Basic Catalog. They format in the locale of the page. `openUrl` takes complete http and https addresses, runs only in a gesture, opens one window for a press, and asks `onOpenUrl` first. Neither a pattern of `regex` nor a large text can hang a page. They reach an application with the Basic Catalog's components.
- `writeCatalog` refuses other content under an id whose document is kept in `published/`, a changed sentence included. It says what changed and which id to use. A catalog's id must carry a version. A version that another catalog was released under is refused too.
