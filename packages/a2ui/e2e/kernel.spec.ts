// The renderer's core on a real page. Every test counts what the DOM was asked to do.
import type { Json } from '../src/index.js';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

const dom = (counts: Partial<Counts> = {}): Counts => ({ created: 0, removed: 0, moved: 0, texts: 0, attributes: 0, ...counts });

test.describe('what a change touches', () => {
  test('one property, and only the node bound to it', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages } = rig;
      const set = rig.draw({ dataModel: { on: true }, components: [
        { id: 'root', component: 'Column', children: ['flags', 'text'] },
        { id: 'flags', component: 'Flags', on: { '@path': '/on' }, size: 'small', note: 'n' }, { id: 'text', component: 'Text', text: 'a' }] });
      const steps = [set.first];
      set.send(messages.components([{ id: 'text', component: 'Text', text: 'b' }])); steps.push(set.count());
      set.send(messages.components([{ id: 'flags', component: 'Flags', on: { '@path': '/on' }, size: 'large', note: 'n' }])); steps.push(set.count());
      set.send(messages.data('/on', false)); steps.push(set.count());
      // Another value that means the same.
      set.send(messages.data('/on', 0)); steps.push(set.count());
      return { steps, html: set.find('.flags').outerHTML, text: set.find('.a2ui-text').textContent };
    });
    // The frame with its label and its box, the lists around the root and around its two children, and the three components.
    expect(seen.steps).toEqual([dom({ created: 4 + 2 + 1 + 2 + 1 + 2 }), dom({ texts: 1 }), dom({ attributes: 1 }), dom({ attributes: 1 }), dom()]);
    expect(seen.html).toBe('<p class="flags" data-on="false" data-size="large" data-note="n" data-a2ui-id="flags"></p>');
    expect(seen.text).toBe('b');
  });

  test('one cell among a thousand rows, of a table and of a template', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages } = rig;
      const rows = Array.from({ length: 1000 }, (_, index) => ({ id: `r${index}`, label: `row ${index}`, value: '0', delta: '0' }));
      const set = rig.draw({ dataModel: { rows }, components: [
        { id: 'root', component: 'Column', children: ['table', 'list'] }, { id: 'table', component: 'SummaryTable', title: 't', rows: { '@path': '/rows' } },
        { id: 'list', component: 'List', children: { path: '/rows', componentId: 'cell' } }, { id: 'cell', component: 'Text', text: { '@path': 'value' } }] });
      const steps: unknown[] = [set.processor.activeSubscriptions()];
      set.send(messages.data('/rows/700/value', 'x')); steps.push(set.count());
      set.send(messages.data('/rows/1000', { id: 'new', label: 'new', value: '1', delta: '0' })); steps.push(set.count());
      set.send(messages.data('/rows/1000/value', '2')); steps.push(set.count());
      return { steps, texts: [set.findAll('tr')[700]!.textContent, set.findAll('tr')[1000]!.textContent, set.findAll('.a2ui-list > *')[700]!.textContent, set.findAll('.a2ui-list > *')[1000]!.textContent] };
    });
    // One subscription of the table, one of the template, and one of each cell of it.
    expect(seen.steps).toEqual([1002, dom({ texts: 2 }), dom({ created: 7 + 2 }), dom({ texts: 2 })]);
    expect(seen.texts).toEqual(['row 700x0', 'new20', 'x', '2']);
  });

  test('a new type under the same id rebuilds that instance, and its bindings read nothing of what comes next', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages, runs } = rig;
      const set = rig.draw({ dataModel: { v: 'v' }, components: [
        { id: 'root', component: 'Column', children: ['before', 'probe', 'after'] }, { id: 'before', component: 'Text', text: 'b' }, { id: 'after', component: 'Text', text: 'a' },
        { id: 'probe', component: 'Probe', text: { '@path': '/v' } }] });
      const [before, probe, after] = set.findAll('.a2ui-column > *');
      const drawn = Object.fromEntries(runs);
      // The data changes first, so the bindings of the old instance are the first to be woken.
      set.send(messages.data('/v', 'w'), messages.components([{ id: 'probe', component: 'Text', text: 'now a text' }]), messages.components([{ id: 'root', component: 'Column', children: ['after', 'probe', 'before'] }]));
      const column = set.findAll('.a2ui-column > *');
      return { drawn, ran: Object.fromEntries(runs), counts: set.count(), same: [column[0] === after, column[2] === before], text: column[1]!.textContent, left: probe!.outerHTML, subscriptions: set.processor.activeSubscriptions() };
    });
    expect(seen.ran).toEqual(seen.drawn);
    expect(seen.counts).toEqual(dom({ created: 2, removed: 1, moved: 2 }));
    expect(seen).toMatchObject({ same: [true, true], text: 'now a text', left: '<output title="v" data-a2ui-id="probe"></output>', subscriptions: 0 });
  });

  test('a component that becomes another one draws none of its new children in the old place', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages, runs } = rig;
      const set = rig.draw({ components: [{ id: 'root', component: 'Card', child: 'c' }, { id: 'c', component: 'Card', child: 'a' }, { id: 'a', component: 'Text', text: 'a' }, { id: 'b', component: 'Probe', text: 'b' }] });
      runs.clear();
      // The old child changes first, so the position inside the old component is the first to be woken.
      set.send(messages.components([{ id: 'a', component: 'Probe', text: 'a' }]), messages.components([{ id: 'c', component: 'Button', child: 'b', action: { event: { name: 'go' } } }]));
      return { runs: Object.fromEntries(runs), counts: set.count(), html: set.find('.a2ui-card').innerHTML.replaceAll(/<!--.*?-->/g, '') };
    });
    expect(seen).toEqual({ runs: { b: 1, 'b effect': 1 }, counts: dom({ created: 9, removed: 5 }), html: '<button type="button" class="a2ui-button" data-variant="default" aria-describedby="a2ui-s::root:child:c:" data-a2ui-id="c"><output title="b" data-a2ui-id="b"></output>'
      + '<span class="a2ui-notes" id="a2ui-s::root:child:c:" aria-hidden="true"><span class="a2ui-error"></span><span class="a2ui-hint"></span></span></button>' });
  });

  test('the same type from another catalog is another component', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages, basicCatalog } = rig;
      const set = rig.draw({ components: [{ id: 'root', component: 'Text', text: 'x' }] });
      const [first] = set.findAll('.a2ui-text');
      set.send(messages.components([{ id: 'root', component: 'Text', text: 'x', '@catalogId': basicCatalog.id }]));
      return { counts: set.count(), same: set.find('.a2ui-text') === first };
    });
    expect(seen).toEqual({ counts: dom({ created: 2, removed: 2 }), same: false });
  });

  test('a child that has not arrived takes no space, and appears in place while nothing else is made again', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages, describeView, outline } = rig;
      const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['one', 'two', 'three'] }, { id: 'three', component: 'Text', text: '3' }] });
      const steps: unknown[] = [set.find('.a2ui-column').children.length, outline(describeView(set.view))];
      set.send(messages.components([{ id: 'two', component: 'Card', child: 'inner' }])); steps.push(set.count());
      set.send(messages.components([{ id: 'one', component: 'Text', text: '1' }, { id: 'inner', component: 'Text', text: '2' }])); steps.push(set.count());
      return { steps, text: set.find('.a2ui-column').textContent, reports: set.reports };
    });
    expect(seen.steps).toEqual([
      1, { id: 'root', type: 'Column', state: 'resolved', children: [{ id: 'one', state: 'pending' }, { id: 'two', state: 'pending' }, { id: 'three', type: 'Text', state: 'resolved', text: '3' }] },
      dom({ created: 3 }), dom({ created: 4 }),
    ]);
    expect([seen.text, seen.reports]).toEqual(['123', []]);
  });

  test('a surface with no root yet draws an empty frame, then the root', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const set = rig.draw({ components: [{ id: 'late', component: 'Text', text: 'here' }] });
      const empty = set.find('.a2ui-surface-content').children.length;
      set.send(rig.messages.components([{ id: 'root', component: 'Card', child: 'late' }]));
      return { empty, counts: set.count(), text: set.find('.a2ui-surface-content').textContent };
    });
    expect(seen).toEqual({ empty: 0, counts: dom({ created: 5 }), text: 'here' });
  });
});

