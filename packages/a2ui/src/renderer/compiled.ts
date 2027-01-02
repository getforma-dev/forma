// The adapter between the kernel and a compiled view. A view holds markup and bindings and no guard, so each setting is
// handed over under its own name, resolved, and always in the type that its catalog declares.
import { createComputed, createSignal, untrack } from '@getforma/core';
import type { Schema, SchemaNode } from '../../../shared/check.js';
import type { Catalog, ComponentEntry } from '../engine/catalog.js';
import { isObject, own } from '../engine/json.js';
import { HELD, type Held } from '../engine/judged.js';
import { dress, keepControls, keepPressable } from './element.js';
import { listen } from './gestures.js';
import type { Messages } from './messages.js';
import type { CatalogParts, ComponentParts, Has } from './parts.js';
import type { ComponentImplementation, Count, PageLocale, RenderContext, WritableBinding } from './types.js';
import { formsOf, kindsOf, type Get, type Kind, type Rule, type Shown } from './values.js';

/** A catalog that a page can draw, from the parts that the generator wrote. */
export function createCatalog({ id, schema, components, functions = {}, document, root }: CatalogParts): Catalog<ComponentImplementation> {
  const drawnBy = (parts: CatalogParts['components'][string]): ComponentImplementation | undefined => {
    const impl = 'impl' in parts ? parts.impl : 'draw' in parts ? compiled(schema, parts) : undefined;
    return impl && root ? { render: context => dress(impl.render(context), {}, element => root(element, context)) } : impl;
  };
  return {
    id, protocolVersion: '1.0', functions, document,
    components: Object.fromEntries(Object.entries(components).map(([name, parts]): [string, ComponentEntry<ComponentImplementation>] => {
      const { at, allowedParents, allowedChildren, phrasing } = parts;
      const impl = drawnBy(parts);
      // A component that draws itself has no view for a server (docs/design/agent-ui/SSR.md section 2).
      return [name, { table: { schema, at, ...(allowedParents && { allowedParents }), ...(allowedChildren && { allowedChildren }) }, ...(impl && { impl }), ...(impl && !('draw' in parts) && { browserOnly: true }), phrasing }];
    })),
  };
}

/** Whether a setting holds something: a text, an entry, a tick or a number. 0 is one. */
export const holds = (value: unknown): boolean => value === 0 || !!((value as { readonly length?: number } | undefined)?.length ?? value);

/** What one instance of a compiled component holds. */
export interface Self {
  readonly context: RenderContext;
  /** What the view reads. */
  readonly props: Readonly<Record<string, unknown>>;
  /** What the members of `props` are read with, each made when it is read first. */
  readonly getters: Get[];
  /** What a handler may write: the states, and each setting that may be bound once it was read. */
  readonly bindings: Map<string, WritableBinding<unknown>>;
}

/** Behind the props of an instance, under a name that no setting can have. */
const SELF = Symbol('self');

/** The application's words, for a view that the package brings. Read it when the view is on the page, not while it is described. */
export const messagesOf = (props: object): Messages | undefined => contextOf(props).messages;

/** What an instance draws with, for a view that the package brings. */
export const contextOf = (props: object): RenderContext => (props as { readonly [SELF]: Self })[SELF].context;

