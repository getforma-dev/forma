// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { componentParts, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { FigureProps, TableProps } from './types.js';
import { Figure, derive as figureDerive } from '../Figure.js';
import { Table, on as tableOn, derive as tableDerive } from '../Table.js';

export const parts: CatalogParts = {
  id: 'https://getforma.dev/a2ui/catalogs/data/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 FigureComponent */ { p: { id: 1, component: 'Figure', label: 2, figure: 61, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, weight: 13 }, q: 4, c: 1 },
    /* 61 */ { m: { value: 62, '@path': 6, '@call': 4 }, r: 'value' },
    /* 62 */ { p: { value: 13, text: 0, unit: 0, previous: 13, period: 0, good: 63, asOf: 0 }, q: 1, c: 1 },
    /* 63 */ { v: ['up', 'down', 'neither'] },
    /* 64 TableComponent */ { p: { id: 1, component: 'Table', title: 2, data: 65, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, sortBy: 2, descending: 14, sort: 50, more: 50, weight: 13 }, q: 4, c: 1 },
    /* 65 */ { m: { columns: 66, '@path': 6, '@call': 4 }, r: 'value' },
    /* 66 Dataset */ { p: { columns: 67, rows: 71, total: 75, asOf: 0, source: 0 }, q: 2, c: 1 },
    /* 67 */ { t: 'array', i: 68 },
    /* 68 */ { p: { key: 0, label: 0, kind: 69, unit: 0, sorted: 70 }, q: 2, c: 1 },
    /* 69 */ { v: ['text', 'number', 'date'] },
    /* 70 */ { v: ['none', 'ascending', 'descending'] },
    /* 71 */ { t: 'array', i: 72 },
    /* 72 */ { p: { key: 0, cells: 73, name: 0 }, q: 2, c: 1 },
    /* 73 */ { t: 'array', i: 74 },
    /* 74 */ { p: { value: 13, text: 0 }, c: 1 },
    /* 75 */ { t: 'integer' },
  ]),
  components: {
    Figure: /* @__PURE__ */ componentParts<FigureProps>({
      at: 60,
      draw: Figure,
      defaults: { 'figure.good': 'neither' },
      first: { said: '', change: '', below: '', rest: '', dir: '', unit: '', direction: 'none', tone: 'plain', read: '', lang: '' },
      later: figureDerive,
    }),
    Table: /* @__PURE__ */ componentParts<TableProps>({
      at: 64,
      draw: Table,
      on: tableOn,
      keys: { 'data.columns': 'key', 'data.rows': 'key', 'data.rows.cells': '@index' },
      defaults: { 'data.columns.kind': 'text', 'data.columns.sorted': 'none' },
      first: { 'data.rows.said': '', 'data.rows.cells.said': '', places: '', count: '', offer: '', whole: true, hint: '', read: '', lang: '' },
      later: tableDerive,
    }),
  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('./catalog.json', { with: { type: 'json' } }).then(module => module.default),
};

export const catalog = /* @__PURE__ */ createCatalog(parts);
