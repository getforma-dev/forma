// The one count of a surface over a long life: after whatever happened, it is what a new drawing of the same surface
// counts. Random messages and writes, on a surface that holds little: SECURITY.md section 6.
import { createRoot, createShow, h } from '@getforma/core';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../src/engine/limits.js', async original => ({ ...(await original<object>()), MAX_TEXT: 120, MAX_ROWS: 12, MAX_SUBSCRIPTIONS: 40, MAX_NODES: 30 }));
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, type ComponentImplementation, type MountOptions, type RenderContext } from '../../src/index.js';
import { noHolds, type Counted, type Holds } from '../../src/renderer/bounds.js';
import { createView, drawRoot, type Instance, type Held } from '../../src/renderer/kernel.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

type Processor = MessageProcessor<ComponentImplementation>;
type Surface = NonNullable<ReturnType<Processor['surface']>>;

/** The same numbers for the same seed. */
function randomOf(seed: number) {
  let state = seed;
  const next = (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
  return { next, one: <T>(all: readonly T[]): T => all[next(all.length)]! };
}
type Random = ReturnType<typeof randomOf>;

// ---- what is drawn: the Basic Catalog, with parts that open and close, and a component that fails

/** Its components stand in a part that a setting closes. */
const inPart = (children: (context: RenderContext) => Node): ComponentImplementation => ({
  render(context) {
    const said = context.prop<unknown>('@accessibility', value => (value as { label?: unknown } | undefined)?.label);
    return h('div', null, createShow(() => said() !== 'shut', () => h('section', null, children(context))));
  },
});
/** It fails each time, however it is sent: whether a component fails is found out once, when it is drawn. */
const failing: ComponentImplementation = { render() { throw new Error('This one fails.'); } };
const { Card, Row, Divider } = basicCatalog.components;
const catalog = { ...basicCatalog, components: { ...basicCatalog.components, Card: { ...Card!, impl: inPart(context => context.child('child')) }, Row: { ...Row!, impl: inPart(context => context.children('children')) }, Divider: { ...Divider!, impl: failing } } };

// ---- what is sent

const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
/** Rows that are told apart by their id, and a placeholder. */
const HINTS = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' }, dev_getforma_placeholder: { version: 1, lines: { a: 2, b: 1 } } } } };
const rowsOf = (random: Random, depth = 0): unknown[] => Array.from({ length: random.next(depth > 0 ? 5 : 9) }, () => ({
  id: random.one(['x', 'y', 'z', 'w', 'v', 1, 2, null]), t: 'q'.repeat(random.next(20)), ...(depth < 2 && random.next(2) === 1 && { rows: rowsOf(random, depth + 1) }),
}));
const childrenOf = ({ one, next }: Random): unknown => (next(3) > 0 ? { path: one(['/rows', 'rows', '/more']), componentId: one(IDS) } : Array.from({ length: next(4) }, () => one(IDS)));
function componentOf(random: Random, id: string): object {
  const { one, next } = random;
  const hints = next(2) === 1 ? HINTS : {};
  const said = next(3) === 0 ? { '@accessibility': { label: one<unknown>([{ '@path': '/show' }, 'shut', 'open']) } } : {};
  return { id, ...one<() => object>([
    () => ({ component: 'List', children: childrenOf(random), ...hints }), () => ({ component: 'Row', children: childrenOf(random), ...said, ...hints }), () => ({ component: 'Column', children: childrenOf(random) }),
    () => ({ component: 'Card', child: one(IDS), ...said }), () => ({ component: 'Text', text: one<unknown>([{ '@path': 't' }, { '@path': '/note' }, 'words']) }), () => ({ component: 'Text', text: { '@path': 't' } }),
    () => ({ component: 'Divider' }), () => ({ component: 'Unheard' }),
    () => ({ component: 'TextField', label: 'N', value: { '@path': '/note' }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/note' } } }, message: 'Say' }] }),
    () => ({ component: 'ChoicePicker', label: 'C', value: [], options: Array.from({ length: next(5) }, (_, index) => ({ label: `${index}`, value: `${index}` })) }),
  ])() };
}

/** One thing that happens. It gives what to say of it when something is wrong afterwards. */
function happen(random: Random, processor: Processor, surface: Surface): string {
  const { one, next } = random;
  const write = (path: string, value: unknown): string => {
    // What a write of the page would make too large is refused, and that is another test's.
    try { surface.dataModel.set(path, value as never); } catch { return `${path} refused`; }
    return `${path} = ${JSON.stringify(value)}`;
  };
  const now = surface.dataModel.get('/rows');
  const rows: unknown[] = Array.isArray(now) ? now : [];
  return one<() => string>([
    () => write(one(['/rows', '/more']), rowsOf(random)), () => write('/rows', rowsOf(random)), () => write('/rows', [...rows].reverse()), () => write('/rows', rows.filter(() => next(2) === 1)),
    () => write('/note', 'n'.repeat(next(60))), () => write('/show', one(['open', 'shut'])), () => (rows.length > 0 ? write(`/rows/${next(rows.length)}`, rowsOf(random)[0] ?? null) : 'nothing'),
    () => { processor.settle(); return 'the run ends'; },
    ...Array.from({ length: 4 }, () => () => {
      const component = next(6) > 0 ? componentOf(random, one(IDS)) : { id: 'root', component: one(['List', 'Row', 'Column']), children: childrenOf(random) };
      processor.processMessages({ version: '1.0', updateComponents: { surfaceId: 's', components: [component] } });
      return JSON.stringify(component);
    }),
  ])();
}

// ---- what is compared

function draw(surface: Surface, fallbacks: MountOptions['fallbacks']) {
  return createRoot(end => {
    const view = createView(surface, 'p', { fallbacks });
    const host = document.createElement('main');
    const { node, instances } = drawRoot(view);
    host.append(node);
    document.body.append(host);
    return {
      view, instances: instances as () => readonly Held[],
      /** What is on the page, without the names that differ from drawing to drawing, and the room that the agent asked for: that hint counts when a child is first met. */
      html: () => host.innerHTML.replace(/ (?:class|id|for|name|aria-[a-z]+)="[^"]*"|<!--.*?-->|<div class="a2ui-placeholder"[^>]*><\/div>/g, ''),
      dispose: () => { end(); host.remove(); },
    };
  });
}
/** What all instances hold together. */
function sumOf(instances: readonly Held[], sum = noHolds()): Holds {
  for (const { holds, positions } of instances) {
    for (const what of Object.keys(sum) as Counted[]) sum[what] += holds[what];
    for (const position of positions.values()) sumOf(position(), sum);
  }
  return sum;
}
/** Those that are there. The position of a part that closed keeps the last ones that it had, and one that failed has its place. */
const treeOf = (instances: readonly Instance[]): unknown => instances.filter(({ released, state }) => !released || state === 'failed').map(({ key, state, positions }) => [key, state, [...positions].map(([property, position]) => [property, treeOf(position())]).filter(([, inner]) => (inner as unknown[]).length > 0)]);

const turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve));

it('after any life of a surface its counts are those of a new drawing, and nothing that would fit is missing', { timeout: 60_000 }, async () => {
  const seen = { whole: 0, short: 0 };
  for (let seed = 4; seed <= 12; seed += 1) {
    const random = randomOf(seed);
    const processor: Processor = new MessageProcessor({ catalogs: [catalog], ...optionsFor('permissive') });
    const fallbacks = seed % 3 === 0 ? { pending: () => document.createElement('u'), error: () => document.createElement('b') } : undefined;
    processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: catalog.id, dataModel: { rows: rowsOf(random), more: rowsOf(random, 1), note: 'n', show: 'open' } as never, components: [{ id: 'root', component: 'List', children: { path: '/rows', componentId: 'a' }, ...HINTS }] } });
    const surface = processor.surface('s')!;
    const old = draw(surface, fallbacks);
    const log: string[] = [];
    for (let step = 0; step < 150; step += 1) {
      // Now and then more than one in a turn.
      for (let more = random.next(4) === 0 ? 3 : 1; more > 0; more -= 1) log.push(happen(random, processor, surface));
      await turn();
      const at = `seed ${seed}, step ${step}, after ${log.slice(-3).join(' | ')}`;
      expect(old.view.bounds.holds, at).toEqual(sumOf(old.instances()));
      const fresh = draw(surface, fallbacks);
      await turn();
      // Which part is left out may differ, because it depends on what was there first. Where all of it fits, nothing may.
      if (fresh.view.bounds.isShort) seen.short += 1;
      else {
        seen.whole += 1;
        expect([old.view.bounds.isShort, old.view.bounds.holds, treeOf(old.instances()), old.html()], at).toEqual([false, fresh.view.bounds.holds, treeOf(fresh.instances()), fresh.html()]);
      }
      fresh.dispose();
      expect(fresh.view.bounds.holds, at).toEqual(noHolds());
    }
    old.dispose();
    expect([old.view.bounds.holds, old.view.absent.size, processor.activeSubscriptions()], `seed ${seed}`).toEqual([noHolds(), 0, 0]);
    processor.dispose();
  }
  // Both happen often, or the numbers above say little.
  expect(seen.whole).toBeGreaterThan(1_000);
  expect(seen.short).toBeGreaterThan(100);
});
