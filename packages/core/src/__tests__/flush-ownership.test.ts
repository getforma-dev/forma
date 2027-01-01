/**
 * What a write makes belongs to what reads it (FORMA-336, FORMA-659).
 *
 * A signal write runs the effects that wait for it inside the writer. A row,
 * a branch or a case drawn there must belong to its list, show or switch,
 * whoever wrote: an effect, a root, a batch, another row's factory.
 *
 * One table of helpers runs against one table of writers, so a new helper or a
 * new way to write joins both.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  batch, createEffect, createKeyedRows, createList, createRoot, createShow, createSignal, createSwitch,
  Fragment, h, mount, onCleanup, onError, runWithOwner, untrack,
} from '../index';
import type { Owner } from '../index';
import { prepareAdoption } from '../dom/adoption';
import { closeBatchWithoutRoot, openBatch } from '../reactive/batch';

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0).reverse()) close();
  document.body.innerHTML = '';
});

/** Collects what is reported, and keeps the console quiet, until the test ends. */
const reports = () => {
  const errors: string[] = [];
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  open.push(onError(error => { errors.push(String((error as Error).message)); }), () => quiet.mockRestore());
  return errors;
};

const texts = (selector = 'p') => Array.from(document.querySelectorAll(selector), node => node.textContent);

/** What is on the page: drawn by `draw`, and changed by `show(n)` through a signal the helper reads. */
interface Subject {
  /** Draws the helper. Each row or branch reads `tag`, counts its runs and says when it is cleaned up. */
  draw(tag: () => string, log: string[]): Node;
  /** Writes the helper's source: step 0 is the start, each later step adds or swaps what is shown. */
  show(step: number): void;
  /** The texts that step `step` shows, in order, for a given tag. */
  want(step: number, tag: string): string[];
}

const part = (name: string, tag: () => string, log: string[]) => {
  createEffect(() => { tag(); log.push('run ' + name); onCleanup(() => log.push('clean ' + name)); });
  return h('p', null, () => `${name}:${tag()}`);
};

const SUBJECTS: Record<string, () => Subject> = {
  'createList over an array': () => {
    const [rows, setRows] = createSignal(['a']);
    return {
      draw: (tag, log) => createList(rows, key => key, key => part(key, tag, log)),
      show: step => setRows(['a', 'b', 'c', 'd'].slice(0, step + 1)),
      want: (step, tag) => ['a', 'b', 'c', 'd'].slice(0, step + 1).map(key => `${key}:${tag}`),
    };
  },
  'createList over an array, rows rendered again when the item changes': () => {
    const [rows, setRows] = createSignal([{ id: 'a' }]);
    return {
      draw: (tag, log) => createList(rows, row => row.id, row => part(row.id, tag, log), { updateOnItemChange: 'rerender' }),
      // Every row is a new object each time: each kept key is drawn again by the writer.
      show: step => setRows(['a', 'b', 'c', 'd'].slice(0, step + 1).map(id => ({ id }))),
      want: (step, tag) => ['a', 'b', 'c', 'd'].slice(0, step + 1).map(key => `${key}:${tag}`),
    };
  },
  'createList over createKeyedRows': () => {
    const rows = createKeyedRows<{ id: string }>([{ id: 'a' }], row => row.id);
    return {
      draw: (tag, log) => createList(rows, get => part(get().id, tag, log)),
      show: step => rows.replace(['a', 'b', 'c', 'd'].slice(0, step + 1).map(id => ({ id }))),
      want: (step, tag) => ['a', 'b', 'c', 'd'].slice(0, step + 1).map(key => `${key}:${tag}`),
    };
  },
  'createShow': () => {
    const [on, setOn] = createSignal(0);
    return {
      // An even step shows the else branch and an odd one the then branch, so each step draws a new branch.
      draw: (tag, log) => createShow(() => on() % 2 === 1, () => part('then', tag, log), () => part('else', tag, log)),
      show: step => setOn(step),
      want: (step, tag) => [`${step % 2 === 1 ? 'then' : 'else'}:${tag}`],
    };
  },
  'createSwitch': () => {
    const [view, setView] = createSignal('v0');
    return {
      draw: (tag, log) => createSwitch(view, ['v0', 'v1', 'v2', 'v3'].map(match => ({ match, render: () => part(match, tag, log) }))),
      show: step => setView('v' + step),
      want: (step, tag) => [`v${step}:${tag}`],
    };
  },
};

/** Who writes. `write` runs the write; `again` makes the writer run once more, or ends it. */
interface Writer { write(run: () => void): void; again(): void }

const inEffect = (wrap: (run: () => void) => void): Writer => {
  const [turn, setTurn] = createSignal(0);
  let job = () => {};
  open.push(createRoot(dispose => { createEffect(() => { turn(); wrap(job); }); return dispose; }));
  return { write(run) { job = run; setTurn(n => n + 1); job = () => {}; }, again() { setTurn(n => n + 1); } };
};

