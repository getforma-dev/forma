import { describe, expect, it } from 'vitest';
import { A2uiError, DataModel, formatPointer, parsePointer, resolvePath, type Json, type ReportCode } from '../../src/engine.js';

/** The code of what `run` throws. */
function codeOf(run: () => unknown): ReportCode | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof A2uiError) return error.code;
    throw error;
  }
  return undefined;
}

describe('pointers', () => {
  it('drops empty segments and decodes ~1 before ~0', () => {
    expect(['', '/', '/a/b', '//a///b//', '/a~1b/c~0d/e~01f'].map(parsePointer)).toEqual([[], [], ['a', 'b'], ['a', 'b'], ['a/b', 'c~d', 'e~1f']]);
    expect([[], ['a', 'b'], ['a/b', 'c~d']].map(formatPointer)).toEqual(['/', '/a/b', '/a~1b/c~0d']);
    expect(parsePointer(formatPointer(['a/b', 'c~d', '~1']))).toEqual(['a/b', 'c~d', '~1']);
    expect(['/a~2b', '/a~'].map(path => codeOf(() => parsePointer(path)))).toEqual(['DATA_ERROR', 'DATA_ERROR']);
  });

  it('continues the scope with a relative path', () => {
    expect([['name', '/rows/2'], ['/top', '/rows/2'], ['', '/rows/2'], ['.', '/rows/2/'], ['', '/']].map(([path, scope]) => resolvePath(path!, scope!)))
      .toEqual(['/rows/2/name', '/top', '/rows/2', '/rows/2', '/']);
  });
});

