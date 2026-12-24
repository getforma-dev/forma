# Changelog

## [Unreleased]

- Start the package: A2UI 1.0 for the browser, on the experimental 0.x line.
- Types for every A2UI 1.0 message, common type, capability and catalog document, and the standard's 14 error codes, generated from the official schemas. `@getforma/a2ui/basic` has the types of the Basic Catalog's components and functions.
- Check tables generated from the same schemas, for the engine. The Basic Catalog's are a module of their own.
- The engine, in `@getforma/a2ui/engine`: `MessageProcessor`, surfaces with a tracked read for each property of a component, the data model with subscriptions by path, bindings, event actions, and one report for everything that goes wrong. A message is applied whole or not at all.
- Checks before a message is applied: its schema, the settings of each component and the arguments of each call against their own catalogs, and the tree that the surface would have. `FORMA_VALIDATION` is the default. It takes a surface that is still arriving, and refuses an unknown component, an unknown function and a cycle. `STRICT_VALIDATION` and `PERMISSIVE_VALIDATION` are upstream's. Each rule is a setting, of a processor or of one `processMessages` call.
- `MessageProcessor.complete()`, for the end of a run: it reports a missing root, children that did not arrive and components that nothing reaches.
- A `@path` or a `@call` where a catalog asks for an object of settings is refused, in a component and in the arguments of a call, also when the catalog leaves that object open.
- Caps that no setting moves: 50 levels, 10,000 components, 10,000 drawn nodes with every row of every list, 32 surfaces.
- One call of `processMessages` has a budget of work, counted and never timed. Thousands of small messages that are each dear to judge end in one report instead of a page that hangs.
- `@getforma/a2ui/define` and `@getforma/a2ui/build`: declare a catalog of your own components in TypeScript, or take a document that someone else wrote, and `writeCatalog` writes its document, its types, its page, its notes for the server and its text for a model. A mistake is reported in words, with its file, line and column.
- `createCatalog` and `component` in `@getforma/a2ui`: what a generated page calls. Each setting reaches a view in its declared type, whatever the agent bound it to, and a change runs only what reads it. In development a value that does not fit is reported once, as a warning. A function in a view's `derive` that throws is reported too, and gives its first value.
- Two-way binding: a handler's `set` writes to the path that the agent bound. What a person is typing is never overwritten. The field shows what the data holds when they leave it. A slider, a checkbox and a list to pick from follow the data at once, and a slider keeps its value when its range changes.
- `@checks` reach a view as `invalid`, `error` and `hint`.
- A component may stand in a row of a list setting, as in a tab. When the row moves, the component moves with it.
- `mediaOrigins`, an option of `mountSurface` and `renderSurfaces`: where pictures, sound and films may come from. The default is the page's own origin.
- `createBasicCatalog` in `@getforma/a2ui/basic`: the Basic Catalog with parts of your own.
- A setting that a catalog document types as a `ComponentId`, and an action in a union, keep their meaning in a generated table. Before, a missing child or a cycle through such a setting was not found.
- `catalogFromDocument` in `@getforma/a2ui/testing`: a catalog from its JSON Schema document.
- The renderer, in `@getforma/a2ui`: `mountSurface` and `renderSurfaces` draw a surface inside a labelled frame and keep it in step, so that a change touches only what it is about. A component that throws leaves an empty place and is reported. One surface draws at most 10,000 components and 10,000,000 characters of text.
- `basicCatalog` in `@getforma/a2ui/basic`, with Text, Row, Column, List, Card and Button in their simplest form, each with its `weight`. The other twelve are known and not drawn yet.
- `describeView` in `@getforma/a2ui/testing`: the tree that a view shows.
- Functions: `{"@call": ...}` in a property, in an argument, in a `${...}` template and as an action, each in the catalog it belongs to, with the caller rule, the gesture rule and one budget for a whole evaluation. `evaluateChecks` runs the `@checks` of a component, and `coerce` gives a resolved value the type its table asks for.
- The 14 functions of the Basic Catalog. They format in the locale of the page. `openUrl` takes complete http and https addresses, runs only in a gesture, opens one window for a press, and asks `onOpenUrl` first. Neither a pattern of `regex` nor a large text can hang a page. They come with `basicCatalog`.
- Metadata of surfaces, components and actions is kept as it is sent, whether an extension is known or not. Its keys are held to the standard's identifier rule.
- A list of messages may come in the wrapper `{"messages": [...]}`. The older names `catalogId`, `metadata`, `accessibility` and `checks` on a component are read as those with `@`, unless its catalog has a setting of that name.
- A catalog for another version of the protocol is not one of the page: what names it is refused with `CATALOG_NOT_FOUND`.
- `writeCatalog` refuses other content under an id whose document is kept in `published/`, a changed sentence included. It carries the code `FORMA_E_CATALOG_PUBLISHED`. It says what changed and which id to use. A catalog's id must carry a version. A version that another catalog was released under is refused too.
- An action holds at most 50,000 values and 1 MiB. The rules of one `@checks`, and the bindings of one value, share the characters that their functions may work on. The failure of a template or a path that a function made from the data is reported without its words.
- What a page tells the agent about itself (FORMA-479): `getRendererCapabilities` gives the ids of its catalogs, preferred first, and their documents only when asked, through `Catalog.document`. `getRendererDataModel` gives a copy of the data of each surface that was created with `sendDataModel`, and of no other.
- `createSurfaceBridge` in `@getforma/a2ui/ag-ui` (FORMA-484): draws the surfaces that a run of `@getforma/ag-ui` brings, and says in the next request what the agent needs to know: the press, the catalogs, the returned data, what went wrong, and whether the page still shows what the server painted. After a run that did not finish it asks for a full paint. A repeated paint keeps the surface where it can, so focus and cursor stay. `statuses()` lists the activities that have a status in place of a surface. It has no DOM, and `@getforma/ag-ui` is an optional peer.
- The bridge leaves returned data out of a request when it holds more than 50,000 values, because a server refuses a request with too many. When a restated conversation changes or drops an activity, its surface goes to the last activity that makes it, as on a page that is loaded with that conversation (FORMA-484).
- `MessageProcessor.catalogs`, `fresh()` and `report()`, for whatever carries the messages.
- A drawing holds at most 20,000 components, drawn or not, whoever writes the rows.
- A child list in a `createShow` lets go of its data when it closes, and not only when its component leaves.
- A `surfaceId` with half of a character is refused, and a path with one no longer keeps a field from being drawn.
- The bridge counts the press and the returned data together. When both do not fit into a request, the press goes and the data stays.