test.describe('what cannot be drawn', () => {
  test('an unknown and a cyclic component leave nothing on the page, are reported once, and can still become something', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages, describeView, outline } = rig;
      const set = rig.draw({ components: [
        { id: 'root', component: 'Column', children: ['odd', 'loop', 'text'] }, { id: 'odd', component: 'NotOfThisCatalog' }, { id: 'loop', component: 'Card', child: 'root' }, { id: 'text', component: 'Text', text: 't' }] });
      await null;
      const tree = outline(describeView(set.view));
      const elements = set.find('.a2ui-column').children.length;
      set.send(messages.components([{ id: 'odd', component: 'Text', text: 'known' }]), messages.components([{ id: 'loop', component: 'Card', child: 'text' }]));
      await null;
      return { tree, elements, reports: set.reports.map(({ code, componentId, level, origin }) => [code, componentId, level, origin]), counts: set.count(), text: set.find('.a2ui-column').textContent };
    });
    expect(seen.tree).toMatchObject({ children: [{ id: 'odd', state: 'unknown-type' }, { id: 'loop', state: 'resolved', children: [{ id: 'root', state: 'cyclic' }] }, { id: 'text' }] });
    expect(seen.elements).toBe(2);
    expect(seen.reports).toEqual([['UNKNOWN_COMPONENT_TYPE', 'odd', 'error', 'message'], ['CYCLIC_REFERENCE', 'root', 'error', 'message']]);
    expect(seen.counts).toEqual(dom({ created: 4 }));
    expect(seen.text).toBe('knowntt');
  });

  test('a component inside itself in another row is no cycle', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const set = rig.draw({ dataModel: { name: 'a', kids: [{ name: 'b', kids: [{ name: 'c' }] }, { name: 'd' }] }, components: [
        { id: 'root', component: 'Column', children: ['name', 'kids'] }, { id: 'name', component: 'Text', text: { '@path': 'name' } }, { id: 'kids', component: 'List', children: { path: 'kids', componentId: 'root' } }] });
      await null;
      return { text: set.find('.a2ui-surface-content').textContent, reports: set.reports };
    });
    expect(seen).toEqual({ text: 'abcd', reports: [] });
  });

  // The engine refuses a message that would draw as much. A page can also write the data itself, as an input does.
  test('fifty levels below the root are drawn and the next one is not', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const cards = Array.from({ length: 15 }, (_, level) => ({ id: `c${level}`, component: 'Card', child: level === 14 ? 'kids' : `c${level + 1}` }));
      const set = rig.draw({ dataModel: {}, components: [{ id: 'root', component: 'Card', child: 'c0' }, ...cards, { id: 'kids', component: 'List', children: { path: 'kids', componentId: 'root' } }] });
      const kids = (levels: number): Json => (levels === 0 ? {} : { kids: [kids(levels - 1)] });
      set.surface.dataModel.set('/kids', [kids(1)]);
      await null;
      const levels = (): number => Math.max(...set.findAll('[data-a2ui-id]').map(element => { let count = 0; for (let at = element.parentElement?.closest('[data-a2ui-id]'); at; at = at.parentElement?.closest('[data-a2ui-id]')) count += 1; return count; }));
      const fits = [levels(), set.codes()];
      set.surface.dataModel.set('/kids', [kids(2)]);
      await null;
      return [fits, [levels(), set.codes()]];
    });
    // Seventeen components for each level of the data. Three times seventeen end fifty levels below the root.
    expect(seen).toEqual([[50, []], [50, ['RECURSION_LIMIT_EXCEEDED root']]]);
  });

  test('ten thousand instances are drawn and no more, however the rows multiply', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const list = (id: string, componentId: string): object => ({ id, component: 'List', children: { path: '/rows', componentId } });
      const set = rig.draw({ dataModel: { rows: [] }, components: [list('root', 'a'), list('a', 'b'), list('b', 'c'), { id: 'c', component: 'Text', text: 'c' }] });
      set.surface.dataModel.set('/rows', Array.from({ length: 200 }, () => 0));
      await null;
      return { drawn: set.findAll('[data-a2ui-id]').length, reports: [...new Set(set.reports.map(({ code }) => code))] };
    });
    expect(seen).toEqual({ drawn: 10_000, reports: ['RECURSION_LIMIT_EXCEEDED'] });
  });

  test('a component that is never sent counts for each row like one that is drawn, up to ten thousand, whoever writes the rows', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      type Instances = ReturnType<ReturnType<typeof rig.draw>['view']['instances']>;
      const held = (instances: Instances): number => instances.reduce((sum, { positions }) => [...positions.values()].reduce((sum, position) => sum + held(position()), sum + 1), 0);
      const list = (id: string, componentId: string): object => ({ id, component: 'List', children: { path: '/rows', componentId } });
      const steps: Record<string, unknown> = {};
      const look = async (name: string, { view, findAll, codes }: ReturnType<typeof rig.draw>): Promise<void> => {
        await null;
        steps[name] = [held(view.instances()), findAll('.a2ui-list').length, codes()];
      };

      // The page's own code writes. Lists that are there become long, and as many come.
      const written = rig.draw({ dataModel: { rows: Array.from({ length: 99 }, () => 0) }, components: [list('root', 'row'), list('row', 'cell')] });
      written.count.stop();
      await look('before', written);
      written.surface.dataModel.set('/rows', Array.from({ length: 5000 }, () => 0));
      await look('written', written);
      // What was counted is given back exactly once, however often it comes and goes.
      for (let time = 0; time < 5; time += 1) {
        written.surface.dataModel.set('/rows', []);
        written.surface.dataModel.set('/rows', Array.from({ length: 99 }, () => 0));
      }
      await look('after', written);
      written.view.dispose();

      // A person types into a field that is bound to a place far down the list.
      const typed = rig.draw({ catalogId: rig.controls.id, dataModel: { rows: [] }, components: [
        { id: 'root', component: 'Column', children: ['entry', 'list'] }, { id: 'entry', component: 'Entry', label: 'l', value: { '@path': '/rows/9999/x' } }, list('list', 'row'), list('row', 'cell')] });
      typed.count.stop();
      const field = typed.find('input') as HTMLInputElement;
      field.value = 'x';
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await look('typed', typed);
      typed.view.dispose();

      // Settings that let a cycle in: the tree counts the inner one once, and it is drawn again in each row.
      const cyclic = rig.draw({ dataModel: { rows: Array.from({ length: 40 }, () => 0) }, components: [list('root', 'root')] });
      cyclic.count.stop();
      await look('cyclic', cyclic);
      // The page still takes what comes.
      cyclic.send(messages.components([{ id: 'root', component: 'Text', text: 'on' }]));
      steps.text = cyclic.find('.a2ui-surface-content').textContent;
      return steps;
    });
    const cut = 'RECURSION_LIMIT_EXCEEDED';
    expect(seen.before).toEqual([1 + 99 + 99 * 99, 100, []]);
    // FORMA-565: there is one count. A component has a place whether it is drawn or not, and 10,000 have one. It was
    // 20,000 held of which 10,000 were drawn, so these numbers were 20,000 with 5,001 and 9,998 lists.
    // The 99 rows that were there keep their 99 cells each. Of the 4,901 that come, 99 find a place, and no cell of theirs.
    expect(seen.written).toEqual([10_000, 199, [`${cut} row`, `${cut} cell`]]);
    expect(seen.after).toEqual([1 + 99 + 99 * 99, 100, [`${cut} row`, `${cut} cell`]]);
    // The root, the field, the list, and as many of its rows as fit. None of them has a cell.
    expect(seen.typed).toEqual([10_000, 9998, [`${cut} row`, `${cut} cell`]]);
    // Many of these are inside themselves for the same row, so they have a place and are not drawn.
    const [held, lists, codes] = seen.cyclic as [number, number, string[]];
    expect([held, lists < 10_000, codes.sort()]).toEqual([10_000, true, ['CYCLIC_REFERENCE root', `${cut} root`]]);
    expect(seen.text).toBe('on');
  });

  test('a list that was cut is made again when there is room, and one message may replace all that is held', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const list = (id: string, path: string, componentId: string): object => ({ id, component: 'List', children: { path, componentId } });
      const zeros = (length: number): number[] => Array.from({ length }, () => 0);
      const set = rig.draw({ dataModel: { a: zeros(9990), b: [], c: [] }, components: [
        { id: 'root', component: 'Column', children: ['one', 'two', 'three'] }, list('one', '/a', 'x'), list('two', '/b', 'y'), list('three', '/c', 'z')] });
      set.count.stop();
      const sizes = (): number[] => [...set.view.instances()[0]!.positions.values()][0]!().map(({ positions }) => [...positions.values()][0]!().length);
      const steps: unknown[] = [];
      const step = async (): Promise<void> => { await null; steps.push([sizes(), set.codes()]); };
      // What leaves and what comes are both there for a moment, and all of it is drawn.
      set.send(messages.data('/', { a: [], b: zeros(9990), c: [] }));
      await step();
      set.surface.dataModel.set('/b', zeros(9996));
      set.surface.dataModel.set('/a', zeros(10_000));
      set.surface.dataModel.set('/c', zeros(9000));
      await step();
      set.surface.dataModel.set('/a', []);
      set.surface.dataModel.set('/b', zeros(500));
      await step();
      set.send(messages.components([{ id: 'z', component: 'Text', text: 'z' }]));
      await step();
      return { steps, texts: set.findAll('.a2ui-text').length };
    });
    const cut = ['RECURSION_LIMIT_EXCEEDED x', 'RECURSION_LIMIT_EXCEEDED z'];
    // FORMA-565: there is one count of 10,000 places, where 20,000 were held. With the root and the three lists the
    // second list fills it in the second step, so none of the first and the third is made: that was [10,000, 9,996, 0].
    // In the third step they come when the second lets go, and not only when their component is sent: that was [0, 500, 0].
    expect(seen).toEqual({ steps: [[[0, 9990, 0], []], [[0, 9996, 0], cut], [[0, 500, 9000], cut], [[0, 500, 9000], cut]], texts: 9000 });
  });

  test('rows that make room for others do not count against the ten thousand', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const rows = (name: string): object[] => Array.from({ length: 6000 }, (_, index) => ({ t: `${name}${index}` }));
      const list = (path: string): object => ({ id: 'root', component: 'List', children: { path, componentId: 'row' } });
      const set = rig.draw({ dataModel: { a: rows('a'), b: rows('b') }, components: [list('/a'), { id: 'row', component: 'Text', text: { '@path': 't' } }] });
      set.count.stop();
      const steps: unknown[] = [];
      const step = async (...sent: Parameters<typeof set.send>): Promise<void> => {
        set.send(...sent);
        await null;
        const drawn = set.findAll('.a2ui-list > *');
        steps.push([drawn.length, drawn.at(-1)!.textContent, set.codes()]);
      };
      await step(messages.components([list('/b')]));
      await step(messages.components([{ id: 'row', component: 'Probe', text: { '@path': 't' } }]));
      await step(messages.components([{ id: 'row', component: 'Text', text: { '@path': 't' } }]));
      await step(messages.data('/b', rows('c').slice(0, 3)));
      // What was counted is given back exactly once, so there is room for as many as before and for no more.
      set.surface.dataModel.set('/b', Array.from({ length: 10_000 }, (_, index) => ({ t: String(index) })));
      await step();
      set.surface.dataModel.set('/b', []);
      set.surface.dataModel.set('/b', Array.from({ length: 10_000 }, () => ({ t: 'again' })));
      await step();
      return steps;
    });
    // The root is the ten thousandth. Core makes new rows from the end, so the one left out is the first of them.
    expect(seen).toEqual([[6000, 'b5999', []], [6000, '', []], [6000, 'b5999', []], [3, 'c2', []], [9999, '9999', ['RECURSION_LIMIT_EXCEEDED row']], [9999, 'again', ['RECURSION_LIMIT_EXCEEDED row']]]);
  });

  test('one large value in every row of a template is drawn up to ten million characters, and costs no more than that', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const wide = '\u6f22'.repeat(99_990);
      const steps: unknown[] = [];
      for (const [value, dataModel, component] of [
        // An object becomes a new text in each row, and so does what a template writes. A text is one and the same.
        [{ '@path': '/large' }, { large: { a: wide } }, 'Field'],
        [{ '@call': 'formatString', args: { value: 'as a text ${/large}' }, catalogId: rig.basicCatalog.id }, { large: wide.slice(20) }, 'Field'],
        [{ '@path': '/large' }, { large: wide }, 'Field'],
        // This one is written by hand, and draws what `prop` gives it.
        [{ '@path': '/large' }, { large: wide }, 'Probe'],
      ] as const) {
        const set = rig.draw({ dataModel: { ...dataModel, rows: Array.from({ length: 9999 }, () => 0) }, components: [
          { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component, ...(component === 'Field' ? { label: value, value } : { text: value }) }] });
        set.count.stop();
        await null;
        const long = set.findAll('.field span, .field input, output').map(place => (place as HTMLInputElement).value || place.title || place.textContent!).filter(text => text.length > 99_900);
        steps.push([set.findAll('.a2ui-list > *').length, long.length, set.codes()]);
        set.view.dispose();
        set.host.remove();
      }
      return steps;
    });
    expect(seen).toEqual([1, 2, 3, 4].map(() => [9999, 100, ['RECURSION_LIMIT_EXCEEDED row']]));
  });

  test('a list with a call in every cell, under the cap of one event, does not fill the memory of the tab', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const cell = { '@call': 'formatString', args: { value: 'x${/l}' } };
      const rows = Array.from({ length: 5450 }, (_, index) => ({ id: `${index}`, label: cell, value: cell, delta: cell }));
      const update = messages.components([{ id: 'table', component: 'SummaryTable', title: 'title', rows }]);
      const set = rig.draw({ dataModel: { l: '\u6f22'.repeat(99_990) }, components: [{ id: 'root', component: 'Column', children: ['table'] }] });
      set.count.stop();
      set.send(update);
      await null;
      const steps: unknown[] = [JSON.stringify(update).length < 1_048_576, set.find('caption').textContent, set.findAll('tr').length, set.codes()];
      set.send(messages.data('/l', 'y'));
      steps.push(set.findAll('tr').length, set.find('tr').textContent);
      return steps;
    });
    expect(seen).toEqual([true, 'title', 0, ['RECURSION_LIMIT_EXCEEDED table'], 5450, 'xyxyxy']);
  });

  test('rows that each read one large text stop at ten million characters between them', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const catalogId = rig.basicCatalog.id;
      const long = { '@call': 'length', args: { value: { '@path': '/big' }, min: 1 }, catalogId };
      const text = { '@call': 'and', args: { values: Array.from({ length: 9 }, () => long) }, catalogId };
      const set = rig.draw({ dataModel: { big: 'a'.repeat(1_000_000), rows: Array.from({ length: 9998 }, () => 0) }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } }, { id: 'row', component: 'Probe', text }] });
      set.count.stop();
      await null;
      const drawn = () => set.findAll('output').filter(place => place.title === 'true').length;
      // The first row reads nine million characters, and the second one comes to the end.
      const steps: unknown[] = [set.findAll('.a2ui-list > *').length, drawn(), set.codes()];
      set.send(rig.messages.data('/big', 'a'));
      steps.push(drawn());
      return steps;
    });
    expect(seen).toEqual([9998, 1, ['RECURSION_LIMIT_EXCEEDED row'], 9998]);
  });

  test('a component written by hand counts only the text it shows now, however often that changed', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const set = rig.draw({ dataModel: { t: '' }, components: [{ id: 'root', component: 'ThrowsInBody', text: { '@path': '/t' } }] });
      for (let index = 0; index < 14; index += 1) set.send(rig.messages.data('/t', String.fromCharCode(97 + index).repeat(1_000_000)));
      await null;
      const text = set.find('i').textContent!;
      return [text.length, text.charAt(0), set.codes(), set.processor.activeSubscriptions()];
    });
    expect(seen).toEqual([1_000_000, 'n', [], 1]);
  });

  test('text that makes room for other text does not count against the ten million characters', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const rows = (letter: string, count: number): object[] => Array.from({ length: count }, () => ({ t: letter.repeat(1_000_000) }));
      const list = (path: string): object => ({ id: 'root', component: 'List', children: { path, componentId: 'row' } });
      const set = rig.draw({ dataModel: { a: rows('a', 10), b: rows('b', 10) }, components: [list('/a'), { id: 'row', component: 'Text', text: { '@path': 't' } }] });
      set.count.stop();
      const steps: unknown[] = [];
      const step = async (...sent: Parameters<typeof set.send>): Promise<void> => {
        set.send(...sent);
        await null;
        const texts = set.findAll('.a2ui-list > *').map(({ textContent }) => textContent!);
        steps.push([texts.filter(text => text.length === 1_000_000).length, texts.map(text => text.charAt(0)).join(''), set.codes()]);
      };
      await step();
      // Other rows, other text in the same rows, and the same rows drawn as another component and back.
      await step(messages.components([list('/b')]));
      await step(...Array.from({ length: 10 }, (_, index) => messages.data(`/b/${index}/t`, 'c'.repeat(1_000_000))));
      await step(messages.components([{ id: 'row', component: 'Card', child: 'none' }]));
      await step(messages.components([{ id: 'row', component: 'Text', text: { '@path': 't' } }]));
      // There is no room for one character more, and there is again once a row has left.
      await step(messages.data('/b/10', { t: 'd' }));
      await step(messages.data('/b', rows('e', 9)), messages.data('/b/9', { t: 'f' }));
      // A text that is one character too long takes no room from the one after it.
      await step(messages.data('/b/9/t', 'g'.repeat(1_000_001)), messages.data('/b/10', { t: 'h' }));
      return steps;
    });
    const over = ['RECURSION_LIMIT_EXCEEDED row'];
    expect(seen).toEqual([[10, 'a'.repeat(10), []], [10, 'b'.repeat(10), []], [10, 'c'.repeat(10), []], [0, '', []], [10, 'c'.repeat(10), []], [10, 'c'.repeat(10), over], [9, `${'e'.repeat(9)}f`, over], [9, `${'e'.repeat(9)}h`, over]]);
  });

  for (const [type, about] of [['ThrowsInBody', 'in its body'], ['ThrowsInBinding', 'in the first run of a binding'], ['ReturnsNothing', 'by returning nothing'], ['ReturnsTwo', 'by returning two elements']] as const) {
    test(`a component that fails ${about} is reported once, leaves nothing alive, and is drawn when the agent mends it`, async ({ page }) => {
      const seen = await page.evaluate(async type => {
        const { messages, runs, errors } = rig;
        const set = rig.draw({ dataModel: { v: 'bad', t: 'around' }, components: [
          { id: 'root', component: 'Column', children: ['x', 'text'] }, { id: 'x', component: type, text: { '@path': '/v' } }, { id: 'text', component: 'Text', text: { '@path': '/t' } }] });
        await null;
        const steps: unknown[] = [set.find('.a2ui-column').children.length, set.processor.activeSubscriptions(), set.codes()];
        const [report] = set.reports;
        runs.clear();
        set.send(messages.data('/v', 'still bad'), messages.data('/t', 'still here')); steps.push(set.find('.a2ui-column').textContent, [...runs]);
        set.send(messages.components([{ id: 'x', component: 'Text', text: 'mended' }])); steps.push(set.find('.a2ui-column').textContent);
        await null;
        return { steps, report: { ...report, detail: String(report?.detail) }, errors, reports: set.reports.length };
      }, type);
      expect(seen.steps).toEqual([1, 1, ['EXECUTION_ERROR x'], 'still here', [], 'mendedstill here']);
      // What was thrown stays on the page.
      expect(seen.report).toMatchObject({ level: 'error', origin: 'renderer', surfaceId: 's', message: 'A component or a function threw.', detail: expect.stringMatching(/secret detail|one element/) });
      expect([seen.errors, seen.reports]).toEqual([[], 1]);
    });
  }

  test('a failed component of the same type is tried again when it is sent again', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const set = rig.draw({ components: [{ id: 'root', component: 'Column', children: ['x', 'text'] }, { id: 'x', component: 'ThrowsInBody', text: 'bad' }, { id: 'text', component: 'Text', text: 't' }] });
      await null;
      const text = set.find('.a2ui-text');
      const steps: unknown[] = [set.codes()];
      set.send(messages.components([{ id: 'x', component: 'ThrowsInBody', text: 'bad', press: { event: { name: 'other' } } }]));
      await null;
      steps.push(set.codes(), set.find('.a2ui-column').textContent);
      set.send(messages.components([{ id: 'x', component: 'ThrowsInBody', text: 'good' }]));
      await null;
      steps.push(set.codes().length, set.find('.a2ui-column').textContent);
      set.count();
      set.send(messages.components([{ id: 'x', component: 'ThrowsInBody', text: 'better' }]));
      return { steps, same: set.find('.a2ui-text') === text, counts: set.count(), text: set.find('.a2ui-column').textContent };
    });
    expect(seen.steps).toEqual([['EXECUTION_ERROR x'], ['EXECUTION_ERROR x', 'EXECUTION_ERROR x'], 't', 2, 'goodt']);
    expect(seen).toMatchObject({ same: true, counts: dom({ texts: 1 }), text: 'bettert' });
  });

  test('a binding that throws later costs itself: core tells the page, and the rest goes on', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages, errors } = rig;
      const set = rig.draw({ dataModel: { v: 'fine', t: 't' }, components: [
        { id: 'root', component: 'Column', children: ['x', 'text'] }, { id: 'x', component: 'ThrowsInBinding', text: { '@path': '/v' } }, { id: 'text', component: 'Text', text: { '@path': '/t' } }] });
      set.send(messages.data('/v', 'bad'), messages.data('/t', 'goes on'));
      await null;
      const broken = set.find('.a2ui-column').textContent;
      set.send(messages.data('/v', 'fine again'));
      return { broken, text: set.find('.a2ui-column').textContent, errors, reports: set.codes() };
    });
    expect(seen).toEqual({ broken: 'made before it threwfinegoes on', text: 'made before it threwfine againgoes on', errors: ['binding: secret detail: binding'], reports: [] });
  });

  test('a value that cannot be resolved is reported once and costs its own binding', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      const set = rig.draw({ dataModel: { t: 't', v: 'bad' }, components: [
        { id: 'root', component: 'Column', children: ['x', 'text', 'picky'] }, { id: 'x', component: 'Text', text: { '@call': 'noSuchFunction' } }, { id: 'text', component: 'Text', text: { '@path': '/t' } },
        { id: 'picky', component: 'Picky', text: { '@path': '/v' } }] });
      await null;
      const text = set.find('.a2ui-column').textContent;
      set.send(messages.data('/t', 'u'), messages.data('/v', 'good'));
      return { text, after: set.find('.a2ui-column').textContent, reports: set.codes(), errors: rig.errors };
    });
    expect(seen).toEqual({ text: 't', after: 'ugood', reports: ['EXPRESSION_ERROR x', 'EXECUTION_ERROR picky'], errors: [] });
  });

  test('whoever hears a report may answer at once, with a message or by taking the surface away', async ({ page }) => {
    const seen = await page.evaluate(async () => {
      const { messages } = rig;
      // What cannot be drawn stands in a position that is itself being made.
      const body = { dataModel: { t: 't' }, components: [{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Text', text: { '@path': '/t' } }, { id: 'card', component: 'Card', child: 'x' }, { id: 'x', component: 'NotOfThisCatalog' }] };
      const [mended, removed] = [rig.draw(body), rig.draw(body)];
      mended.processor.onReport(() => mended.send(messages.components([{ id: 'x', component: 'Text', text: 'mended' }])));
      removed.processor.onReport(() => removed.view.dispose());
      for (const set of [mended, removed]) set.send(messages.components([{ id: 'root', component: 'Column', children: ['card', 'a'] }]));
      await null;
      return [mended.host.textContent, removed.host.childNodes.length, removed.processor.activeSubscriptions()];
    });
    expect(seen).toEqual(['Assistantmendedt', 0, 0]);
  });
});

test('a component may take its own surface away while it is being drawn', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { hook, messages, mountSurface, renderSurfaces, stage } = rig;
    const body = (children: string[]) => ({ dataModel: { t: 't' }, components: [{ id: 'root', component: 'Column', children }, { id: 'calls', component: 'Calls' }, { id: 'after', component: 'Text', text: { '@path': '/t' } }] });
    const ends = { dispose: stage(), deleted: stage(), first: stage() };
    // In a list that is drawn again, with something after it still to come.
    for (const name of ['dispose', 'deleted'] as const) {
      const set = ends[name];
      set.send(messages.create(body([])));
      const view = mountSurface(set.processor.surface('s')!, set.host);
      hook.call = name === 'dispose' ? view.dispose : () => set.send(messages.remove());
      set.send(messages.components([{ id: 'root', component: 'Column', children: ['calls', 'after'] }]));
    }
    // And while the surface is drawn for the first time.
    renderSurfaces(ends.first.processor, ends.first.host);
    hook.call = () => ends.first.send(messages.remove());
    ends.first.send(messages.create(body(['calls', 'after'])));
    hook.call = () => {};
    return { ends: Object.values(ends).map(({ host, processor }) => [host.childNodes.length, processor.activeSubscriptions()]), reports: ends.first.codes(), errors: rig.errors };
  });
  expect(seen).toEqual({ ends: [[0, 0], [0, 0], [0, 0]], reports: [], errors: [] });
});