const WRITERS: Record<string, () => Writer> = {
  'an effect that runs again': () => inEffect(run => run()),
  'an effect that writes in a batch': () => inEffect(run => batch(run)),
  'an effect that writes in a batch inside a batch': () => inEffect(run => batch(() => batch(run))),
  'an effect that writes in untrack': () => inEffect(run => untrack(run)),
  'an effect that is disposed': () => {
    let stop = () => {};
    return {
      write(run) { stop = createRoot(dispose => { createEffect(() => { run(); }); return dispose; }); },
      again() { stop(); },
    };
  },
  'a root that is disposed': () => {
    let stop = () => {};
    return { write(run) { stop = createRoot(dispose => { run(); return dispose; }); }, again() { stop(); } };
  },
  'a root that is disposed, writing in a batch': () => {
    let stop = () => {};
    return { write(run) { stop = createRoot(dispose => { batch(run); return dispose; }); }, again() { stop(); } };
  },
  'an owner given by runWithOwner that is disposed': () => {
    let stop = () => {};
    return {
      write(run) { stop = createRoot(dispose => { const owner = { disposers: [] as (() => void)[] }; runWithOwner(owner, run); return () => { for (const d of owner.disposers) d(); dispose(); }; }); },
      again() { stop(); },
    };
  },
  // The writer never names the helper: it writes another signal while the helper's own write waits in a batch.
  'an unrelated effect whose write runs the waiting effects': () => {
    const [turn, setTurn] = createSignal(0);
    const [, setOther] = createSignal(0);
    open.push(createRoot(dispose => { createEffect(() => { setOther(turn() + 1); batch(() => {}); }); return dispose; }));
    return { write(run) { batch(() => { setTurn(n => n + 1); run(); }); }, again() { setTurn(n => n + 1); } };
  },
  'the factory of a row of another list': () => {
    const [outer, setOuter] = createSignal<number[]>([]);
    let job = () => {};
    const host = document.createElement('div');
    open.push(mount(() => h('div', null, createList(outer, n => n, () => { job(); return h('span', null); })), host));
    return { write(run) { job = run; setOuter(rows => [...rows, rows.length]); job = () => {}; }, again() { setOuter([]); } };
  },
};

describe.each(Object.keys(SUBJECTS))('%s', subjectName => {
  describe.each(Object.keys(WRITERS))('written by %s', writerName => {
    const setup = () => {
      document.body.innerHTML = '<div id="app"></div>';
      const subject = SUBJECTS[subjectName]!();
      const [tag, setTag] = createSignal('t0');
      const log: string[] = [];
      const unmount = mount(() => h('div', null, subject.draw(tag, log)), '#app');
      open.push(unmount);
      return { subject, setTag, log, unmount, writer: WRITERS[writerName]!() };
    };

    it('what the write draws goes on updating after the writer ran again or ended, step after step', () => {
      const { subject, setTag, writer } = setup();
      expect(texts()).toEqual(subject.want(0, 't0'));
      for (const step of [1, 2, 3]) {
        writer.write(() => subject.show(step));
        expect(texts()).toEqual(subject.want(step, `t${step - 1}`));
        writer.again();
        setTag(`t${step}`);
        expect(texts()).toEqual(subject.want(step, `t${step}`));
      }
    });

    it('its effects are not cleaned up by the writer, and are by the unmount, once each', () => {
      const { subject, log, writer, unmount } = setup();
      writer.write(() => subject.show(1));
      const alive = subject.want(1, '').map(text => text.slice(0, -1));
      log.length = 0;
      writer.again();
      // The writer is over. What it drew is still on the page, so nothing of it was cleaned up.
      expect(log.filter(line => alive.some(name => line === 'clean ' + name))).toEqual([]);
      expect(texts()).toEqual(subject.want(1, 't0'));
      log.length = 0;
      unmount();
      // A switch keeps the cases it has shown, so it cleans up v0 too.
      const owned = subjectName === 'createSwitch' ? ['v0', 'v1'] : alive;
      expect(log.filter(line => line.startsWith('clean ')).sort()).toEqual(owned.map(name => 'clean ' + name).sort());
      expect(texts()).toEqual([]);
    });
  });
});

