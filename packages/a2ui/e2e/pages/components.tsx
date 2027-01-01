// An application's own components for the tests: compiled ones, and some written by hand that go wrong.
import { createEffect, createList, createShow, createSignal, h } from '@getforma/core';
import type { Catalog } from '../../src/engine.js';
import { basicCatalog } from '../../src/basic.js';
import { componentParts as view, createCatalog, type ComponentImplementation, type ComponentParts, type ComponentPlace } from '../../src/index.js';
import { contextOf } from '../../src/renderer/compiled.js';
import { catalogFromDocument } from '../../src/testing.js';

export const OWN_CATALOG_ID = 'https://example.com/catalogs/own/v1/catalog.json';

type SummaryRow = { id: string; label: string; value: string; delta: string };

interface SummaryTableProps { title?: string; rows: SummaryRow[] }
function SummaryTable(props: SummaryTableProps) {
  return (
    <table class="summary">
      <caption>{() => props.title}</caption>
      <tbody>
        {createList(() => props.rows, row => row.id, row => (
          <tr><td>{() => row.label}</td><td>{() => row.value}</td><td>{() => row.delta}</td></tr> as HTMLElement
        ))}
      </tbody>
    </table>
  );
}

interface FieldProps { label?: string; value?: string }
function Field(props: FieldProps) {
  return <label class="field"><span>{() => props.label}</span><input type="text" value={() => props.value as string} /></label>;
}

interface ChoiceProps { label?: string; value?: string }
/** A choice from a list that the browser draws itself. */
function Choice(props: ChoiceProps) {
  return (
    <label class="choice">
      <span>{() => props.label}</span>
      <select>
        <option value="tea" selected={() => props.value === 'tea'}>Tea</option>
        <option value="milk" selected={() => props.value === 'milk'}>Milk</option>
        <option value="cake" selected={() => props.value === 'cake'}>Cake</option>
      </select>
    </label>
  );
}

interface FlagsProps { on: boolean; size?: 'small' | 'large'; count?: number; note?: string }
function Flags(props: FlagsProps) {
  return <p class="flags" data-on={() => String(props.on)} data-size={() => props.size} data-count={() => props.count} data-note={() => props.note}></p>;
}

interface BallotProps { label?: string }
/** A choice without a handler: what is chosen is the browser's. Its buttons have their name from the start. */
function Ballot(props: BallotProps) {
  return <fieldset class="ballot"><legend>{() => props.label}</legend><input type="radio" name="ballot" value="yes" /><input type="radio" name="ballot" value="no" /></fieldset>;
}

const text = { $ref: 'common_types.json#/$defs/DynamicString' };
const bound = (literal: object): object => ({ anyOf: [literal, { $ref: 'common_types.json#/$defs/DataBinding' }] });
const component = (name: string, properties: object, required: string[] = []): object =>
  ({ type: 'object', properties: { component: { const: name }, ...properties }, required: ['component', ...required] });
const cells = { id: { type: 'string' }, label: text, value: text, delta: text };

/** How often each hand-written component ran a binding, by component id. A test clears it. */
export const runs = new Map<string, number>();
const count = (id: string): void => { runs.set(id, (runs.get(id) ?? 0) + 1); };
const broken = (where: string): never => { throw new Error(`secret detail: ${where}`); };

/** What the component `Calls` does while it is made. */
export const hook: { call: () => void } = { call: () => {} };

