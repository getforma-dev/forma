// The renderer's core on a real page. Every test counts what the DOM was asked to do.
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
    expect(seen).toEqual({ runs: { b: 1, 'b effect': 1 }, counts: dom({ created: 4, removed: 5 }), html: '<button type="button" class="a2ui-button" data-a2ui-id="c"><output title="b" data-a2ui-id="b"></output></button>' });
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
      const kids = (levels: number): object => (levels === 0 ? {} : { kids: [kids(levels - 1)] });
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

test('every value is brought to its declared type', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages } = rig;
    const set = rig.draw({ dataModel: {}, components: [{ id: 'root', component: 'Flags', on: { '@path': '/on' }, size: { '@path': '/size' }, count: { '@path': '/count' }, note: { '@path': '/note' } }] });
    const flags = set.find('.flags');
    const read = (): unknown[] => ['on', 'size', 'count', 'note'].map(name => flags.dataset[name] ?? null);
    const steps = [read()];
    for (const [path, value] of [['/on', 'TRUE'], ['/on', 'yes'], ['/on', { valid: true }], ['/on', [1]], ['/on', 2], ['/size', 'huge'], ['/size', 'large'], ['/size', { small: true }], ['/count', '3'], ['/count', 0], ['/count', null], ['/note', ['a', { b: 1 }]], ['/note', false], ['/note', null]] as const) {
      set.send(messages.data(path, value));
      steps.push([path, JSON.stringify(value), ...read()]);
    }
    return steps;
  });
  expect(seen).toEqual([
    ['false', null, null, null],
    ['/on', '"TRUE"', 'true', null, null, null], ['/on', '"yes"', 'false', null, null, null], ['/on', '{"valid":true}', 'true', null, null, null], ['/on', '[1]', 'false', null, null, null], ['/on', '2', 'true', null, null, null],
    ['/size', '"huge"', 'true', null, null, null], ['/size', '"large"', 'true', 'large', null, null], ['/size', '{"small":true}', 'true', null, null, null],
    ['/count', '"3"', 'true', null, null, null], ['/count', '0', 'true', null, '0', null], ['/count', 'null', 'true', null, null, null],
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