describe('FORMA-336: the cases of the ticket', () => {
  it('createList: a row added by an effect that writes the list keeps its binding after that effect re-runs', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [rows, setRows] = createSignal<string[]>(['a']);
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('ul', null, createList(rows, r => r, r => h('li', null, () => `${r}:${tag()}`))), '#app'));
    const [source, setSource] = createSignal(1);
    open.push(createRoot(dispose => {
      createEffect(() => { setRows(source() === 1 ? ['a'] : ['a', 'b']); });
      return dispose;
    }));
    setSource(2);
    expect(texts('li')).toEqual(['a:0', 'b:0']);
    for (const next of ['1', '2', '3']) {
      setSource(n => n + 1);
      setTag(next);
      expect(texts('li')).toEqual([`a:${next}`, `b:${next}`]);
    }
  });

  it('createList: disposing an unrelated root that wrote the list must not kill the new row', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [rows, setRows] = createSignal<string[]>(['a']);
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('ul', null, createList(rows, r => r, r => h('li', null, () => `${r}:${tag()}`))), '#app'));
    createRoot(dispose => { setRows(['a', 'b']); return dispose; })();
    for (const next of ['1', '2', '3']) {
      setTag(next);
      expect(texts('li')).toEqual([`a:${next}`, `b:${next}`]);
    }
  });

  it('createShow: a branch shown by an effect keeps its binding after that effect re-runs', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [on, setOn] = createSignal(false);
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('div', null, createShow(on, () => h('p', null, () => `shown:${tag()}`), () => h('p', null, () => `hidden:${tag()}`))), '#app'));
    const [source, setSource] = createSignal(0);
    open.push(createRoot(dispose => { createEffect(() => { setOn(source() > 0); }); return dispose; }));
    expect(texts()).toEqual(['hidden:0']);
    setSource(1);
    expect(texts()).toEqual(['shown:0']);
    for (const next of ['1', '2', '3']) {
      setSource(n => n + 1);
      setTag(next);
      expect(texts()).toEqual([`shown:${next}`]);
    }
  });

  it('createSwitch: a cached case first rendered by an effect stays reactive after that effect re-runs', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [view, setView] = createSignal('home');
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('div', null, createSwitch(view, [
      { match: 'home', render: () => h('p', null, () => `home:${tag()}`) },
      { match: 'settings', render: () => h('p', null, () => `settings:${tag()}`) },
    ])), '#app'));
    const [route, setRoute] = createSignal('/');
    open.push(createRoot(dispose => {
      createEffect(() => { setView(route().startsWith('/settings') ? 'settings' : 'home'); });
      return dispose;
    }));
    setRoute('/settings');
    expect(texts()).toEqual(['settings:0']);
    for (const next of ['1', '2', '3']) {
      setRoute(`/settings?tab=${next}`);
      setTag(next);
      expect(texts()).toEqual([`settings:${next}`]);
    }
    // The cached home case was drawn by mount and is still alive behind it.
    setRoute('/');
    expect(texts()).toEqual(['home:3']);
  });

  it('control: the same write made with no owner keeps the row alive', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [rows, setRows] = createSignal<string[]>(['a']);
    const [tag, setTag] = createSignal('0');
    open.push(mount(() => h('ul', null, createList(rows, r => r, r => h('li', null, () => `${r}:${tag()}`))), '#app'));
    const [source, setSource] = createSignal(1);
    open.push(createRoot(dispose => {
      createEffect(() => { const n = source(); runWithOwner(null, () => setRows(n === 1 ? ['a'] : ['a', 'b'])); });
      return dispose;
    }));
    setSource(2); setSource(3); setTag('1');
    expect(texts('li')).toEqual(['a:1', 'b:1']);
  });

  it("disposing the list's own owner still disposes the rows a writer drew, and the writer's end does not", () => {
    const [rows, setRows] = createSignal<string[]>(['a']);
    const [tag, setTag] = createSignal('0');
    const log: string[] = [];
    const host = document.createElement('div');
    const owner = createRoot(dispose => {
      host.append(createList(rows, r => r, r => {
        createEffect(() => { log.push(`run ${r}:${tag()}`); onCleanup(() => log.push(`clean ${r}`)); });
        return h('li', null, () => `${r}:${tag()}`);
      }));
      return dispose;
    });
    const writer = createRoot(dispose => { createEffect(() => { setRows(['a', 'b', 'c']); }); return dispose; });
    expect(host.textContent).toBe('a:0b:0c:0');
    log.length = 0;
    writer();
    expect(log).toEqual([]);
    setTag('1');
    expect(host.textContent).toBe('a:1b:1c:1');
    expect(log.filter(line => line.startsWith('run')).sort()).toEqual(['run a:1', 'run b:1', 'run c:1']);
    log.length = 0;
    owner();
    expect(log.sort()).toEqual(['clean a', 'clean b', 'clean c']);
    log.length = 0;
    // Nothing of the list listens any more: neither the rows nor the list itself.
    setTag('2'); setRows(['a', 'b', 'c', 'd']);
    expect(log).toEqual([]);
    expect(host.textContent).toBe('a:1b:1c:1');
  });

  it('a row that leaves is cleaned up once, whoever drew it and whoever removes it', () => {
    const [rows, setRows] = createSignal<string[]>([]);
    const log: string[] = [];
    const host = document.createElement('div');
    open.push(mount(() => h('ul', null, createList(rows, r => r, r => {
      createEffect(() => { onCleanup(() => log.push(`clean ${r}`)); });
      return h('li', null, r);
    })), host));
    const writer = createRoot(dispose => { createEffect(() => { setRows(['a', 'b']); }); return dispose; });
    setRows(['b']);
    expect(log).toEqual(['clean a']);
    writer();
    expect(log).toEqual(['clean a']);
    setRows([]);
    expect(log).toEqual(['clean a', 'clean b']);
    expect(host.querySelectorAll('li')).toHaveLength(0);
  });
});

