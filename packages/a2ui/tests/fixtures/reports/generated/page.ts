// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { componentParts, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { SummaryTableProps, PeriodPickerProps } from './types.js';
import { SummaryTable, on as summaryTableOn } from '../SummaryTable.js';
import { PeriodPicker, on as periodPickerOn, derive as periodPickerDerive } from '../PeriodPicker.js';
import { Trend } from '../Trend.js';

export const parts: CatalogParts = {
  id: 'https://example.com/catalogs/reports/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 Tone */ { v: ['good', 'bad', 'plain'] },
    /* 61 SummaryTableComponent */ { p: { id: 1, component: 'SummaryTable', title: 2, rows: 62, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, asOf: 2, selected: 2, select: 50 }, q: 4, c: 1 },
    /* 62 */ { u: [63, 3], r: 'value' },
    /* 63 */ { t: 'array', i: 64 },
    /* 64 */ { p: { id: 0, label: 0, total: 13, tone: 60, change: 65 }, q: 3, c: 1 },
    /* 65 */ { p: { percent: 13, direction: 66 }, q: 2, c: 1 },
    /* 66 */ { v: ['up', 'down', 'flat'] },
    /* 67 PeriodPickerComponent */ { p: { id: 1, component: 'PeriodPicker', periods: 68, chosen: 44, tone: 60, apply: 50, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, '@checks': 55, label: 2, mode: 70, most: 71, searchable: 5 }, q: 6, c: 1 },
    /* 68 */ { t: 'array', i: 69 },
    /* 69 */ { p: { name: 0, from: 0, to: 0 }, q: 2, c: 1 },
    /* 70 */ { v: ['one', 'several'] },
    /* 71 */ { t: 'integer' },
    /* 72 TrendComponent */ { p: { id: 1, component: 'Trend', points: 16, tone: 60, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
  ]),
  components: {
    SummaryTable: /* @__PURE__ */ componentParts<SummaryTableProps>({
      at: 61,
      allowedParents: ['Surface', 'Column', 'Card'],
      draw: SummaryTable,
      on: summaryTableOn,
      keys: { rows: 'id' },
      defaults: { 'rows.tone': 'plain' },
      derive: {
        'rows.current': (props, row: SummaryTableProps['rows'][number]) => row.id === props.selected,
      },
    }),
    PeriodPicker: /* @__PURE__ */ componentParts<PeriodPickerProps>({
      at: 67,
      draw: PeriodPicker,
      on: periodPickerOn,
      keys: { periods: 'name' },
      defaults: { mode: 'one', most: 3, searchable: true },
      state: { search: '' },
      derive: {
        kind: props => props.mode === 'one' ? 'radio' : 'checkbox',
        'periods.picked': (props, row: PeriodPickerProps['periods'][number], has) => has(props.chosen, row.name),
        'periods.mark': (props, row: PeriodPickerProps['periods'][number]) => row.picked ? 'on' : 'off',
      },
      first: { 'periods.hidden': false },
      later: periodPickerDerive,
    }),
    Trend: { at: 72, allowedParents: ['Card'], impl: Trend },
  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('./catalog.json', { with: { type: 'json' } }).then(module => module.default),
};

export const catalog = /* @__PURE__ */ createCatalog(parts);
