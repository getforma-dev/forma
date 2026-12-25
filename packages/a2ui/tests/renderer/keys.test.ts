// The key hint for the rows of a template: whatever happens to a list, the page shows what the list holds, and a row
// that can be told from the others keeps its nodes and what a person typed there.
import { afterEach, describe, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type A2uiReport, type Catalog, type ComponentImplementation } from '../../src/index.js';
import { describeView, type ViewNode } from '../../src/testing.js';
import { catalog as controls } from '../fixtures/controls/generated/page.js';
import { optionsFor } from './options.js';

afterEach(() => document.body.replaceChildren());

const catalog: Catalog<ComponentImplementation> = { ...controls, functions: basicCatalog.functions, components: { ...basicCatalog.components, ...controls.components } };
const at = (path: string): object => ({ '@path': path });
const hint = (extension: unknown): object => ({ '@metadata': { extensions: { dev_getforma_key: extension } } });
const BY_ID = hint({ version: 1, path: 'id' });

function draw(components: object[], dataModel: object) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  const send = (operation: string, body: object): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: catalog.id, dataModel, components });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(reports));
  const view = mountSurface(surface, document.body);
  return { processor, surface, view, reports, data: (path: string, value: unknown) => send('updateDataModel', { path, value }), send: (...components: object[]) => send('updateComponents', { components }) };
}

/** A row with a text, its number, a field, and a list inside it that has no hint of its own. */
const ROW = [
  { id: 'row', component: 'Row', children: ['name', 'number', 'field', 'tags'] }, { id: 'name', component: 'Text', text: at('name') },
  { id: 'number', component: 'Text', text: { '@call': 'formatString', args: { value: '${@index()}' } } }, { id: 'field', component: 'Entry', label: 'Note', value: at('note') },
  { id: 'tags', component: 'List', children: { path: 'tags', componentId: 'tag' } }, { id: 'tag', component: 'Text', text: at('.') },
];
const list = (extra: object = BY_ID): object => ({ id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, ...extra });

interface Item { id?: unknown; name: string; note: string; tags: string[] }
const rowsOf = (view: ReturnType<typeof draw>['view']): ViewNode[] => describeView(view)!.children!;
const shown = (view: ReturnType<typeof draw>['view']): unknown[] => rowsOf(view).map(({ index, element }) => {
  const [name, number, , tags] = element!.children;
  return [index, name!.textContent, number!.textContent, element!.querySelector('input')!.value, [...tags!.children].map(tag => tag.textContent)];
});

/** The same numbers for the same seed. */
function randomOf(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

/** What each row is called, read plainly: its key if no other row has it, else its number. */
function names(rows: (Item | null)[]): string[] {
  const texts = rows.map(row => (typeof row?.id === 'string' || typeof row?.id === 'number' ? String(row.id) : undefined));
  return texts.map((text, index) => (text !== undefined && texts.filter(each => each === text).length === 1 ? `key ${text}` : `number ${index}`));
}

it('random reorders, inserts, removals, and keys that are missing or repeat: the page shows the list, and a row that can be told apart keeps its nodes', () => {
  let kept = 0;
  let positional = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = randomOf(seed);
    let made = 0;
    const item = (id: unknown): Item => ({ ...(id !== undefined && { id }), name: `n${made++}`, note: `note ${made}`, tags: Array.from({ length: next(3) }, (_, index) => `t${made}.${index}`) });
    const anyKey = (): unknown => [undefined, 1, '1', 'a/b~c', '__proto__', '', 'ä b', true, `new ${made}`, `new ${made}`, `new ${made}`][next(11)];
    let rows: Item[] = Array.from({ length: 6 }, (_, index) => item(`k${index}`));
    const { view, data, reports, processor } = draw([list(), ...ROW], { rows });
    for (let step = 0; step < 30; step += 1) {
      const elements = new Map(names(rows).map((name, index) => [name, rowsOf(view)[index]!.element!]));
      const [action, one, other] = [next(7), next(rows.length + 1), next(rows.length + 1)];
      if (action === 0) rows = [...rows].reverse();
      else if (action === 1) rows = [...rows].sort((a, b) => (a.name < b.name ? -1 : 1));
      else if (action === 2) rows = rows.toSpliced(one, 0, item(anyKey()));
      else if (action === 3) rows = rows.toSpliced(one, 1);
      else if (action === 4) rows = rows.toSpliced(one, 1).toSpliced(other, 0, ...rows.slice(one, one + 1));
      else if (action === 5) rows = rows.map((row, index) => (index === one ? { ...row, id: anyKey(), tags: [...row.tags, 'more'] } : row));
      else rows = rows.map((row, index) => (index === one ? { ...row, name: `other ${step}`, note: `other note ${step}` } : row));
      data('/rows', rows);

      const where = `seed ${seed}, step ${step}, ${JSON.stringify(rows)}`;
      expect(shown(view), where).toEqual(rows.map(({ name, note, tags }, index) => [index, name, String(index), note, tags]));
      const now = rowsOf(view);
      names(rows).forEach((name, index) => {
        const before = elements.get(name);
        expect(now[index]!.element === before, `${where}: ${name}`).toBe(before !== undefined);
        if (name.startsWith('key')) kept += 1; else positional += 1;
      });
    }
    expect(reports).toEqual([]);
    processor.dispose();
  }
  expect([kept > 2000, positional > 300]).toEqual([true, true]);
});