describe('the data model', () => {
  it('keeps its own copy of what it is given', () => {
    const initial = { nested: { k: 1 } };
    const written = { k: 1 };
    const model = new DataModel(initial);
    model.set('/written', written);
    initial.nested.k = written.k = 2;
    expect(model.get('/')).toEqual({ nested: { k: 1 }, written: { k: 1 } });
  });

  it('has another version after each write that changed something, and the same after one that did not', () => {
    const model = new DataModel({ list: [{ a: 1 }] });
    const seen = [model.version];
    // In place: the list is the same object, and only the version tells that its text is another one now.
    const list = model.get('/list');
    for (const [path, value] of [['/list/0/a', 2], ['/list/0/a', 2], ['/list/0/b', null], ['/list/0/a', null], ['/gone', undefined], ['/', { list: [] }]] as const) {
      model.set(path, value);
      seen.push(model.version);
    }
    expect(model.get('/list')).not.toBe(list);
    expect(seen).toEqual([0, 1, 1, 1, 2, 2, 3]);
  });

  it('treats a write of null as a deletion, and one that finds nothing as no write', () => {
    const model = new DataModel({ user: { name: 'Ada', token: 't' }, list: ['a', 'b', 'c'] });
    const told: string[] = [];
    for (const path of ['/', '/user', '/user/token', '/user/name', '/list/1', '/gone']) model.subscribe(path, () => told.push(path));
    model.set('/user/token', null);
    expect(told.splice(0).sort()).toEqual(['/', '/user', '/user/token']);
    model.set('/list/1', null);
    expect(told.splice(0).sort()).toEqual(['/', '/list/1']);
    expect(model.get('/')).toEqual({ user: { name: 'Ada' }, list: ['a', null, 'c'] });

    // Nothing is there, so nothing is made on the way and nobody is told. Nor is a null deleted twice.
    // The standard asks only whether the whole path leads to a value: a list has none under a name, nor a text below itself.
    for (const path of ['/gone/deep/er', '/user/token', '/list/1', '/list/9', '/list/x', '/list/x/y', '/list/01', '/list/-', '/user/name/z']) model.set(path, null);
    expect(told).toEqual([]);
    expect(model.get('/')).toEqual({ user: { name: 'Ada' }, list: ['a', null, 'c'] });
    // A path that may not be written at all is still refused.
    expect(['/list/~2', '/list/__proto__'].map(path => codeOf(() => model.set(path, null)))).toEqual(['DATA_ERROR', 'DATA_ERROR']);
  });

  // The proof's minor: a null at the root cleared more than the data.
  it('resets the data to {} on a null at the root, tells only who loses a value, and keeps every subscription', () => {
    const model = new DataModel({ a: 1, b: { c: 2 } });
    const told: [string, Json | undefined][] = [];
    for (const path of ['/', '/a', '/b/c', '/absent']) model.subscribe(path, value => told.push([path, value]));
    model.set('/', null);
    expect(model.get('/')).toEqual({});
    expect(told.splice(0)).toEqual([['/', {}], ['/a', undefined], ['/b/c', undefined]]);
    model.set('/', null);
    expect(told).toEqual([]);
    expect(model.activeSubscriptions).toBe(4);
    model.set('/b/c', 3);
    expect(told).toEqual([['/', { b: { c: 3 } }], ['/b/c', 3]]);
  });

  it('changes nothing when a write fails', () => {
    const model = new DataModel({ text: 'x', list: [1] });
    const before = structuredClone(model.get('/'));
    let told = 0;
    model.subscribe('/', () => { told += 1; });
    expect(['/fresh/deep/20000', '/text/inside', '/list/01', '/list/name', '/fresh/~2'].map(path => codeOf(() => model.set(path, 1)))).toEqual(Array(5).fill('DATA_ERROR'));
    expect(model.get('/')).toEqual(before);
    expect(told).toBe(0);
  });

  it('leaves the slots it skips empty, and sees a write into one', () => {
    const model = new DataModel();
    model.set('/list/2', 'x');
    expect(model.get('/list')).toHaveLength(3);
    expect(model.get('/list/0')).toBeUndefined();
    const seen: (Json | undefined)[] = [];
    model.subscribe('/list/0', value => seen.push(value));
    model.set('/list', ['first', 'second', 'x']);
    expect(seen).toEqual(['first']);
  });

  it('keeps a subscription apart from others at its path, and releases it once', () => {
    const model = new DataModel({ a: { b: 1 } });
    const seen: string[] = [];
    const [first, second, child] = [['/a', 'first'], ['/a', 'second'], ['/a/b', 'child']].map(([path, name]) => model.subscribe(path!, () => seen.push(name!)));
    expect(model.activeSubscriptions).toBe(3);
    first!.unsubscribe();
    first!.unsubscribe();
    expect(model.activeSubscriptions).toBe(2);
    model.set('/a/b', 2);
    expect(seen.splice(0)).toEqual(['second', 'child']);
    second!.unsubscribe();
    model.set('/a/b', 3);
    expect(seen).toEqual(['child']);
    expect(child!.value).toBe(3);
    child!.unsubscribe();
    expect(model.activeSubscriptions).toBe(0);
  });

  it('keeps nothing of a path that nobody watches any more', () => {
    const model = new DataModel();
    const watched = (): number => (model as unknown as { watches: { children: Map<string, unknown> } }).watches.children.size;
    const held = ['/a/b/c', '/a/b', '/d'].map(path => model.subscribe(path, () => {}));
    expect(watched()).toBe(2);
    held[1]!.unsubscribe();
    expect(watched()).toBe(2);
    held[0]!.unsubscribe();
    expect(watched()).toBe(1);
    held[2]!.unsubscribe();
    expect(watched()).toBe(0);
  });

  it('does not call a subscriber that another one just released', () => {
    const model = new DataModel({ a: 1 });
    const seen: string[] = [];
    model.subscribe('/', () => { seen.push('root'); late.unsubscribe(); });
    const late = model.subscribe('/a', () => seen.push('late'));
    model.set('/a', 2);
    expect(seen).toEqual(['root']);
  });

  it('is over after dispose: nobody is told, nobody can join, and the data can still be read', () => {
    const model = new DataModel({ a: 1 });
    let told = 0;
    const early = model.subscribe('/a', () => { told += 1; });
    model.dispose();
    const late = model.subscribe('/a', () => { told += 1; });
    expect(model.activeSubscriptions).toBe(0);
    model.set('/a', 2);
    expect([told, early.value, late.value]).toEqual([0, 2, 2]);
    early.unsubscribe();
    late.unsubscribe();
    expect(model.activeSubscriptions).toBe(0);
  });

  it('tells nobody else when a subscriber disposes it in the middle of a write', () => {
    for (const path of ['/', '/a']) {
      const model = new DataModel({ a: 1 });
      const seen: string[] = [];
      model.subscribe(path, () => { seen.push('first'); model.dispose(); });
      for (const late of [path, '/a']) model.subscribe(late, () => seen.push('late'));
      model.set('/a', 2);
      expect([seen, model.get('/a')], path).toEqual([['first'], 2]);
    }
  });

  it('lets go of every subscriber on dispose, those of the root too', () => {
    const model = new DataModel({ a: 1 });
    for (const path of ['/', '/a']) model.subscribe(path, () => {});
    model.dispose();
    const { watches } = model as unknown as { watches: { children: Map<string, unknown>; listeners: { size: number } } };
    expect([watches.children.size, watches.listeners.size]).toEqual([0, 0]);
  });

  it('tells every subscriber before it hands on what one of them threw', () => {
    const failures: unknown[] = [];
    const model = new DataModel({ a: 1 }, error => failures.push(error));
    const told: string[] = [];
    model.subscribe('/a', () => { throw 'first'; });
    model.subscribe('/a', () => told.push('second'));
    model.set('/a', 2);
    expect([failures, told, model.get('/a')]).toEqual([['first'], ['second'], 2]);
  });
});