test('nothing more is drawn, or waits to be drawn, once a component took its view away', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { hook, messages, mountSurface, runs, stage } = rig;
    const set = stage();
    set.send(messages.create({ components: [{ id: 'root', component: 'Column', children: [] }, { id: 'calls', component: 'Calls' }, { id: 'after', component: 'Probe', text: '' }] }));
    const surface = set.processor.surface('s')!;
    const model = surface.component('calls');
    const { definition } = model;
    let looks = 0;
    model.definition = () => { looks += 1; return definition.call(model); };
    const view = mountSurface(surface, set.host);
    hook.call = () => { view.dispose(); throw new Error('and it fails too'); };
    set.send(messages.components([{ id: 'root', component: 'Column', children: ['calls', 'after'] }]));
    const steps = [looks];
    hook.call = () => {};
    set.send(messages.components([{ id: 'calls', component: 'Text', text: 'mended' }]));
    steps.push(looks);
    return { steps, runs: [...runs], nodes: set.host.childNodes.length };
  });
  // It is looked at once, to hear when it is sent again, and that ends at once.
  expect(seen).toEqual({ steps: [1, 1], runs: [], nodes: 0 });
});

test('a component may change the list it stands in while it is being drawn for the first time', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { hook, messages, mountSurface, describeView, stage } = rig;
    const set = stage();
    const column = (...children: string[]): object => ({ id: 'root', component: 'Column', children });
    set.send(messages.create({ dataModel: { t: 't' }, components: [column('calls', 'gone') as { id: string }, { id: 'calls', component: 'Calls' }, { id: 'gone', component: 'Text', text: { '@path': '/t' } }, { id: 'new', component: 'Text', text: 'new' }] }));
    hook.call = () => set.send(messages.components([column('new', 'calls') as { id: string }]));
    const view = mountSurface(set.processor.surface('s')!, set.host);
    hook.call = () => {};
    describeView(view);
    return [set.host.querySelector('.a2ui-column')!.innerHTML.replaceAll(/<!--.*?-->/g, ''), set.processor.activeSubscriptions(), rig.errors];
  });
  expect(seen).toEqual(['<span class="a2ui-text" data-variant="body" data-a2ui-id="new">new</span><i data-a2ui-id="calls"></i>', 0, []]);
});