describe('FORMA-659: an effect made before a createShow, writing in a batch', () => {
  // The cause is the one of FORMA-336. `batch()` always ends by running the
  // effects that wait, also when nothing was written in it. Inside an effect
  // that ran first, this draws the branch of the createShow in that effect's
  // run. The branch then belonged to the effect and died on its next run.
  type Runs = { id: number }[] | null;
  function page(writer: (runs: () => Runs, rows: ReturnType<typeof createKeyedRows<{ id: number }>>, setPlain: (n: number) => void) => void, order: 'before' | 'after') {
    document.body.innerHTML = '<div id="app"></div>';
    const [runs, setRuns] = createSignal<Runs>(null);
    const [plain, setPlain] = createSignal(0);
    const rows = createKeyedRows<{ id: number }>([], run => run.id);
    const effect = () => open.push(createRoot(dispose => { createEffect(() => writer(runs, rows, setPlain)); return dispose; }));
    if (order === 'before') effect();
    open.push(mount(() => h('div', null,
      h('b', null, () => String(runs()?.length ?? 'none')),
      createShow(() => runs() !== null, () => h('i', null, () => String(runs()?.length)), () => h('i', null, 'loading')),
      h('u', null, () => String(plain())),
      h('ol', null, createList(rows, get => h('li', null, () => String(get().id)))),
    ), '#app'));
    if (order === 'after') effect();
    const seen: string[] = [];
    const read = () => seen.push(`${texts('b')}/${texts('i')}`);
    read();
    for (const count of [0, 1, 2, 3]) { setRuns(Array.from({ length: count }, (_, id) => ({ id }))); read(); }
    return { seen, rows: () => texts('li'), plain: () => texts('u') };
  }
  const FOLLOWS = ['none/loading', '0/0', '1/1', '2/2', '3/3'];

  it('rows.replace() in the effect: the text inside the createShow follows the signal', () => {
    const t = page((runs, rows) => rows.replace(runs() ?? []), 'before');
    expect(t.seen).toEqual(FOLLOWS);
    expect(t.rows()).toEqual(['0', '1', '2']);
  });
  it('batch(() => setPlain(n)) in the effect, with no keyed rows', () => {
    const t = page((runs, _rows, setPlain) => { const n = runs()?.length ?? 0; batch(() => setPlain(n)); }, 'before');
    expect(t.seen).toEqual(FOLLOWS);
    expect(t.plain()).toEqual(['3']);
  });
  it('a batch in which nothing is written', () => {
    const t = page(runs => { runs(); batch(() => {}); }, 'before');
    expect(t.seen).toEqual(FOLLOWS);
  });
  it('rows.replace() in untrack', () => {
    const t = page((runs, rows) => { const next = runs() ?? []; untrack(() => rows.replace(next)); }, 'before');
    expect(t.seen).toEqual(FOLLOWS);
    expect(t.rows()).toEqual(['0', '1', '2']);
  });
  it('a plain setter whose value changes, which runs the waiting effects as a batch does', () => {
    const t = page((runs, _rows, setPlain) => { setPlain((runs()?.length ?? -1) + 1); }, 'before');
    expect(t.seen).toEqual(FOLLOWS);
    expect(t.plain()).toEqual(['4']);
  });
  it('control: a plain setter whose value does not change at the first write', () => {
    const t = page((runs, _rows, setPlain) => { setPlain(runs()?.length ?? 0); }, 'before');
    expect(t.seen).toEqual(FOLLOWS);
  });
  it('control: the same effect made after the page', () => {
    const t = page((runs, rows) => rows.replace(runs() ?? []), 'after');
    expect(t.seen).toEqual(FOLLOWS);
    expect(t.rows()).toEqual(['0', '1', '2']);
  });
  it('control: replace() called where the data arrives, with no effect', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const [runs, setRuns] = createSignal<Runs>(null);
    const rows = createKeyedRows<{ id: number }>([], run => run.id);
    open.push(mount(() => h('div', null,
      createShow(() => runs() !== null, () => h('i', null, () => String(runs()?.length)), () => h('i', null, 'loading')),
      h('ol', null, createList(rows, get => h('li', null, () => String(get().id)))),
    ), '#app'));
    const seen = [texts('i').join()];
    for (const count of [0, 1, 2, 3]) {
      const next = Array.from({ length: count }, (_, id) => ({ id }));
      setRuns(next); rows.replace(next);
      seen.push(texts('i').join());
    }
    expect(seen).toEqual(['loading', '0', '1', '2', '3']);
    expect(texts('li')).toEqual(['0', '1', '2']);
  });
});

