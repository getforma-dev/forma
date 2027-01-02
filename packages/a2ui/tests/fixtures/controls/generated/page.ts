// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { componentParts, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { EntryProps, QuestionProps, AmountProps, LevelProps, ReferenceProps, PlayerProps, SectionsProps, PanelsProps, PopupProps, PhotoProps, SheetProps } from './types.js';
import { Entry, on as entryOn, derive as entryDerive } from '../Entry.js';
import { Question, on as questionOn, derive as questionDerive } from '../Question.js';
import { Amount, on as amountOn, derive as amountDerive } from '../Amount.js';
import { Level, on as levelOn, derive as levelDerive } from '../Level.js';
import { Reference, on as referenceOn } from '../Reference.js';
import { Player } from '../Player.js';
import { Sections, on as sectionsOn } from '../Sections.js';
import { Panels } from '../Panels.js';
import { Popup, on as popupOn } from '../Popup.js';
import { Photo } from '../Photo.js';
import { Sheet, derive as sheetDerive } from '../Sheet.js';

export const parts: CatalogParts = {
  id: 'https://example.com/catalogs/controls/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 */ { u: [0, 3], r: 'value', w: 'media' },
    /* 61 */ { t: 'integer' },
    /* 62 */ { v: ['good', 'bad', 'plain'] },
    /* 63 EntryComponent */ { p: { id: 1, component: 'Entry', label: 2, value: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, '@checks': 55, secret: 5 }, q: 4, c: 1 },
    /* 64 QuestionComponent */ { p: { id: 1, component: 'Question', question: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, '@checks': 55, answer: 2 }, q: 3, c: 1 },
    /* 65 AmountComponent */ { p: { id: 1, component: 'Amount', label: 2, value: 12, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 66 LevelComponent */ { p: { id: 1, component: 'Level', label: 2, value: 12, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, min: 13, max: 13, steps: 61 }, q: 4, c: 1 },
    /* 67 ReferenceComponent */ { p: { id: 1, component: 'Reference', name: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, link: 60, named: 14, copy: 2 }, q: 3, c: 1 },
    /* 68 PlayerComponent */ { p: { id: 1, component: 'Player', film: 60, sound: 60, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, still: 60, skipped: 5 }, q: 4, c: 1 },
    /* 69 SectionsComponent */ { p: { id: 1, component: 'Sections', sections: 70, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 3, c: 1 },
    /* 70 */ { t: 'array', i: 71 },
    /* 71 */ { p: { title: 2, child: 46 }, q: 2, c: 1 },
    /* 72 PanelsComponent */ { p: { id: 1, component: 'Panels', panels: 73, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, footer: 75 }, q: 3, c: 1 },
    /* 73 */ { t: 'array', i: 74 },
    /* 74 */ { p: { id: 0, title: 2, body: 46, notes: 47 }, q: 3, c: 1 },
    /* 75 */ { t: 'array', i: 46 },
    /* 76 PopupComponent */ { p: { id: 1, component: 'Popup', title: 2, content: 46, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 77 PhotoComponent */ { p: { id: 1, component: 'Photo', source: 60, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, words: 2, others: 78 }, q: 3, c: 1 },
    /* 78 */ { u: [79, 3], r: 'value' },
    /* 79 */ { t: 'array', i: 80 },
    /* 80 */ { p: { id: 0, source: 81 }, q: 2, c: 1 },
    /* 81 */ { t: 'string', w: 'media' },
    /* 82 SheetComponent */ { p: { id: 1, component: 'Sheet', title: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, kind: 'order', unit: 'kg', count: 83, price: 12, size: 84, tone: 62, paid: 14, open: 5, tags: 44, buyer: 86, lines: 88 }, q: 3, c: 1 },
    /* 83 */ { u: [61, 3], r: 'value' },
    /* 84 */ { u: [85, 3], r: 'value' },
    /* 85 */ { t: 'string', v: ['small', 'large'] },
    /* 86 */ { m: { name: 87, '@path': 6, '@call': 4 }, r: 'value' },
    /* 87 */ { p: { name: 0, age: 61 }, q: 1, c: 1 },
    /* 88 */ { u: [89, 3], r: 'value' },
    /* 89 */ { t: 'array', i: 90 },
    /* 90 */ { p: { id: 0, amount: 13, text: 0, tone: 62, sent: 5, by: 91, seal: 'sealed', marks: 93, steps: 94 }, q: 2, c: 1 },
    /* 91 */ { p: { name: 0, tone: 92 }, q: 1, c: 1 },
    /* 92 */ { v: ['good', 'bad'] },
    /* 93 */ { t: 'array', i: 13 },
    /* 94 */ { t: 'array', i: 95 },
    /* 95 */ { p: { text: 0 }, q: 1, c: 1 },
  ]),
  components: {
    Entry: /* @__PURE__ */ componentParts<EntryProps>({
      at: 63,
      draw: Entry,
      on: entryOn,
      derive: {
        type: props => props.secret ? 'password' : 'text',
      },
      first: { length: 0 },
      later: entryDerive,
    }),
    Question: /* @__PURE__ */ componentParts<QuestionProps>({
      at: 64,
      draw: Question,
      on: questionOn,
      first: { needs: { missing: 'answer' } },
      later: questionDerive,
    }),
    Amount: /* @__PURE__ */ componentParts<AmountProps>({
      at: 65,
      draw: Amount,
      on: amountOn,
      first: { given: false },
      later: amountDerive,
    }),
    Level: /* @__PURE__ */ componentParts<LevelProps>({
      at: 66,
      draw: Level,
      on: levelOn,
      defaults: { min: 0, max: 100 },
      first: { step: 'any' },
      later: levelDerive,
    }),
    Reference: /* @__PURE__ */ componentParts<ReferenceProps>({
      at: 67,
      draw: Reference,
      on: referenceOn,
    }),
    Player: /* @__PURE__ */ componentParts<PlayerProps>({
      at: 68,
      draw: Player,
      derive: {
        stop: props => props.skipped ? -1 : 0,
      },
    }),
    Sections: /* @__PURE__ */ componentParts<SectionsProps>({
      at: 69,
      draw: Sections,
      on: sectionsOn,
      keys: { sections: '@index' },
      state: { open: '0' },
      derive: {
        'sections.selected': (props, row: SectionsProps['sections'][number], has) => row.key === (has(props.sections, props.open, 'key') ? props.open : '0'),
      },
    }),
    Panels: /* @__PURE__ */ componentParts<PanelsProps>({
      at: 72,
      draw: Panels,
      keys: { panels: 'id' },
    }),
    Popup: /* @__PURE__ */ componentParts<PopupProps>({
      at: 76,
      draw: Popup,
      on: popupOn,
      state: { open: false },
    }),
    Photo: /* @__PURE__ */ componentParts<PhotoProps>({
      at: 77,
      draw: Photo,
      keys: { others: 'id' },
    }),
    Sheet: /* @__PURE__ */ componentParts<SheetProps>({
      at: 82,
      draw: Sheet,
      keys: { lines: 'id', 'lines.steps': '@index' },
      defaults: { unit: 'kg', tone: 'plain', open: true, 'lines.tone': 'plain', 'lines.by.tone': 'good' },
      derive: {
        'lines.tagged': (props, row: SheetProps['lines'][number], has) => has(props.tags, row.id),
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