test('every value is brought to its declared type', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages } = rig;
    const set = rig.draw({ dataModel: {}, components: [{ id: 'root', component: 'Flags', on: { '@path': '/on' }, size: { '@path': '/size' }, count: { '@path': '/count' }, note: { '@path': '/note' } }] });
    const flags = set.find('.flags');
    const read = (): unknown[] => ['on', 'size', 'count', 'note'].map(name => flags.dataset[name] ?? null);
    const steps = [read()];
    for (const [path, value] of [['/on', 'TRUE'], ['/on', 'yes'], ['/on', { valid: true }], ['/on', [1]], ['/on', 2], ['/size', 'huge'], ['/size', 'large'], ['/size', { small: true }], ['/count', '3'], ['/count', '3 pieces'], ['/count', 0], ['/count', null], ['/note', ['a', { b: 1 }]], ['/note', false], ['/note', null]] as const) {
      set.send(messages.data(path, value));
      steps.push([path, JSON.stringify(value), ...read()]);
    }
    return steps;
  });
  expect(seen).toEqual([
    ['false', null, null, null],
    ['/on', '"TRUE"', 'true', null, null, null], ['/on', '"yes"', 'false', null, null, null], ['/on', '{"valid":true}', 'true', null, null, null], ['/on', '[1]', 'false', null, null, null], ['/on', '2', 'true', null, null, null],
    ['/size', '"huge"', 'true', null, null, null], ['/size', '"large"', 'true', 'large', null, null], ['/size', '{"small":true}', 'true', null, null, null],
    ['/count', '"3"', 'true', null, '3', null], ['/count', '"3 pieces"', 'true', null, null, null], ['/count', '0', 'true', null, '0', null], ['/count', 'null', 'true', null, null, null],
    ['/note', '["a",{"b":1}]', 'true', null, null, '["a",{"b":1}]'], ['/note', 'false', 'true', null, null, 'false'], ['/note', 'null', 'true', null, null, null],
  ]);
});