describe('a helper that is drawing when the write comes', () => {
  // A write runs the effects that wait inside the writer. A list writes the
  // index of each row it moves, so other effects run while it draws, and one of
  // them may write what the list, or a show or a switch around it, is reading.
  // The engine does not run a reader again for a write that comes while it runs.
  const part = (name: string, tag: () => string) => h('p', null, () => `${name}:${tag()}`);
  /** Each entry draws a helper on `value`, whose factory runs `during` while it draws. */
  const HELPERS: Record<string, (value: () => number, during: () => void, tag: () => string) => Node> = {
    createShow: (value, during, tag) => createShow(() => value() > 0,
      () => { during(); return part('on', tag); }, () => part('off', tag)),
    createSwitch: (value, during, tag) => createSwitch(value,
      [1, 2, 3].map(match => ({ match, render: () => { during(); return part(`on${match}`, tag); } })), () => h('p', null, 'off')),
    createList: (value, during, tag) => createList(() => Array.from({ length: value() }, (_, i) => `row${i}`), key => key,
      key => { during(); return part(key, tag); }),
  };
  const shown = (name: string, value: number, tag: string) =>
    name === 'createList' ? Array.from({ length: value }, (_, i) => `row${i}:${tag}`)
      : name === 'createShow' ? [value > 0 ? `on:${tag}` : `off:${tag}`]
        : [value > 0 ? `on${value}:${tag}` : 'off'];

  describe.each(Object.keys(HELPERS))('%s', name => {
    it('a helper that is written to while it draws draws again', () => {
      document.body.innerHTML = '<div id="app"></div>';
      const [value, setValue] = createSignal(0);
      const [tag, setTag] = createSignal('t');
      let during = () => {};
      open.push(mount(() => h('div', null, HELPERS[name]!(value, () => during(), tag)), '#app'));
      expect(texts()).toEqual(shown(name, 0, 't'));
      // The factory itself takes back what it is drawing: the page shows what the value is.
      during = () => { setValue(0); };
      setValue(1);
      expect(value()).toBe(0);
      expect(texts()).toEqual(shown(name, 0, 't'));
      // An effect that waits takes it back, in the flush that the factory's batch runs.
      during = () => { batch(() => {}); };
      const [source, setSource] = createSignal(0);
      open.push(createRoot(dispose => { createEffect(() => { if (source() === 1) setValue(0); }); return dispose; }));
      batch(() => { setValue(3); setSource(1); });
      expect(value()).toBe(0);
      expect(texts()).toEqual(shown(name, 0, 't'));
      during = () => {};
      // And the helper is alive after it, step after step.
      for (const [next, word] of [[1, 'u'], [2, 'v'], [0, 'w'], [3, 'x']] as const) {
        setValue(next); setTag(word);
        expect(texts()).toEqual(shown(name, next, word));
      }
    });

    it('a helper whose owner is disposed while it draws leaves nothing alive', () => {
      const [value, setValue] = createSignal(0);
      const [tag, setTag] = createSignal('t');
      const log: string[] = [];
      const host = document.createElement('div');
      let during = () => {};
      const dispose = createRoot(stop => {
        host.append(HELPERS[name]!(value, () => {
          createEffect(() => { log.push('run ' + tag()); onCleanup(() => log.push('clean')); });
          during();
        }, tag));
        return stop;
      });
      during = dispose;
      setValue(2);
      // Each factory that ran was cleaned up, and nothing of the helper listens any more.
      const runs = log.filter(line => line.startsWith('run')).length;
      expect(runs).toBeGreaterThan(0);
      expect(log.filter(line => line === 'clean')).toHaveLength(runs);
      log.length = 0;
      setTag('u'); setValue(3); setValue(0);
      expect(log).toEqual([]);
    });
  });

  it.each(Object.keys(HELPERS))('%s in a row, which ends its own page in its first draw, leaves nothing alive', name => {
    // The row is drawn in untrack, so nothing but the helper itself can stop its effect.
    const [value, setValue] = createSignal(2);
    const [tag, setTag] = createSignal('t');
    const [rows, setRows] = createSignal<string[]>([]);
    const log: string[] = [];
    const host = document.createElement('div');
    const unmount = mount(() => h('div', null, createList(rows, key => key, () => h('section', null, HELPERS[name]!(value, () => {
      createEffect(() => { log.push('run ' + tag()); onCleanup(() => log.push('clean')); });
      unmount();
    }, () => { log.push('read'); return tag(); })))), host);
    setRows(['a']);
    const runs = log.filter(line => line.startsWith('run')).length;
    expect(runs).toBeGreaterThan(0);
    expect(log.filter(line => line === 'clean')).toHaveLength(runs);
    expect(host.textContent).toBe('');
    log.length = 0;
    setTag('u'); setValue(3); setValue(0); setValue(1);
    expect(log).toEqual([]);
  });

  it.each(Object.keys(HELPERS))('%s under an owner that ends in its first draw stops listening', name => {
    // A plain owner runs its disposers once. What registers after that is never called,
    // so the helper has to stop its own effect.
    const [value, setValue] = createSignal(2);
    const [tag, setTag] = createSignal('t');
    const owner: Owner = { disposers: [] };
    const log: string[] = [];
    const host = document.createElement('div');
    runWithOwner(owner, () => untrack(() => {
      host.append(HELPERS[name]!(() => { log.push('value'); return value(); }, () => {
        createEffect(() => { log.push('run ' + tag()); onCleanup(() => log.push('clean')); });
        for (const dispose of owner.disposers.splice(0)) dispose();
      }, tag));
    }));
    const runs = log.filter(line => line.startsWith('run')).length;
    expect(runs).toBeGreaterThan(0);
    expect(log.filter(line => line === 'clean')).toHaveLength(runs);
    log.length = 0;
    setTag('u'); setValue(3); setValue(0); setValue(1);
    expect(log).toEqual([]);
  });

  /** The same, and two lists that do more to the rows they have: draw them again, or move them. */
  const MORE: typeof HELPERS = {
    ...HELPERS,
    'createList, rows rendered again': (value, during, tag) => createList(() => Array.from({ length: value() }, (_, i) => ({ id: `row${i}` })),
      row => row.id, row => { if (row.id === 'row0') during(); return part(row.id, tag); }, { updateOnItemChange: 'rerender' }),
    'createList, rows moved': (value, during, tag) => createList(() => Array.from({ length: value() }, (_, i) => `row${value() % 2 ? i : value() - 1 - i}`),
      key => key, key => { during(); return part(key, tag); }),
  };
  /** A show draws only when its condition turns. The others keep what they have, and add to it. */
  const before = (name: string) => (name === 'createShow' ? 0 : 1);

  // Each way to draw a page whose markers stand beside its elements, with no element around them:
  // what takes the page away takes the markers of the helper out of the document too.
  const PAGES: Record<string, (page: () => Node, leave: { do: () => void }) => void> = {
    'the branch of a show': (page, leave) => {
      const [route, setRoute] = createSignal('/home');
      leave.do = () => setRoute('/login');
      open.push(mount(() => h('div', null, createShow(() => route() === '/home', page, () => h('p', null, 'login'))), '#app'));
    },
    'the root of mount()': (page, leave) => {
      const unmount = mount(page as () => DocumentFragment, '#app');
      leave.do = () => { unmount(); document.querySelector('#app')!.replaceChildren(h('p', null, 'login')); };
    },
  };
  describe.each(Object.keys(PAGES).flatMap(place => Object.keys(MORE).flatMap(name =>
    [[name, 'alone', place], [name, 'beside a heading', place]])))('%s, %s, in a page that is %s', (name, beside, place) => {
    it('a guard that leaves its own page while it is drawn: nothing of the page stays alive, and nothing is reported', () => {
      document.body.innerHTML = '<div id="app"></div>';
      const errors = reports();
      const [value, setValue] = createSignal(before(name));
      const [tag, setTag] = createSignal('t');
      let isIn = true;
      const log: string[] = [], leave = { do: () => {} };
      const helper = () => MORE[name]!(value, () => {
        createEffect(() => { log.push('run ' + tag()); onCleanup(() => log.push('clean')); });
        if (!isIn) leave.do();
      }, tag);
      PAGES[place]!(beside === 'alone' ? helper : () => h(Fragment, null, h('h1', null, 'home'), helper()), leave);
      isIn = false;
      setValue(2);
      expect(document.querySelector('#app')!.textContent).toBe('login');
      expect(errors).toEqual([]);
      const runs = log.filter(line => line.startsWith('run')).length;
      expect(runs).toBeGreaterThan(0);
      expect(log.filter(line => line === 'clean')).toHaveLength(runs);
      log.length = 0;
      setTag('u'); setValue(3); setValue(0);
      expect(log).toEqual([]);
      expect(errors).toEqual([]);
    });
  });

  describe.each(Object.entries(MORE))('%s', (name, helper) => it('a helper in a case that is put away while it draws is whole when the case comes back', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const errors = reports();
    const [view, setView] = createSignal('a');
    const [value, setValue] = createSignal(1);
    const [tag, setTag] = createSignal('t');
    let during = () => {};
    const app = document.querySelector('#app')!;
    open.push(mount(() => h('div', null, createSwitch(view, [
      { match: 'a', render: () => h(Fragment, null, h('b', null, 'A'), helper(value, () => during(), tag), h('b', null, 'Z')) },
      { match: 'b', render: () => h('i', null, 'B') },
    ])), '#app'));
    for (const next of [2, 3]) {
      if (name === 'createShow') setValue(0);
      during = () => setView('b');
      setValue(next);
      expect(app.textContent).toBe('B');
      during = () => {};
      setView('a');
      const host = document.createElement('div');
      const close = mount(() => h('div', null, helper(value, () => {}, tag)), host);
      expect(app.textContent).toBe(`A${host.textContent}Z`);
      close();
    }
    // What was drawn while it was away is alive.
    expect(app.textContent).toContain(':t');
    setTag('u');
    expect(app.textContent).toContain(':u');
    expect(app.textContent).not.toContain(':t');
    expect(errors).toEqual([]);
  }));

  it('a cleanup that takes its own show off the page while the show changes branches reports nothing', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const errors = reports();
    const [view, setView] = createSignal('a');
    const [on, setOn] = createSignal(true);
    open.push(mount(() => h('div', null, createSwitch(view, [
      { match: 'a', render: () => h(Fragment, null, h('b', null, 'A'), createShow(on,
        () => { createEffect(() => { onCleanup(() => setView('b')); }); return h('p', null, 'on'); }, () => h('p', null, 'off'))) },
      { match: 'b', render: () => h('i', null, 'B') },
    ])), '#app'));
    setOn(false);
    const app = document.querySelector('#app')!;
    expect(app.textContent).toBe('B');
    setView('a');
    expect(app.textContent).toBe('Aoff');
    expect(errors).toEqual([]);
  });

  it('what a redraw made before it threw is swept, when its owner ended while it drew', () => {
    const errors = reports();
    const [rows, setRows] = createSignal<string[]>([]);
    const [tag, setTag] = createSignal('t');
    const log: string[] = [];
    const host = document.createElement('div');
    const unmount = mount(() => h('div', null, createList(rows, key => key, key => {
      if (key === 'c') throw new Error('row c');
      createEffect(() => { log.push(`run ${key}:${tag()}`); onCleanup(() => log.push(`clean ${key}`)); });
      if (key === 'a') unmount();
      return h('p', null, key);
    })), host);
    setRows(['a', 'b', 'c']);
    expect(errors).toEqual(['row c']);
    expect(log.filter(line => line.startsWith('run'))).toEqual(['run a:t', 'run b:t']);
    expect(log.filter(line => line.startsWith('clean')).sort()).toEqual(['clean a', 'clean b']);
    log.length = 0;
    setTag('u'); setRows(['d']);
    expect(log).toEqual([]);
  });

  it('a helper in an adopted effect that never comes to rest stops after 100 draws too', () => {
    const errors = reports();
    const page = document.implementation.createHTMLDocument();
    page.body.innerHTML = '<div></div>';
    const out = page.createElement('div');
    const [on, setOn] = createSignal(false);
    let restless = false, draws = 0;
    const plan = prepareAdoption(page.body.firstElementChild!, () => {
      // Inside the effect, which runs when the page is taken over: what is made there is real and not a description.
      createEffect(() => untrack(() => {
        out.append(createShow(on,
          () => { draws++; if (restless) setOn(false); return h('p', null, 'on'); },
          () => { draws++; if (restless) setOn(true); return h('p', null, 'off'); }));
      }));
      return h('div', null);
    });
    plan.commit();
    open.push(() => plan.dispose());
    expect([draws, out.textContent]).toEqual([1, 'off']);
    restless = true;
    setOn(true);
    expect(errors).toEqual(['createEffect exceeded 100 self-triggered re-runs (cycle?)']);
    expect(draws).toBe(101);
    restless = false;
    for (const next of [!on(), on(), !on()]) {
      setOn(next);
      expect(out.textContent).toBe(next ? 'on' : 'off');
    }
    expect(errors).toHaveLength(1);
  });

  it('a helper that never comes to rest stops after 100 draws and reports it', () => {
    const errors = reports();
    const host = document.createElement('div');
    // Each branch of the show asks for the other one.
    const [on, setOn] = createSignal(false);
    let restless = false, draws = 0;
    open.push(mount(() => h('div', null, createShow(on,
      () => { draws++; if (restless) setOn(false); return h('p', null, 'on'); },
      () => { draws++; if (restless) setOn(true); return h('p', null, 'off'); })), host));
    expect([draws, host.textContent]).toEqual([1, 'off']);
    restless = true;
    setOn(true);
    expect(errors).toEqual(['createEffect exceeded 100 self-triggered re-runs (cycle?)']);
    expect(draws).toBe(101);
    expect(host.querySelectorAll('p')).toHaveLength(1);
    // It is still a show: once its branches leave the signal alone, it follows it.
    restless = false;
    for (const next of [!on(), on(), !on()]) {
      setOn(next);
      expect(host.textContent).toBe(next ? 'on' : 'off');
    }
    expect(errors).toHaveLength(1);
  });

  it('rows that a throwing first draw leaves are disposed with the owner', () => {
    const [tag, setTag] = createSignal('t');
    const log: string[] = [];
    const host = document.createElement('div');
    let dispose = () => {};
    expect(() => createRoot(stop => {
      dispose = stop;
      host.append(createList(() => ['a', 'b', 'c'], key => key, key => {
        if (key === 'c') throw new Error('row c');
        createEffect(() => { log.push(`run ${key}:${tag()}`); onCleanup(() => log.push(`clean ${key}`)); });
        return h('li', null, key);
      }));
    })).toThrow('row c');
    // A root whose setup throws is disposed at once, and the rows it had drawn with it.
    expect(log.slice(0, 2)).toEqual(['run a:t', 'run b:t']);
    expect(log.slice(2).sort()).toEqual(['clean a', 'clean b']);
    dispose();
    expect(log).toHaveLength(4);
    log.length = 0;
    setTag('u');
    expect(log).toEqual([]);
  });
});