/** What draws a view of the generator, for whoever names it as an `impl`. */
export function compiled(schema: Schema, parts: ComponentParts<never>): ComponentImplementation {
  const { at, draw, on, inside = {}, state = {}, derive = {}, first = {}, later = {} } = parts;
  const { p: settings = {} } = schema[at] ?? {};
  /** What is in each list that a rule asked about. A list that a view reads is another one when it holds something else. */
  const sets = new WeakMap<readonly unknown[], ReadonlySet<unknown>>();
  const has: Has = (list, value, field) => {
    let set = sets.get(list);
    if (set === undefined) sets.set(list, set = new Set<unknown>(field === undefined ? list : list.map(each => each[field])));
    return set.has(value);
  };
  const rules = Object.entries({ ...derive, ...later } as Record<string, (props: object, row?: object, has?: Has | PageLocale) => unknown>).map(([target, work]): Rule => {
    const dot = target.lastIndexOf('.');
    /** What a server wrote: `props` in `ssr/draw.rs` of `forma-a2ui`. */
    const before = ({ props }: Shown): unknown => {
      const stands = first[target];
      if (typeof stands !== 'object') return stands;
      const { [stands.missing]: value, error } = props as { readonly [name: string]: unknown };
      return holds(value) ? '' : error;
    };
    return {
      list: target.slice(0, Math.max(dot, 0)), name: target.slice(dot + 1),
      work(shown, row) {
        const { context, props } = shown;
        if (!Object.hasOwn(first, target)) return work(props, row, has);
        if (context.adopting()) return before(shown);
        try {
          return work(props, row, context.page);
        } catch (detail) {
          // Thrown on, it would take the row off the page and keep it off.
          context.report({ code: 'DATA_ERROR', level: 'warning', path: `/${target.replaceAll('.', '/')}`, detail, message: `Component "${context.componentId}": "${target}" could not be worked out, and has its first value.` });
          return before(shown);
        }
      },
    };
  });
  const kindOf = kindsOf(schema, parts, rules);
  const nodeOf = (name: string): SchemaNode | undefined => {
    const place = settings[name];
    return typeof place === 'number' ? schema[place] : undefined;
  };

  // The props of all instances share one prototype, whose getters find the instance.
  const prototype = {};
  let members = 0;
  const give = (name: string, make: (self: Self) => Get): void => {
    const member = members++;
    Object.defineProperty(prototype, name, { get(this: { readonly [SELF]: Self }) { return (this[SELF].getters[member] ??= make(this[SELF]))(); } });
  };

  /** The settings that must be there from the start: a list has to belong to the instance, and not to what reads it first. */
  const lists: string[] = [];
  /** One setting. `held` is the property it is in, and `pick` finds it there. */
  const giveValue = (name: string, held: string, kind: Kind, pick: (value: unknown) => unknown): void => {
    // Only a component with handlers writes, and what it writes and what it reads is then one binding.
    const bound = on !== undefined && name === held && nodeOf(name)?.r === 'value';
    if (kind.rows) lists.push(name);
    give(name, self => {
      const { context, bindings } = self;
      const as = (value: unknown, count: Count): unknown => kind.fit(pick(value), { context, count });
      const list = name === held && kind.list;
      if (bound) bindings.set(name, context.bind(name, as, list));
      const now = bindings.get(name)?.value ?? context.prop(held, as, list);
      return kind.show(kind.rows ? context.rows(now) : now, self, name);
    });
  };

  const holders = Object.values(inside);
  /** Whether a person acts with it: it has an action. */
  let acts = false;
  for (const [name, place] of Object.entries(settings)) {
    if (name === 'component' || name === 'id' || name.startsWith('@')) continue;
    const kind = kindOf(place, name);
    const { child } = kind;
    if (nodeOf(name)?.r === 'action') {
      acts = true;
      give(name, ({ context }) => context.has(name));
    } else if (child !== undefined) give(name, ({ context }) => () => context[child](name));
    // The object form of a setting is handed over field by field, and the setting itself is then absent.
    else giveValue(name, name, kind, value => (holders.includes(name) && isObject(value) ? undefined : value));
  }
  for (const [name, held] of Object.entries(inside)) {
    const place = formsOf(schema, settings[held] as number).map(form => own(schema[form]?.p ?? {}, name)).find(each => each !== undefined);
    if (place !== undefined) giveValue(name, held, kindOf(place, name), value => (isObject(value) ? own(value, name) : undefined));
  }
  for (const name of Object.keys(state)) give(name, ({ bindings }) => (bindings.get(name) as WritableBinding<unknown>).value);
  for (const { list, name, work } of rules) if (list === '') give(name, self => {
    // The two sentences under a field that are read out stay while an answer is drawn and what the person entered is put
    // back over it: the answer takes the mark away, the entry brings it again, and the line is then left alone.
    const get = createComputed<unknown>(before => {
      const now = work(self);
      return /^(?:problem|advice)$/.test(name) && (self.context.page as Held)[HELD]?.() ? before ?? now : now;
    });
    // A browser refuses a value that is none for the `type` of the field, such as a time in one for dates. What reads the
    // `type` hears of each new value too, and stands before it in the view, so it is written first.
    return name === 'type' ? () => (self.props.value, get()) : get;
  });
  give('domId', ({ context }) => () => context.domId());
  if (Object.hasOwn(settings, '@checks')) {
    give('@checks', ({ context }) => context.checks());
    const checks = ({ props }: Self) => props['@checks'] as ReturnType<ReturnType<RenderContext['checks']>>;
    /** The sentence of the first rule that failed, of those that make a control invalid or of the others. */
    const said = (self: Self, invalid: boolean) => checks(self).find(({ severity }) => severity && (severity === 'error') === invalid)?.message ?? '';
    // A rule that is not known yet marks nothing as wrong. It holds back what a person acts with, such as a Button.
    give('invalid', self => createComputed(() => checks(self).some(({ severity }) => (severity ? severity === 'error' : acts))));
    give('error', self => createComputed(() => said(self, true)));
    give('hint', self => createComputed(() => said(self, false)));
    // Another number for each `value`, for a view that the package brings. In fours, so that a state can say by one number
    // what a person did, and with which value.
    give('@value', self => createComputed<number>((before = 0) => before + (void self.props.value, 4)));
  }

  /** A number that a person changes may be on a slider, and a list of what they choose on radio buttons. */
  const keeps = on !== undefined && Object.keys(settings).some(name => nodeOf(name)?.r === 'value' && formsOf(schema, settings[name] as number).some(form => /^(?:number|integer|array)$/.test(schema[form]?.t ?? '')));
  return {
    render(context) {
      const props = Object.create(prototype) as Self['props'];
      const self: Self = { context, props, getters: [], bindings: new Map(Object.entries(state).map(([name, value]) => [name, stateOf(value)])) };
      Object.defineProperty(props, SELF, { value: self });
      for (const name of lists) untrack(() => props[name]);
      const element = draw(props as never);
      return on === undefined ? element : dress(element, {}, element => {
        listen(on, self)(element);
        keepPressable(element);
        if (keeps) keepControls(element);
      });
    },
  };
}

/** Something that a person changes and that is not data. No agent can write it, so there is nothing to hold back. */
function stateOf(first: unknown): WritableBinding<unknown> {
  const [value, set] = createSignal(first);
  return { value, set: next => { set(() => next); return true; }, editing: () => false };
}