test('messages sent from an effect make rows that outlive its next run', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { core, messages } = rig;
    const row = (id: string): object => ({ id, label: id, value: '0', delta: '' });
    const set = rig.draw({ dataModel: { rows: [row('a')], t: '1' }, components: [
      { id: 'root', component: 'Column', children: ['table', 'list'] }, { id: 'table', component: 'SummaryTable', title: '', rows: { '@path': '/rows' } },
      { id: 'list', component: 'List', children: { path: '/rows', componentId: 'item' } }, { id: 'item', component: 'Text', text: { '@path': 'value' } }] });
    const [sent, setSent] = core.createSignal(['b']);
    const stop = core.createRoot(dispose => {
      core.createEffect(() => set.send(...sent().map((id, index) => messages.data(`/rows/${index + 1}`, row(id)))));
      return dispose;
    });
    setSent(['b', 'c']);
    stop();
    set.send(...[0, 1, 2].map(index => messages.data(`/rows/${index}/value`, `${index}!`)));
    return [set.findAll('td:nth-child(2)').map(cell => cell.textContent), set.findAll('.a2ui-list > *').map(item => item.textContent)];
  });
  expect(seen).toEqual([['0!', '1!', '2!'], ['0!', '1!', '2!']]);
});

test('what a view shows after a message from an effect follows the data once that effect has run again', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { controls, core, messages } = rig;
    const sheet = (open: boolean): object => ({ id: 'root', component: 'Sheet', title: 'T', open, count: { '@path': '/count' }, lines: { '@path': '/lines' } });
    const set = rig.draw({ catalogId: controls.id, dataModel: { count: 0, lines: [{ id: 'a', text: 'before' }] }, components: [sheet(false)] });
    const [sent, setSent] = core.createSignal(0);
    const stop = core.createRoot(dispose => {
      core.createEffect(() => set.send(sent() === 1 ? messages.components([sheet(true)]) : messages.data('/count', sent())));
      return dispose;
    });
    const line = () => set.findAll('li').map(each => each.firstChild!.textContent);
    setSent(1);
    const steps = [line()];
    setSent(2);
    set.send(messages.data('/lines/0/text', 'after'));
    steps.push(line());
    stop();
    return steps;
  });
  expect(seen).toEqual([['before'], ['after']]);
});