describe('a reader that is written to while it runs, turn after turn', () => {
  // The second write is the one that was lost: reading the signal back marks
  // the running reader in a way that hid every later write from it.
  it.each([false, true])('createEffect: a reader that writes what it reads and reads it back runs until it rests (reads back: %s)', readsBack => {
    const [value, setValue] = createSignal(0);
    const seen: number[] = [];
    open.push(createRoot(dispose => {
      createEffect(() => {
        const now = value();
        seen.push(now);
        if (now < 5) { setValue(now + 1); if (readsBack) value(); }
      });
      return dispose;
    }));
    expect(value()).toBe(5);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
    // And it still follows a write from outside.
    setValue(2);
    expect(value()).toBe(5);
    expect(seen.slice(6)).toEqual([2, 3, 4, 5]);
  });

  it.each([false, true])('createShow: branches that write the condition and read it back are drawn until the signal rests (read back: %s)', readsBack => {
    const [value, setValue] = createSignal(1);
    const draws: string[] = [];
    const branch = (name: string) => () => {
      draws.push(name);
      if (value() < 6) { setValue(value() + 1); if (readsBack) value(); }
      return h('p', null, name);
    };
    const host = document.createElement('div');
    open.push(mount(() => h('div', null, createShow(() => value() % 2 === 0, branch('even'), branch('odd'))), host));
    expect(value()).toBe(6);
    expect(draws).toEqual(['odd', 'even', 'odd', 'even', 'odd', 'even']);
    expect(host.textContent).toBe('even');
    setValue(3);
    expect(value()).toBe(6);
    expect(host.textContent).toBe('even');
  });
});

