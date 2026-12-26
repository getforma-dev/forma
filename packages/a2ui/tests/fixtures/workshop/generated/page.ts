// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import { componentParts, createCatalog, extendSchema, type CatalogParts } from '@getforma/a2ui';
import type { PageProps, GroupProps, NoteProps, FactProps, JobTableProps, FieldProps, ChoiceProps, SwitchProps, CommandProps } from './types.js';
import { Page } from '../Page.js';
import { Group } from '../Group.js';
import { Note } from '../Note.js';
import { Fact } from '../Fact.js';
import { JobTable, on as jobTableOn } from '../JobTable.js';
import { Field, on as fieldOn } from '../Field.js';
import { Choice, on as choiceOn } from '../Choice.js';
import { Switch, on as switchOn } from '../Switch.js';
import { Command, on as commandOn } from '../Command.js';

export const parts: CatalogParts = {
  id: 'https://example.com/catalogs/workshop/v1/catalog.json',
  // Added to the 60 rows of A2UI_SCHEMA. The comment on a row is its place.
  schema: /* @__PURE__ */ extendSchema('46c5abb5', [
    /* 60 Tone */ { v: ['plain', 'good', 'warn', 'bad'] },
    /* 61 PageComponent */ { p: { id: 1, component: 'Page', title: 2, children: 47, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 62 GroupComponent */ { p: { id: 1, component: 'Group', children: 47, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, title: 2, across: 5 }, q: 3, c: 1 },
    /* 63 NoteComponent */ { p: { id: 1, component: 'Note', text: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, tone: 60 }, q: 3, c: 1 },
    /* 64 FactComponent */ { p: { id: 1, component: 'Fact', label: 2, value: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, tone: 60 }, q: 4, c: 1 },
    /* 65 JobTableComponent */ { p: { id: 1, component: 'JobTable', jobs: 66, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, selected: 2, open: 50 }, q: 3, c: 1 },
    /* 66 */ { u: [67, 3], r: 'value' },
    /* 67 */ { t: 'array', i: 68 },
    /* 68 */ { p: { id: 0, bike: 0, owner: 0, status: 69, due: 0, price: 13 }, q: 4, c: 1 },
    /* 69 */ { v: ['waiting', 'in_work', 'ready', 'collected'] },
    /* 70 FieldComponent */ { p: { id: 1, component: 'Field', label: 2, value: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, kind: 71 }, q: 4, c: 1 },
    /* 71 */ { v: ['line', 'phone', 'email'] },
    /* 72 ChoiceComponent */ { p: { id: 1, component: 'Choice', label: 2, options: 73, chosen: 2, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 5, c: 1 },
    /* 73 */ { t: 'array', i: 74 },
    /* 74 */ { p: { value: 0, label: 0 }, q: 2, c: 1 },
    /* 75 SwitchComponent */ { p: { id: 1, component: 'Switch', label: 2, on: 14, '@catalogId': 0, '@accessibility': 10, '@metadata': 8 }, q: 4, c: 1 },
    /* 76 CommandComponent */ { p: { id: 1, component: 'Command', label: 2, does: 77, run: 50, '@catalogId': 0, '@accessibility': 10, '@metadata': 8, look: 78 }, q: 5, c: 1 },
    /* 77 */ { v: ['book_repair', 'mark_ready', 'call_owner', 'print_ticket', 'add_part'] },
    /* 78 */ { v: ['main', 'plain', 'danger'] },
  ]),
  components: {
    Page: /* @__PURE__ */ componentParts<PageProps>({
      at: 61,
      allowedParents: ['Surface'],
      draw: Page,
    }),
    Group: /* @__PURE__ */ componentParts<GroupProps>({
      at: 62,
      allowedParents: ['Page', 'Group'],
      draw: Group,
    }),
    Note: /* @__PURE__ */ componentParts<NoteProps>({
      at: 63,
      draw: Note,
      defaults: { tone: 'plain' },
    }),
    Fact: /* @__PURE__ */ componentParts<FactProps>({
      at: 64,
      draw: Fact,
      defaults: { tone: 'plain' },
    }),
    JobTable: /* @__PURE__ */ componentParts<JobTableProps>({
      at: 65,
      allowedParents: ['Page', 'Group'],
      draw: JobTable,
      on: jobTableOn,
      keys: { jobs: 'id' },
      derive: {
        'jobs.current': (props, row: JobTableProps['jobs'][number]) => row.id === props.selected,
        'jobs.state': (props, row: JobTableProps['jobs'][number]) => row.status === 'waiting' ? 'Waiting' : row.status === 'in_work' ? 'In work' : row.status === 'ready' ? 'Ready' : row.status === 'collected' ? 'Collected' : undefined,
      },
    }),
    Field: /* @__PURE__ */ componentParts<FieldProps>({
      at: 70,
      draw: Field,
      on: fieldOn,
      defaults: { kind: 'line' },
      derive: {
        type: props => props.kind === 'line' ? 'text' : props.kind === 'phone' ? 'tel' : 'email',
      },
    }),
    Choice: /* @__PURE__ */ componentParts<ChoiceProps>({
      at: 72,
      draw: Choice,
      on: choiceOn,
      keys: { options: 'value' },
      derive: {
        'options.picked': (props, row: ChoiceProps['options'][number]) => row.value === props.chosen,
      },
    }),
    Switch: /* @__PURE__ */ componentParts<SwitchProps>({
      at: 75,
      draw: Switch,
      on: switchOn,
    }),
    Command: /* @__PURE__ */ componentParts<CommandProps>({
      at: 76,
      draw: Command,
      on: commandOn,
      defaults: { look: 'plain' },
    }),
  },
  // Loaded only when the page sends its catalog in band.
  document: () => import('./catalog.json', { with: { type: 'json' } }).then(module => module.default),
};

export const catalog = /* @__PURE__ */ createCatalog(parts);
