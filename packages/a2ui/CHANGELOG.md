# Changelog

## [Unreleased]

- Start the package: A2UI 1.0 for the browser, on the experimental 0.x line.
- Types for every A2UI 1.0 message, common type, capability and catalog document, and the standard's 14 error codes, generated from the official schemas. `@getforma/a2ui/basic` has the types of the Basic Catalog's components and functions.
- Check tables generated from the same schemas, for the engine. The Basic Catalog's are a module of their own.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all. It does not yet check a component against its catalog, call a function, or draw.
- `@getforma/a2ui/define` and `@getforma/a2ui/build`: declare a catalog of your own components in TypeScript, or take a document that someone else wrote, and `writeCatalog` writes its document, its types, its page, its notes for the server and its text for a model. A mistake is reported in words, with its file, line and column. The generated page needs `createCatalog`, which is still to come.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all. It does not yet check a component against its catalog, or draw.
- `catalogFromDocument` in `@getforma/a2ui/testing`: a catalog from its JSON Schema document.
- The renderer, in `@getforma/a2ui`: `mountSurface` and `renderSurfaces` draw a surface inside a labelled frame and keep it in step, so that a change touches only what it is about. A component that throws leaves an empty place and is reported.
- `basicCatalog` in `@getforma/a2ui/basic`, with Text, Row, Column, List, Card and Button in their simplest form. The other twelve are known and not drawn yet.
- `describeView` in `@getforma/a2ui/testing`: the tree that a view shows.
- Functions: `{"@call": ...}` in a property, in an argument, in a `${...}` template and as an action, each in the catalog it belongs to, with the caller rule, the gesture rule and one budget for a whole evaluation. `evaluateChecks` runs the `@checks` of a component, and `coerce` gives a resolved value the type its table asks for.
- The 14 functions of the Basic Catalog. They format in the locale of the page. `openUrl` takes complete http and https addresses, runs only in a gesture, opens one window for a press, and asks `onOpenUrl` first. Neither a pattern of `regex` nor a large text can hang a page. They come with `basicCatalog`.
- The 14 functions of the Basic Catalog. They format in the locale of the page. `openUrl` takes complete http and https addresses, runs only in a gesture, opens one window for a press, and asks `onOpenUrl` first. Neither a pattern of `regex` nor a large text can hang a page. They reach an application with the Basic Catalog's components.
- `writeCatalog` refuses other content under an id whose document is kept in `published/`, a changed sentence included. It says what changed and which id to use. A catalog's id must carry a version. A version that another catalog was released under is refused too.