describe('a batch that adoption holds and closes with no owner', () => {
  it('a batch closed with no owner hands nothing of what a function child builds to the root that closed it', () => {
    // A list row is the list's in any case. What a function child builds on a
    // later run registers with the current owner (FORMA-558), so this boundary
    // still decides whose it is.
    document.body.innerHTML = '<div id="app"></div>';
    const [on, setOn] = createSignal(false);
    const [tag, setTag] = createSignal('t');
    open.push(mount(() => h('div', null, () => (on() ? h('p', null, () => `on:${tag()}`) : null)), '#app'));
    const closer = createRoot(dispose => {
      openBatch();
      setOn(true);
      closeBatchWithoutRoot();
      return dispose;
    });
    expect(texts()).toEqual(['on:t']);
    closer();
    for (const next of ['u', 'v', 'w']) {
      setTag(next);
      expect(texts()).toEqual([`on:${next}`]);
    }
  });
});

describe('a show or a switch made under no owner', () => {
  it.each(['__showDispose', '__switchDispose'])('ends with its %s handle: the branch is cleaned up and nothing draws again', handle => {
    const [value, setValue] = createSignal(1);
    const log: string[] = [];
    const branch = (name: string) => () => {
      log.push('draw ' + name);
      createEffect(() => { onCleanup(() => log.push('clean ' + name)); });
      return h('p', null, name);
    };
    const host = document.createElement('div');
    const fragment = handle === '__showDispose'
      ? createShow(() => value() % 2 === 1, branch('odd'), branch('even'))
      : createSwitch(() => value() % 2, [{ match: 1, render: branch('odd') }, { match: 0, render: branch('even') }]);
    const dispose = (fragment as unknown as Record<string, () => void>)[handle]!;
    host.append(fragment);
    setValue(2);
    expect(host.textContent).toBe('even');
    log.length = 0;
    dispose();
    // A switch keeps the cases it has shown, so it cleans up both.
    expect(log.sort()).toEqual(handle === '__showDispose' ? ['clean even'] : ['clean even', 'clean odd']);
    log.length = 0;
    for (const next of [3, 4, 5]) setValue(next);
    expect(log).toEqual([]);
    expect(host.textContent).toBe('even');
  });
});

describe('what a list has drawn does not stay with the owner', () => {
  it('the owner keeps no more disposers, however many rows came and went', () => {
    const [rows, setRows] = createSignal(['r0', 'r1']);
    const [tag, setTag] = createSignal('t');
    const owner: Owner = { disposers: [] };
    const host = document.createElement('div');
    runWithOwner(owner, () => { host.append(createList(rows, key => key, key => h('p', null, () => `${key}:${tag()}`))); });
    const before = owner.disposers.length;
    for (let turn = 1; turn <= 50; turn++) {
      const next = [`r${turn * 2}`, `r${turn * 2 + 1}`];
      // Half of the writes are made under the owner itself.
      if (turn % 2) setRows(next); else runWithOwner(owner, () => setRows(next));
    }
    expect(owner.disposers).toHaveLength(before);
    setTag('u');
    expect(host.textContent).toBe('r100:ur101:u');
    // And the owner still disposes the rows that are there.
    for (const dispose of owner.disposers) dispose();
    setTag('v'); setRows(['x']);
    expect(host.textContent).toBe('r100:ur101:u');
  });
});