const byHand: Record<string, ComponentImplementation> = {
  Probe: {
    render(context) {
      const value = context.prop('text');
      createEffect(() => { value(); count(`${context.componentId} effect`); });
      return h('output', { title: () => { count(context.componentId); return String(value()); } });
    },
  },
  ThrowsInBody: {
    render(context) {
      const value = context.prop('text');
      if (value() === 'bad') broken('body');
      return h('i', null, () => String(value()));
    },
  },
  ThrowsInBinding: {
    render(context) {
      const value = context.prop('text');
      createEffect(() => { value(); count(context.componentId); });
      return h('i', null, h('b', null, 'made before it threw'), () => (value() === 'bad' ? broken('binding') : String(value())));
    },
  },
  /** It keeps a state of its own in step, in an effect. */
  Echo: {
    render(context) {
      const value = context.prop('text');
      const [echo, setEcho] = createSignal<unknown>('');
      createEffect(() => setEcho(value()));
      return h('i', null, () => String(echo()));
    },
  },
  Calls: { render: () => { hook.call(); return h('i', null); } },
  /** Its dialog is inside a part that comes and goes. */
  Drawer: {
    render(context) {
      const text = context.prop('text');
      return h('div', null, createShow(() => text() !== 'gone', () => {
        const dialog = h('dialog', { 'aria-label': 'Drawer' }, h('input')) as HTMLDialogElement;
        return h('section', null, h('button', { type: 'button', onClick: () => context.openDialog(dialog) }, 'Open drawer'), dialog) as HTMLElement;
      }));
    },
  },
  /** It cannot read every text. */
  Picky: { render: context => h('i', null, context.prop('text', value => (value === 'bad' ? broken('reading') : String(value)))) },
  BallotByHand: { render: () => h('fieldset', { class: 'ballot' }, h('input', { type: 'radio', name: 'by-hand' }), h('input', { type: 'radio', name: 'by-hand' })) },
  ReturnsNothing: { render: () => null },
  ReturnsTwo: { render: () => [h('i', null), h('i', null)] },
  Handles: {
    render(context) {
      // Read in the handler and nowhere else.
      const text = context.prop('text');
      const press = context.action('press');
      const attributes = { type: 'button', id: context.domId(), 'aria-describedby': context.domId('hint') };
      return h('button', { ...attributes, onClick: (event: Event) => { runs.set('pressed with', Number(text())); press(event); } }, () => (context.has('text')() ? 'has text' : 'no text'));
    },
  },
};

const document = {
  catalogId: OWN_CATALOG_ID, protocolVersion: '1.0',
  components: {
    SummaryTable: component('SummaryTable', { title: text, rows: bound({ type: 'array', items: { type: 'object', properties: cells, required: ['id', 'label', 'value', 'delta'] } }) }, ['title', 'rows']),
    Field: component('Field', { label: text, value: text }, ['label', 'value']),
    Choice: component('Choice', { label: text, value: text }, ['label', 'value']),
    Ballot: component('Ballot', { label: text }),
    Flags: component('Flags', { on: { $ref: 'common_types.json#/$defs/DynamicBoolean' }, size: bound({ type: 'string', enum: ['small', 'large'] }), count: { $ref: 'common_types.json#/$defs/DynamicNumber' }, note: text }, ['on']),
    ...Object.fromEntries(Object.keys(byHand).map(name => [name, component(name, { text, press: { $ref: 'common_types.json#/$defs/Action' } })])),
  },
};

const { components } = catalogFromDocument(document);
const placeOf = (name: string): number => components[name]!.table.at;
const drawnBy: Record<string, ComponentParts<never> | ComponentPlace> = {
  ...Object.fromEntries(Object.entries(byHand).map(([name, impl]) => [name, { at: placeOf(name), impl }])),
  SummaryTable: view<SummaryTableProps>({ at: placeOf('SummaryTable'), draw: SummaryTable, keys: { rows: 'id' } }),
  // It notes whether the page was still taking over when somebody typed.
  Field: view<FieldProps>({ at: placeOf('Field'), draw: Field, on: { input({ props }: { props: object }) { runs.set('input while adopting', Number(contextOf(props).adopting())); } } as never }),
  Choice: view<ChoiceProps>({ at: placeOf('Choice'), draw: Choice, on: { change({ event, set }: { event: Event; set(name: string, value: string): void }) { set('value', (event.target as HTMLSelectElement).value); } } as never }),
  Ballot: view<BallotProps>({ at: placeOf('Ballot'), draw: Ballot }),
  Flags: view<FlagsProps>({ at: placeOf('Flags'), draw: Flags }),
};
const own = createCatalog({ id: OWN_CATALOG_ID, schema: components.Flags!.table.schema, components: drawnBy, document: async () => document });

/** The Basic Catalog's components and the application's, under the application's id. */
export const ownCatalog: Catalog<ComponentImplementation> = { ...basicCatalog, ...own, functions: basicCatalog.functions, components: { ...basicCatalog.components, ...own.components } };