describe('a row that moves', () => {
  const rows = ['a', 'b', 'c'].map((id): Item => ({ id, name: id, note: id, tags: [id, `${id}2`] }));

  it('writes, acts and reads its lists where it is now', () => {
    const { view, data, surface } = draw([list(), ...ROW], { rows });
    const [first] = rowsOf(view);
    data('/rows', [rows[1], rows[2], rows[0]]);
    const field = first!.element!.querySelector('input')!;
    field.value = 'typed';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(surface.dataModel.get('/rows/2/note')).toBe('typed');
    data('/rows/2/tags/1', 'changed');
    data('/rows/0/tags/0', 'not mine');
    expect([...first!.element!.lastElementChild!.children].map(tag => tag.textContent)).toEqual(['a', 'changed']);
  });

  it('keeps the rows of a list inside it, and those are told apart by a hint of their own', () => {
    const inside = ROW.map(component => ((component as { id: string }).id === 'tags' ? { ...component, ...hint({ version: 1, path: '.' }) } : component));
    for (const [components, moved] of [[ROW, false], [inside, true]] as const) {
      const { view, data } = draw([list(), ...components], { rows });
      const tagsOf = (row: number): Element[] => [...rowsOf(view)[row]!.element!.lastElementChild!.children];
      const before = tagsOf(0);
      data('/rows', [rows[2], { ...rows[0], tags: ['a2', 'a'] }]);
      expect(tagsOf(1).map(tag => tag.textContent)).toEqual(['a2', 'a']);
      expect(tagsOf(1)).toEqual(moved ? [...before].reverse() : before);
    }
  });

  it('keeps its DOM ids, and no two rows share one', () => {
    const odd = ['a/b', 'a~1b', 'a%2Fb', '=a', 'a:b', '0', '__proto__'];
    const { view, data } = draw([list(), ...ROW], { rows: odd.map(id => ({ id, name: id, note: '', tags: [] })) });
    const ids = (): string[] => [...view.element.querySelectorAll('input')].map(({ id }) => id);
    const before = ids();
    expect([new Set(before).size, before.some(id => /\s/.test(id))]).toEqual([odd.length, false]);
    data('/rows', [...odd].reverse().map(id => ({ id, name: id, note: '', tags: [] })));
    expect(ids()).toEqual([...before].reverse());
  });
});

describe('the hint', () => {
  const rows = ['a', 'b', 'c'].map((id): Item => ({ id, name: id, note: id, tags: [] }));
  /** Whether the first element went to the end with its row. */
  function moves(extra: object, data = { rows } as object, last = [rows[1], rows[2], rows[0]] as unknown[]): boolean {
    const { view, data: write, reports } = draw([list(extra), ...ROW], data);
    const [first] = rowsOf(view);
    write('/rows', last);
    expect(shown(view).map(row => (row as unknown[])[1])).toEqual(last.map(row => (row as Item).name));
    expect(reports).toEqual([]);
    return rowsOf(view)[2]!.element === first!.element;
  }

  it('names the field, also one that is deeper in the row', () => {
    expect(moves(BY_ID)).toBe(true);
    const deep = rows.map(row => ({ ...row, meta: { 'the/id': row.id } }));
    expect(moves(hint({ version: 1, path: 'meta/the~1id' }), { rows: deep }, [deep[1], deep[2], deep[0]])).toBe(true);
  });

  it('that is absent, of another version or about nothing leaves the rows matched by position', () => {
    const wrong = [{ version: 2, path: 'id' }, { path: 'id' }, { version: 1 }, { version: 1, path: 3 }, { version: 1, path: 'nothing' }, { version: 1, path: '/id' }, { version: 1, path: 'a~' }, { version: 1, path: '__proto__' }, { version: 1, path: 'tags' }, 'id'];
    for (const extension of wrong) expect(moves(hint(extension)), JSON.stringify(extension)).toBe(false);
    expect(moves({})).toBe(false);
  });

  it('may have a path of 1,024 characters, and says nothing with one more', () => {
    // Empty parts are dropped, so both lead to the id. A server reads the same hint, and must name the rows alike.
    expect([1_022, 1_023].map(more => moves(hint({ version: 1, path: `id${'/'.repeat(more)}` })))).toEqual([true, false]);
  });

  it('counts a key that is too long, or holds half a character, as none', () => {
    for (const [id, expected] of [['x'.repeat(200), true], ['x'.repeat(201), false], ['\ud83d', false], ['\ud83d\ude00', true]] as const) {
      const first = { ...rows[0]!, id };
      expect(moves(BY_ID, { rows: [first, rows[1], rows[2]] }, [rows[1], rows[2], first]), id.slice(0, 5)).toBe(expected);
    }
  });

  it('holds for a list with places that nothing was written to', () => {
    const { view, data } = draw([list(), ...ROW], { rows: rows.slice(0, 1) });
    const [first] = rowsOf(view);
    data('/rows/3', rows[1]);
    expect(shown(view).map(row => (row as unknown[]).slice(0, 2))).toEqual([[0, 'a'], [1, ''], [2, ''], [3, 'b']]);
    data('/rows/1', rows[2]);
    expect(shown(view).map(row => (row as unknown[]).slice(0, 2))).toEqual([[0, 'a'], [1, 'c'], [2, ''], [3, 'b']]);
    expect(rowsOf(view)[0]!.element).toBe(first!.element);
  });

  it('may come later and go again, and the list may be another one', () => {
    const { view, send, data } = draw([list({}), ...ROW], { rows, others: [rows[1], rows[0]] });
    const names = (): unknown[] => shown(view).map(row => (row as unknown[])[1]);
    send(list());
    data('/rows', [rows[2], rows[0], rows[1]]);
    expect(names()).toEqual(['c', 'a', 'b']);
    send(list({}));
    data('/rows', [rows[1], rows[2]]);
    expect(names()).toEqual(['b', 'c']);
    send({ ...list(), children: { path: '/others', componentId: 'row' } });
    expect(names()).toEqual(['b', 'a']);
    data('/others/0/name', 'changed');
    expect(names()).toEqual(['changed', 'a']);
  });
});
