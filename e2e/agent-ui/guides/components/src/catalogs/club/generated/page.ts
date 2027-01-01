// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { componentParts, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { GoalProps } from './types.js';
import { Goal, on as goalOn, derive as goalDerive } from '../Goal.js';

export const parts: CatalogParts = {
  id: 'https://example.com/catalogs/club/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 GoalComponent */ { p: { id: 1, component: 'Goal', label: 2, raised: 12, target: 13, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, unit: 61, amount: 12, give: 50, note: 46 }, q: 5, c: 1 },
    /* 61 */ { v: ['euros', 'hours'] },
  ]),
  components: {
    Goal: /* @__PURE__ */ componentParts<GoalProps>({
      at: 60,
      draw: Goal,
      on: goalOn,
      defaults: { unit: 'euros' },
      derive: {
        step: props => props.unit === 'euros' ? 5 : 1,
      },
      first: { filled: 0 },
      later: goalDerive,
    }),
  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('./catalog.json', { with: { type: 'json' } }).then(module => module.default),
};

export const catalog = /* @__PURE__ */ createCatalog(parts);
