/**
 * Rows drawn by a write made inside an effect belong to the list, not to that
 * effect (FORMA-336). When the effect runs again, or is disposed, they go on
 * updating. This file holds the createKeyedRows shape; the table of helpers
 * and writers is in flush-ownership.test.ts.
 *
 * A function child that such a write redraws is not here. What it builds on a
 * later run has no owner of its own, so it still belongs to whoever wrote.
 * FORMA-558 gives it one; its control below passes today.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEffect, createKeyedRows, createList, createRoot, createSignal, h, mount, onCleanup, runWithOwner,
} from '../index';

type Item = { id: string; label: string };
const item = (id: string, label: string): Item => ({ id, label });
const [A0, A1, A2, B0, B1] = [item('a', 'a0'), item('a', 'a1'), item('a', 'a2'), item('b', 'b0'), item('b', 'b1')];

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0).reverse()) close();
  document.body.innerHTML = '';
});

type Write = (run: () => void) => void;
const direct: Write = run => run();
const noOwner: Write = run => runWithOwner(null, run);

/** One empty collection on the page, filled by an effect that reads `items`. */
function setup(first: Item[], write: Write = direct) {
  document.body.innerHTML = '<div id="app"></div>';
  const rows = createKeyedRows<Item>([], i => i.id);
  const [items, setItems] = createSignal<Item[]>(first);
  const [outside, setOutside] = createSignal('x0');
  const clicks: string[] = [], effects: string[] = [], cleaned: string[] = [];
  open.push(mount(() => h('ul', null, createList(rows, (get, index) => {
    const id = get().id;
    createEffect(() => { effects.push(`${id}:${get().label}`); });
    createEffect(() => { onCleanup(() => cleaned.push(id)); });
    return h('li', { title: () => get().label, onClick: () => clicks.push(id) },
      h('span', null, () => get().label), h('i', null, outside), h('b', null, () => String(index())));
  })), '#app'));
  const stop = createRoot(dispose => {
    createEffect(() => { const next = items(); write(() => rows.replace(next)); });
    return dispose;
  });
  open.push(stop);
  const all = (sel: string) => Array.from(document.querySelectorAll(sel), n => n.textContent);
  return {
    rows, setItems, setOutside, clicks, effects, cleaned, stop,
    li: () => Array.from(document.querySelectorAll('li')),
    labels: () => all('span'), outsides: () => all('i'), indexes: () => all('b'),
  };
}

describe('createKeyedRows: replace inside an effect, after that effect ran again', () => {
  it('text of a kept row follows its item', () => {
    const t = setup([A0]);
    expect(t.labels()).toEqual(['a0']);
    t.setItems([A1]);
    expect(t.labels()).toEqual(['a1']);
  });
  it('an attribute of a kept row follows its item', () => {
    const t = setup([A0]); t.setItems([A1]);
    expect(t.li()[0]!.getAttribute('title')).toBe('a1');
  });
  it('set() on a kept row is drawn', () => {
    const t = setup([A0]); t.setItems([A1]); t.rows.set('a', A2);
    expect(t.labels()).toEqual(['a2']);
  });
  it('an unrelated signal read by a kept row is drawn', () => {
    const t = setup([A0]); t.setItems([A1]); t.setOutside('x1');
    expect(t.outsides()).toEqual(['x1']);
  });
  it('the index of a kept row follows a move', () => {
    const t = setup([A0, B0]); t.setItems([B0, A0]);
    expect(t.indexes()).toEqual(['0', '1']);
  });
  it('an effect in a kept row runs again', () => {
    const t = setup([A0]); t.setItems([A1]);
    expect(t.effects).toEqual(['a:a0', 'a:a1']);
  });
  it('the cleanup of a kept row does not run', () => {
    const t = setup([A0]); t.setItems([A1]);
    expect(t.cleaned).toEqual([]);
  });
  it('the click listener of a kept row still works', () => {
    const t = setup([A0]); t.setItems([A1]); t.li()[0]!.click();
    expect(t.clicks).toEqual(['a']);
  });
  it('rows still update after the effect is disposed', () => {
    const t = setup([A0]); t.stop(); t.rows.set('a', A1);
    expect(t.labels()).toEqual(['a1']);
  });

  it('control: before the effect runs again, set() and other signals are drawn', () => {
    const t = setup([A0]); t.rows.set('a', A1); t.setOutside('x1');
    expect([t.labels(), t.outsides()]).toEqual([['a1'], ['x1']]);
  });
  it('control: rows are still added, moved and removed, and nodes are kept', () => {
    const t = setup([A0, B0]), [a, b] = t.li();
    t.setItems([B0, A0, item('c', 'c0')]);
    expect(t.li().slice(0, 2)).toEqual([b, a]);
    expect(t.labels()).toEqual(['b0', 'a0', 'c0']);
    t.setItems([A0]);
    expect(t.li()).toEqual([a]);
  });
  it('control: a row first drawn by a replace outside the effect keeps updating', () => {
    const t = setup([]); t.rows.replace([B0]);
    t.setItems([B1]);
    expect(t.labels()).toEqual(['b1']);
  });
  it('a row the effect drew is not repaired by a later replace outside it', () => {
    const t = setup([A0]); t.setItems([A1]); t.rows.replace([A2, B0]);
    expect(t.labels()).toEqual(['a2', 'b0']);
  });
  it('control: runWithOwner(null) around the write keeps every row alive', () => {
    const t = setup([A0], noOwner); t.setItems([A1]); t.setOutside('x1'); t.li()[0]!.click();
    expect([t.labels(), t.outsides(), t.clicks, t.cleaned]).toEqual([['a1'], ['x1'], ['a'], []]);
  });
});

describe('the same write to other content', () => {
  function shared(view: (on: () => string[], tag: () => string) => Node, write: Write = direct) {
    document.body.innerHTML = '<div id="app"></div>';
    const [shown, setShown] = createSignal<string[]>([]);
    const [source, setSource] = createSignal(0);
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('div', null, view(shown, tag)), '#app'));
    open.push(createRoot(dispose => {
      createEffect(() => { source(); write(() => setShown(old => old.length ? old : ['a'])); });
      return dispose;
    }));
    setSource(1); setTag('1');
    return Array.from(document.querySelectorAll('p'), n => n.textContent);
  }
  const list = (on: () => string[], tag: () => string) => createList(on, k => k, k => h('p', null, () => k + tag()));
  const child = (on: () => string[], tag: () => string) =>
    h('div', null, () => on().length ? h('p', null, () => 'a' + tag()) : null) as Node;

  it('createList with an array source', () => { expect(shared(list)).toEqual(['a1']); });
  it('control: createList under runWithOwner(null)', () => { expect(shared(list, noOwner)).toEqual(['a1']); });
  it('control: a function child under runWithOwner(null)', () => { expect(shared(child, noOwner)).toEqual(['a1']); });
});

describe('the writer is a row being drawn', () => {
  it('rows a row factory puts in another list outlive that row', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const outer = createKeyedRows<Item>([], i => i.id), other = createKeyedRows<Item>([], i => i.id);
    const view = (get: () => Item) => h('p', null, () => get().label);
    open.push(mount(() => h('div', null,
      h('div', { id: 'other' }, createList(other, view)),
      h('div', null, createList(outer, get => { other.replace([B0]); return view(get); }))), '#app'));
    outer.replace([A0]); outer.replace([]);
    other.set('b', B1);
    expect(document.querySelector('#other')!.textContent).toBe('b1');
  });
});
