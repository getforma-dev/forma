// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { component, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { EntryProps, AmountProps, SectionsProps, PanelsProps, PopupProps, PhotoProps, SheetProps } from './types.js';
import { Entry, on as entryOn, derive as entryDerive } from '../Entry.js';
import { Amount, on as amountOn } from '../Amount.js';
import { Sections, on as sectionsOn } from '../Sections.js';
import { Panels } from '../Panels.js';
import { Popup, on as popupOn } from '../Popup.js';
import { Photo } from '../Photo.js';
import { Sheet, derive as sheetDerive } from '../Sheet.js';

export const parts: CatalogParts = {
  id: 'https://example.com/catalogs/controls/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 */ { t: 'integer' },
    /* 61 */ { v: ['good', 'bad', 'plain'] },
    /* 62 EntryComponent */ { p: { id: 1, component: 'Entry', label: 2, value: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, '@checks': 55, secret: 5 }, q: 4, c: 1 },
    /* 63 AmountComponent */ { p: { id: 1, component: 'Amount', label: 2, value: 12, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 64 SectionsComponent */ { p: { id: 1, component: 'Sections', sections: 65, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 3, c: 1 },
    /* 65 */ { t: 'array', i: 66 },
    /* 66 */ { p: { title: 2, child: 46 }, q: 2, c: 1 },
    /* 67 PanelsComponent */ { p: { id: 1, component: 'Panels', panels: 68, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, footer: 70 }, q: 3, c: 1 },
    /* 68 */ { t: 'array', i: 69 },
    /* 69 */ { p: { id: 0, title: 2, body: 46, notes: 47 }, q: 3, c: 1 },
    /* 70 */ { t: 'array', i: 46 },
    /* 71 PopupComponent */ { p: { id: 1, component: 'Popup', title: 2, content: 46, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 72 PhotoComponent */ { p: { id: 1, component: 'Photo', source: 73, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, words: 2, others: 74 }, q: 3, c: 1 },
    /* 73 */ { u: [0, 3], r: 'value', w: 'media' },
    /* 74 */ { u: [75, 3], r: 'value' },
    /* 75 */ { t: 'array', i: 76 },
    /* 76 */ { p: { id: 0, source: 77 }, q: 2, c: 1 },
    /* 77 */ { t: 'string', w: 'media' },
    /* 78 SheetComponent */ { p: { id: 1, component: 'Sheet', title: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, count: 79, price: 12, size: 80, tone: 61, paid: 14, open: 5, tags: 44, buyer: 82, lines: 84 }, q: 3, c: 1 },
    /* 79 */ { u: [60, 3], r: 'value' },
    /* 80 */ { u: [81, 3], r: 'value' },
    /* 81 */ { t: 'string', v: ['small', 'large'] },
    /* 82 */ { m: { name: 83, '@path': 6, '@call': 4 }, r: 'value' },
    /* 83 */ { p: { name: 0, age: 60 }, q: 1, c: 1 },
    /* 84 */ { u: [85, 3], r: 'value' },
    /* 85 */ { t: 'array', i: 86 },
    /* 86 */ { p: { id: 0, amount: 13, text: 0, tone: 61, sent: 5, by: 87, marks: 89, steps: 90 }, q: 2, c: 1 },
    /* 87 */ { p: { name: 0, tone: 88 }, q: 1, c: 1 },
    /* 88 */ { v: ['good', 'bad'] },
    /* 89 */ { t: 'array', i: 13 },
    /* 90 */ { t: 'array', i: 91 },
    /* 91 */ { p: { text: 0 }, q: 1, c: 1 },
  ]),
  components: {
    Entry: /* @__PURE__ */ component<EntryProps>({
      at: 62,
      draw: Entry,
      on: entryOn,
      derive: {
        type: props => props.secret ? 'password' : 'text',
      },
      first: { length: 0 },
      later: entryDerive,
    }),
    Amount: /* @__PURE__ */ component<AmountProps>({
      at: 63,
      draw: Amount,
      on: amountOn,
    }),
    Sections: /* @__PURE__ */ component<SectionsProps>({
      at: 64,
      draw: Sections,
      on: sectionsOn,
      keys: { sections: '@index' },
      state: { open: '0' },
      derive: {
        'sections.selected': (props, row: SectionsProps['sections'][number]) => row.key === (props.sections.some(each => each.key === props.open) ? props.open : '0'),
      },
    }),
    Panels: /* @__PURE__ */ component<PanelsProps>({
      at: 67,
      draw: Panels,
      keys: { panels: 'id' },
    }),
    Popup: /* @__PURE__ */ component<PopupProps>({
      at: 71,
      draw: Popup,
      on: popupOn,
      state: { open: false },
    }),
    Photo: /* @__PURE__ */ component<PhotoProps>({
      at: 72,
      draw: Photo,
      keys: { others: 'id' },
    }),
    Sheet: /* @__PURE__ */ component<SheetProps>({
      at: 78,
      draw: Sheet,
      keys: { lines: 'id', 'lines.steps': '@index' },
      defaults: { tone: 'plain', open: true, 'lines.tone': 'plain', 'lines.by.tone': 'good' },
      derive: {
        'lines.tagged': (props, row: SheetProps['lines'][number]) => props.tags.some(each => each === row.id),
        'lines.shade': (props, row: SheetProps['lines'][number]) => row.tone === 'good' ? 1 : row.tone === 'bad' ? 2 : 0,
      },
      first: { 'lines.long': false },
      later: sheetDerive,
    }),
  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('./catalog.json', { with: { type: 'json' } }).then(module => module.default),
};

export const catalog = /* @__PURE__ */ createCatalog(parts);
