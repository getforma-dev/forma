# Changelog

## [Unreleased]

- Start the package: A2UI 1.0 for the browser, on the experimental 0.x line.
- Types for every A2UI 1.0 message, common type, capability and catalog document, and the standard's 14 error codes, generated from the official schemas. `@getforma/a2ui/basic` has the types of the Basic Catalog's components and functions.
- Check tables generated from the same schemas, for the engine. The Basic Catalog's are a module of their own.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all. It does not yet check a component against its catalog, call a function, or draw.
- `catalogFromDocument` in `@getforma/a2ui/testing`: a catalog from its JSON Schema document.
- The renderer, in `@getforma/a2ui`: `mountSurface` and `renderSurfaces` draw a surface inside a labelled frame and keep it in step, so that a change touches only what it is about. A component that throws leaves an empty place and is reported.
- `basicCatalog` in `@getforma/a2ui/basic`, with Text, Row, Column, List, Card and Button in their simplest form. The other twelve are known and not drawn yet.
- `describeView` in `@getforma/a2ui/testing`: the tree that a view shows.
