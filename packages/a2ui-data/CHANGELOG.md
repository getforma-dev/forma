# Changelog

## [Unreleased]

- A `Figure` keeps an amount below 0 on one line with its sign, in the sentence and in the number (FORMA-633). On a telephone the line broke behind the sign, and "€10,920.00" stood below as an amount above 0. The text is as before, also when it is copied. With text at 200 % on a narrow screen the number is smaller outside of a Row too. A server needs the views of the same version. From right to left the arrow of a sentence in English has its space on the side of the words.
- `weight` for a `Table` and a `Figure`: their share of a Row or a Column, as every component of the Basic Catalog has it, in the page and in the first HTML. A server needs the views of the same version. And a table in a Row without a weight has a width: it takes what the others leave, and goes to the next line on a narrow screen. Before, it had none and nobody saw it. In a Column or a List it takes the whole width, whatever their `align`, and so does a Card that holds one (FORMA-620).
- The browser tests run in Chromium, Firefox and WebKit: `npm run test:engines`. A Table and a Figure are the same in the three, also the shade that shows from right to left that a table has more to the side, which stood at the wrong end in Safari (FORMA-631).
- Start the package: the catalog "Forma Data" for A2UI 1.0, on the experimental 0.x line beside `@getforma/a2ui`. Its id is `https://getforma.dev/a2ui/catalogs/data/v1/catalog.json`.
- `Table`: rows and columns of data that the application placed, as a `<table>` with a caption and a heading for each column and row. Numbers and days are written in the person's language, a number with its unit and with every decimal that it was given. An empty cell is a dash, read out as "no value". The table scrolls sideways when it must, and its first column stays.
- Sorting by a press on a heading, as an action: the application sends the rows in the new order, and the mark on a heading is how the rows stand. A button for more rows while the data says that there are more.
- `Figure`: one number with its name, and its change from the period before, worked out from the two numbers: "up 6.4% from week 49 (45,310)".
- Both are in the first HTML of a server, with every number as text and its unit in sight, by the same views that the page draws with. `./views.json` has them for the Forma build: `catalogs: ['@getforma/a2ui-data']`.
- `createDataCatalog({ words })`: the catalog's own words in another language.
- `data.css`: the look, from the properties of the page that `basic.css` reads.
- A model draws a `Table` and a `Figure` beside the components of the Basic Catalog (FORMA-605): the model kit of `forma-a2ui` takes this catalog as a second one, and tells a model one line about each table that the application placed, with no cell in it. Nothing in this package changed for it.