// Each row has a child position of its own, and one message changes them all.
test.describe('three thousand positions that change in one message', () => {
  const ROWS = 3000;
  const text = (id: string, text: unknown): object => ({ id, component: 'Text', text });
  const list = { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' } };
  const card = { id: 'row', component: 'Card', child: 'x' };
  const row = (...children: string[]): object => ({ id: 'row', component: 'Row', children });
  const table = { id: 'row', component: 'SummaryTable', title: '', rows: { '@path': '/shared' } };
  const shared = (id: string): object => ({ id, label: id, value: '', delta: '' });
  const cases: [name: string, before: object[], message: { components: object[] } | { path: string; value: unknown }, selector: string, texts: string[]][] = [
    ['a child that arrives late', [list, card], { components: [text('x', 'late')] }, '.a2ui-card', ['late']],
    ['a child more', [list, row('x'), text('x', 'x'), text('y', 'y')], { components: [row('y', 'x')] }, '.a2ui-row', ['yx']],
    ['another type of child', [list, card, text('x', 'x'), text('y', 'inside')], { components: [{ id: 'x', component: 'Button', child: 'y', action: { event: { name: 'go' } } }] }, '.a2ui-card > button', ['inside']],
    ['a component that is mended', [list, card, { id: 'x', component: 'ThrowsInBody', text: 'bad' }], { components: [{ id: 'x', component: 'ThrowsInBody', text: 'good' }] }, '.a2ui-card', ['good']],
    ['a row more in a table', [list, table], { path: '/shared/1', value: shared('b') }, 'tbody', ['ab']],
  ];
  for (const [name, before, message, selector, texts] of cases) test(name, async ({ page }) => {
    const seen = await page.evaluate(async ([ROWS, before, message, selector, first]) => {
      const { messages, errors, describeView } = rig;
      const set = rig.draw({ dataModel: { rows: Array.from({ length: ROWS }, () => 0), shared: [first] }, components: before as Record<string, unknown>[] });
      set.count.stop();
      set.send('path' in message ? messages.data(message.path, message.value) : messages.components(message.components as Record<string, unknown>[]));
      await null;
      const drawn = set.findAll(selector);
      return { rows: drawn.length, texts: [...new Set(drawn.map(({ textContent }) => textContent))], errors, instances: describeView(set.view)?.children?.length };
    }, [ROWS, before, message, selector, shared('a')] as const);
    expect(seen).toEqual({ rows: ROWS, texts, errors: [], instances: ROWS });
  });
});

test.describe('a row belongs to its list, whichever effect it was made in', () => {
  test('when a component beside it is mended in the same message', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { messages, describeView, outline } = rig;
      const set = rig.draw({ dataModel: { t: 'one' }, components: [{ id: 'root', component: 'Column', children: ['c', 'a'] }, { id: 'c', component: 'ThrowsInBody', text: 'bad' }] });
      set.send(messages.components([{ id: 'a', component: 'Text', text: 'A' }, { id: 'c', component: 'Text', text: { '@path': '/t' } }]));
      const steps = [set.find('.a2ui-column').textContent];
      set.send(messages.data('/t', 'two')); steps.push(set.find('.a2ui-column').textContent);
      set.send(messages.components([{ id: 'c', component: 'Text', text: 'three' }])); steps.push(set.find('.a2ui-column').textContent);
      return { steps, tree: outline(describeView(set.view)) };
    });
    expect(seen.steps).toEqual(['oneA', 'twoA', 'threeA']);
    expect(seen.tree).toMatchObject({ children: [{ id: 'c', state: 'resolved', text: 'three' }, { id: 'a', state: 'resolved', text: 'A' }] });
  });

  // An effect of a component runs in the same flush and writes a signal, before the list is written or after.
  for (const children of [['echo', 'list'], ['list', 'echo'], ['echo', 'table'], ['table', 'echo'], ['list', 'table', 'echo']]) test(`when a component keeps a state in step: ${children.join()}`, async ({ page }) => {
    const seen = await page.evaluate(children => {
      const { messages, describeView, errors } = rig;
      const row = (id: string): object => ({ id, label: id, value: '0', delta: '' });
      const set = rig.draw({ dataModel: { e: 'e1', v: '1', rows: [row('p')] }, components: [
        { id: 'root', component: 'Column', children }, { id: 'echo', component: 'Echo', text: { '@path': '/e' } }, { id: 'list', component: 'Column', children: ['a'] },
        { id: 'table', component: 'SummaryTable', title: '', rows: { '@path': '/rows' } }, { id: 'a', component: 'Text', text: 'a' }, { id: 'b', component: 'Text', text: { '@path': '/v' } }] });
      const read = (): string => children.map(id => set.find(id === 'table' ? 'tbody' : `[data-a2ui-id=${id}]`).textContent).join(' ');
      set.send(messages.components([{ id: 'list', component: 'Column', children: ['a', 'b'] }]), messages.data('/rows/1', row('q')), messages.data('/e', 'e2'));
      const steps = [read()];
      // The effect runs again.
      set.send(messages.data('/e', 'e3'));
      set.send(messages.data('/v', '9'), messages.data('/rows/1/value', '9')); steps.push(read());
      describeView(set.view);
      return { steps, errors };
    }, children);
    const shows = (texts: Record<string, string>): string => children.map(id => texts[id]).join(' ');
    expect(seen).toEqual({ steps: [shows({ echo: 'e2', list: 'a1', table: 'p0q0' }), shows({ echo: 'e3', list: 'a9', table: 'p0q9' })], errors: [] });
  });

  test('when the message is sent from an effect, and a component adds to the list while it is being drawn', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { core, hook, messages, describeView, renderSurfaces, stage } = rig;
      const set = stage();
      const text = (id: string): { id: string } => ({ id, component: 'Text', text: { '@path': '/t' } }) as { id: string };
      const column = (...children: string[]): { id: string } => ({ id: 'root', component: 'Column', children }) as { id: string };
      const drawn = renderSurfaces(set.processor, set.host);
      hook.call = () => set.send(messages.components([column('calls', 'a', 'bad'), text('a'), { id: 'bad', component: 'ThrowsInBody', text: 'bad' }]));
      const [sent, setSent] = core.createSignal(1);
      core.createRoot(() => core.createEffect(() => { set.send(sent() === 1 ? messages.create({ dataModel: { t: '1' }, components: [column('calls'), { id: 'calls', component: 'Calls' }] }) : messages.data('/t', '2')); }));
      hook.call = () => {};
      const read = (): string => set.host.querySelector('.a2ui-column')!.textContent;
      const steps = [read()];
      // The effect runs again, and everything goes on.
      setSent(2); steps.push(read());
      set.send(messages.data('/t', '3')); steps.push(read());
      set.send(messages.components([{ id: 'bad', component: 'ThrowsInBody', text: 'good' }])); steps.push(read());
      describeView(drawn.view('s')!);
      return steps;
    });
    expect(seen).toEqual(['1', '2', '3', '3good']);
  });

  test('when it is taken away and put back in one batch, and somebody looks in between', async ({ page }) => {
    const seen = await page.evaluate(() => {
      const { core, messages, describeView } = rig;
      const column = (...children: string[]): object => ({ id: 'root', component: 'Column', children });
      const set = rig.draw({ dataModel: { t: '1' }, components: [column('a', 'b') as { id: string }, { id: 'a', component: 'Text', text: { '@path': '/t' } }, { id: 'b', component: 'Text', text: 'b' }] });
      core.batch(() => {
        set.send(messages.components([column('b') as { id: string }]));
        set.view.instances()[0]!.positions.get('children')!();
        set.send(messages.components([column('a', 'b') as { id: string }]));
      });
      set.send(messages.data('/t', '2'));
      describeView(set.view);
      return [set.find('.a2ui-column').textContent, set.processor.activeSubscriptions()];
    });
    expect(seen).toEqual(['2b', 1]);
  });
});
