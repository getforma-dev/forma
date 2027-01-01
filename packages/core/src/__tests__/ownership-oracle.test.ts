/**
 * The ownership oracle (FORMA-336, FORMA-659).
 *
 * It makes programs by chance from a seed and holds each of them to one rule:
 * after every step the page is what a fresh render of the same values gives,
 * everything on the page is alive, everything that left is cleaned up, and once
 * all is disposed nothing runs and no listener answers.
 *
 * A program has signals, computed values, and two pages built of lists (over an
 * array, over an array with rows rendered again, over createKeyedRows), shows
 * and switches, nested in each other. A branch, a case or a whole page may be a
 * fragment, whose lists, shows and switches stand in it beside its elements. Its
 * writers are effects in nested roots,
 * made before or after the pages, and the factories and effects of the rows
 * themselves. They write plainly, in a batch, in a batch inside a batch, in
 * untrack, in a root and under an owner of their own. Roots, owners and pages
 * are disposed in between.
 *
 * Four kinds of program. `all` is the whole of the above. `guard` is the same
 * with many more pages and branches that are fragments, and factories that
 * write while they draw: a guard that leaves its own page. `336` has nothing
 * but plain writes and effects that write what the pages read. `659` has
 * effects whose batches reach nothing on a page: what such an effect draws, it
 * draws only because the end of its batch runs the effects that wait.
 *
 * Run more programs, or one again (the failure names the seed and the kind):
 *   FORMA_ORACLE_PROGRAMS=100000 FORMA_ORACLE_KINDS=all npx vitest run src/__tests__/ownership-oracle.test.ts
 *   FORMA_ORACLE_FROM=4711 FORMA_ORACLE_PROGRAMS=1 FORMA_ORACLE_KINDS=all npx vitest run src/__tests__/ownership-oracle.test.ts
 *
 * What it leaves out, and why:
 * - A switch's fallback, a suspense boundary and an error boundary hold no
 *   reactive content here. They build it with no root of its own (FORMA-337,
 *   FORMA-338).
 * - A function child returns text only. What it builds on a later run has no
 *   owner of its own (FORMA-558).
 * - Whatever writes while a page draws, a factory or the effect of a row, only
 *   ever adds: a number grows, a collection gains a key. Writers outside the
 *   pages and the steps take back. Otherwise one branch can ask for the other
 *   for ever. A helper reports such a program after 100 draws, and a program
 *   that reports anything fails here.
 * - A cleanup writes nothing. One whose write ends its own effect runs more than
 *   once, and one that makes a root while it writes can leave a dead link in the
 *   engine's lists. Both are older than this rule.
 * - Nothing throws, so no flush is cut short by an error.
 * - Every page is drawn here. None is taken over from a server's HTML.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  batch, createComputed, createEffect, createKeyedRows, createList, createRoot, createShow, createSignal,
  createSwitch, Fragment, h, mount, onCleanup, onError, runWithOwner, untrack,
} from '../index';
import type { KeyedRows, Owner } from '../index';

// ---------------------------------------------------------------------------
// Chance
// ---------------------------------------------------------------------------

type Rng = { (): number; int(below: number): number; pick<T>(from: readonly T[]): T; chance(p: number): boolean };
function rng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (() => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.int = below => Math.floor(next() * below);
  next.pick = from => from[next.int(from.length)]!;
  next.chance = p => next() < p;
  return next;
}

// ---------------------------------------------------------------------------
// What a program is made of
// ---------------------------------------------------------------------------

const KEYS = ['a', 'b', 'c', 'd', 'e', 'f'];
interface Item { id: string; v: number }

/** A value to read: a signal, or a computed value over signals and other computed values. */
type Src = { num: number } | { computed: number };
/** Something to write. Numbers are ordered, and an effect writes only numbers after the one it reads: no cycle. */
type Target = { num: number } | { keys: number } | { items: number } | { store: number } | { storeItem: number };
type Mode = 'plain' | 'batch' | 'nested' | 'untrack' | 'empty' | 'root' | 'owner';

type Spec =
  | { kind: 'text'; src: Src }
  | { kind: 'box'; attr?: Src; kids: Spec[] }
  | { kind: 'show'; cond: Src; parity: number; then: Scope; else?: Scope }
  | { kind: 'switch'; value: Src; cases: Scope[]; fallback: boolean }
  | { kind: 'keys'; list: number; row: Scope }
  | { kind: 'items'; list: number; row: Scope }
  | { kind: 'store'; store: number; row: Scope };

/** What a factory draws: one element with an effect of its own, and what is inside. */
interface Scope {
  reads: Src;
  /** The factory writes this while it draws. */
  factoryWrite?: { target: Target; value: number; mode: Mode };
  /** The scope's effect writes this on each run, from the number it reads. */
  effectWrite?: { target: Target; mode: Mode };
  /** The root is a fragment, which holds the element and beside it what is inside. Never for a row. */
  bare: boolean;
  kids: Spec[];
}

interface Instance { element: Element; cached: boolean; runs: number; clickable: boolean }
interface Writer { reads: number; target: Target; mode: Mode; depth: number }

const MODES: Mode[] = ['plain', 'batch', 'nested', 'untrack', 'empty', 'root', 'owner'];

// ---------------------------------------------------------------------------
// One program
// ---------------------------------------------------------------------------

class Program {
  readonly random: Rng;
  readonly trace: string[] = [];
  readonly nums: [() => number, (next: number | ((old: number) => number)) => void][] = [];
  readonly computeds: (() => number)[] = [];
  readonly keys: [() => string[], (next: string[] | ((old: string[]) => string[])) => void][] = [];
  readonly items: [() => Item[], (next: Item[]) => void][] = [];
  readonly stores: KeyedRows<Item>[] = [];
  readonly stored: Item[][] = [];
  readonly orders: string[][] = [];
  readonly instances: Instance[] = [];
  readonly pages: { spec: Scope; host: HTMLElement; close: (() => void) | null }[] = [];
  readonly open: (() => void)[] = [];
  reads = 0; effectRuns = 0; clicks = 0; draws = 0;

  constructor(readonly seed: number, readonly profile: string) {
    const random = this.random = rng(seed);
    for (let i = 0; i < 4; i++) this.nums.push(createSignal(random.int(4)));
    for (let i = 0; i < 2; i++) {
      const a = this.src(), b = this.src();
      this.computeds.push(createComputed(() => (this.read(a) + this.read(b)) % 3));
    }
    for (let i = 0; i < 6; i++) this.orders.push([...KEYS].sort(() => random() - 0.5));
    for (let i = 0; i < 2; i++) {
      this.keys.push(createSignal(this.content(i, random.int(8)).map(item => item.id)));
      this.items.push(createSignal(this.content(2 + i, random.int(8))));
      this.stored.push(this.content(4 + i, random.int(8)));
      this.stores.push(createKeyedRows(this.stored[i]!, item => item.id));
    }
  }

  src(): Src {
    const r = this.random;
    return this.computeds.length && r.chance(0.3) ? { computed: r.int(this.computeds.length) } : { num: r.int(this.nums.length) };
  }
  read(src: Src): number {
    this.reads++;
    return 'num' in src ? this.nums[src.num]![0]() : this.computeds[src.computed]!();
  }
  /** Collection `c` for the number `n`: some keys added, some removed, some moved. */
  content(c: number, n: number): Item[] {
    const order = this.orders[c]!, count = (n * 3 + c) % (KEYS.length + 1), start = n % KEYS.length;
    return Array.from({ length: count }, (_, i) => ({ id: order[(start + i) % KEYS.length]!, v: n }));
  }

  // --- writes ---

  target(after = -1): Target {
    const r = this.random, kind = r.int(after >= this.nums.length - 1 ? 4 : 5);
    if (kind === 0) return { keys: r.int(2) };
    if (kind === 1) return { items: r.int(2) };
    if (kind === 2) return { store: r.int(2) };
    if (kind === 3) return { storeItem: r.int(2) };
    return { num: after + 1 + r.int(this.nums.length - after - 1) };
  }
  set(target: Target, n: number): void {
    if ('num' in target) this.nums[target.num]![1](n % 4);
    else if ('keys' in target) this.keys[target.keys]![1](this.content(target.keys, n).map(item => item.id));
    else if ('items' in target) this.items[target.items]![1](this.content(2 + target.items, n));
    else if ('store' in target) this.stores[target.store]!.replace(this.stored[target.store] = this.content(4 + target.store, n));
    else {
      const now = this.stored[target.storeItem]!;
      if (!now.length) return;
      const item = { id: now[n % now.length]!.id, v: n };
      this.stored[target.storeItem] = now.map(old => old.id === item.id ? item : old);
      this.stores[target.storeItem]!.set(item.id, item);
    }
  }
  /** What is written while a page draws never undoes itself: a number only grows, a collection only gains a key. */
  raise(target: Target, n: number): void {
    if ('num' in target) this.nums[target.num]![1](old => Math.max(old, n % 4));
    else if ('keys' in target) this.keys[target.keys]![1](old => old.includes(KEYS[n % 6]!) ? old : [...old, KEYS[n % 6]!]);
    else if ('store' in target || 'storeItem' in target) {
      const c = 'store' in target ? target.store : target.storeItem, now = this.stored[c]!;
      if (!now.some(item => item.id === KEYS[n % 6])) this.stores[c]!.replace(this.stored[c] = [...now, { id: KEYS[n % 6]!, v: n }]);
    }
  }
  /** Run a write in one of the ways a program may write. Roots and owners made for it end at once or later. */
  write(mode: Mode, run: () => void): void {
    if (mode === 'plain') run();
    else if (mode === 'batch') batch(run);
    else if (mode === 'nested') batch(() => { batch(run); batch(() => {}); });
    else if (mode === 'untrack') untrack(run);
    else if (mode === 'empty') { run(); batch(() => {}); }
    else if (mode === 'root') this.later(createRoot(dispose => { run(); return dispose; }));
    else {
      const owner: Owner = { disposers: [] };
      runWithOwner(owner, run);
      this.later(() => { for (const dispose of owner.disposers.splice(0)) dispose(); });
    }
  }
  later(dispose: () => void): void {
    if (this.random.chance(0.5)) dispose(); else this.open.push(dispose);
  }

  // --- the page ---

  scope(depth: number): Scope {
    const r = this.random, reads = this.src(), isGuard = this.profile === 'guard', isAll = isGuard || this.profile === 'all';
    const scope: Scope = { reads, bare: r.chance(isGuard ? 0.7 : 0.25), kids: [] };
    if (isAll && r.chance(isGuard ? 0.5 : 0.25)) scope.factoryWrite = { target: this.target(), value: r.int(8), mode: r.pick(MODES) };
    if (isAll && 'num' in reads && r.chance(0.2)) scope.effectWrite = { target: this.target(reads.num), mode: r.pick(MODES) };
    for (let count = r.int(3); count > 0; count--) scope.kids.push(this.spec(depth));
    return scope;
  }
  spec(depth: number): Spec {
    const r = this.random, kind = depth > 2 ? r.int(2) : r.int(7);
    if (kind === 0) return { kind: 'text', src: this.src() };
    if (kind === 1) return { kind: 'box', attr: r.chance(0.5) ? this.src() : undefined, kids: depth > 2 ? [] : [this.spec(depth + 1)] };
    if (kind === 2) return { kind: 'show', cond: this.src(), parity: r.int(2), then: this.scope(depth + 1), else: r.chance(0.6) ? this.scope(depth + 1) : undefined };
    if (kind === 3) return { kind: 'switch', value: this.src(), cases: [this.scope(depth + 1), this.scope(depth + 1)], fallback: r.chance(0.5) };
    if (kind === 4) return { kind: 'keys', list: r.int(2), row: this.scope(depth + 1) };
    if (kind === 5) return { kind: 'items', list: r.int(2), row: this.scope(depth + 1) };
    return { kind: 'store', store: r.int(2), row: this.scope(depth + 1) };
  }

  build(spec: Spec, fresh: boolean, cached: boolean): Node {
    const text = (src: Src) => () => String(this.read(src));
    switch (spec.kind) {
      case 'text': return h('span', null, text(spec.src));
      case 'box': return h('div', spec.attr ? { 'data-a': text(spec.attr) } : null, ...spec.kids.map(kid => this.build(kid, fresh, cached)));
      case 'show': return createShow(
        () => this.read(spec.cond) % 2 === spec.parity,
        () => this.draw(spec.then, fresh, cached, 'then'),
        spec.else && (() => this.draw(spec.else!, fresh, cached, 'else')));
      case 'switch': return createSwitch(
        () => this.read(spec.value) % 3,
        spec.cases.map((scope, match) => ({ match, render: () => this.draw(scope, fresh, true, 'case' + match) })),
        spec.fallback ? () => h('em', null, 'none') : undefined);
      case 'keys': return createList(this.keys[spec.list]![0], key => key,
        (key, index) => this.draw(spec.row, fresh, cached, key, index) as HTMLElement);
      case 'items': return createList(this.items[spec.list]![0], item => item.id,
        (item, index) => this.draw(spec.row, fresh, cached, `${item.id}=${item.v}`, index) as HTMLElement, { updateOnItemChange: 'rerender' });
      case 'store': return createList(this.stores[spec.store]!,
        (get, index) => this.draw(spec.row, fresh, cached, get().id, index, get) as HTMLElement);
    }
  }

  /** A row, a branch or a case: the factory. */
  draw(scope: Scope, fresh: boolean, cached: boolean, name: string, index?: () => number, get?: () => Item): Node {
    if (!fresh && ++this.draws > 5000) throw new Error('the program does not come to rest: one step drew 5,000 times');
    // A row is one element. A branch, a case or a page may be a fragment.
    const bare = scope.bare && !index, kids = scope.kids.map(kid => this.build(kid, fresh, cached));
    // A click counts where it lands: rows are in rows, and a click goes up through them.
    const element = h('p', get && !fresh ? { onClick: (event: Event) => { if (event.target === event.currentTarget) this.clicks++; } } : null,
      name, ':', () => String(this.read(scope.reads)),
      index ? h('i', null, () => String(index())) : null,
      get ? h('b', null, () => String(get().v)) : null,
      ...(bare ? [] : kids));
    if (!fresh) {
      const instance: Instance = { element, cached, runs: 0, clickable: !!get };
      this.instances.push(instance);
      createEffect(() => {
        const n = this.read(scope.reads);
        instance.runs++; this.effectRuns++;
        onCleanup(() => { instance.runs--; });
        const job = scope.effectWrite;
        if (job) this.write(job.mode, () => this.raise(job.target, n + 1));
      });
      const job = scope.factoryWrite;
      if (job) this.write(job.mode, () => this.raise(job.target, job.value));
    }
    return bare ? h(Fragment, null, element, ...kids) : element;
  }

  /** A page that is a fragment is the root of mount() itself. */
  view(spec: Scope, fresh: boolean): HTMLElement {
    const page = this.draw(spec, fresh, false, 'page');
    return spec.bare ? page as HTMLElement : h('main', null, page);
  }
  mountPage(page: Program['pages'][number]): void {
    const view = () => this.view(page.spec, false);
    if (this.random.chance(0.5)) page.close = mount(view, page.host);
    else {
      // A page in roots of its own, which mount() does not make.
      const dispose = createRoot(outer => { createRoot(() => { page.host.append(view()); }); return outer; });
      page.close = () => { dispose(); page.host.replaceChildren(); };
    }
  }

  writer(): void {
    const r = this.random, reads = r.int(this.nums.length);
    const writer: Writer = this.profile === '659'
      // Its write reaches nothing on the page: what it draws, it draws by running the effects that wait.
      ? { reads, target: { num: -1 }, mode: r.pick(['batch', 'nested', 'empty'] as Mode[]), depth: r.int(3) }
      : { reads, target: this.target(reads), mode: this.profile === '336' ? 'plain' : r.pick(MODES), depth: r.int(3) };
    const sink = createSignal(0)[1];
    const make = (depth: number): (() => void) => createRoot(dispose => {
      if (depth > 0) make(depth - 1);
      else createEffect(() => {
        const n = this.read({ num: writer.reads });
        this.write(writer.mode, () => 'num' in writer.target && writer.target.num < 0 ? sink(n) : this.set(writer.target, n + 2));
      });
      return dispose;
    });
    this.open.push(make(writer.depth));
    this.trace.push(`writer reads num ${writer.reads}, writes ${JSON.stringify(writer.target)} ${writer.mode}, ${writer.depth} roots deep`);
  }

  step(): void {
    const r = this.random, kind = r.int(10);
    this.draws = 0;
    if (kind < 6) {
      const isAll = this.profile === 'all' || this.profile === 'guard';
      const target = isAll ? this.target() : { num: r.int(this.nums.length) }, n = r.int(8);
      const mode = isAll ? r.pick(MODES) : 'plain';
      this.trace.push(`write ${JSON.stringify(target)} = ${n} ${mode}`);
      this.write(mode, () => this.set(target, n));
    } else if (kind === 6 && this.open.length) {
      this.trace.push('dispose a root or an owner');
      this.open.splice(r.int(this.open.length), 1)[0]!();
    } else if (kind === 7) this.writer();
    else if (kind === 8) {
      const page = r.pick(this.pages);
      this.trace.push(page.close ? 'close a page' : 'open a page');
      if (page.close) { page.close(); page.close = null; } else this.mountPage(page);
    } else {
      const a = this.nums[r.int(this.nums.length)]![1], b = this.nums[r.int(this.nums.length)]![1], n = r.int(4);
      this.trace.push('two numbers in one batch');
      batch(() => { a(n); b(old => (old + 1) % 4); });
    }
  }

  /** What is wrong with the page now, or nothing. */
  check(): string | undefined {
    for (const [at, page] of this.pages.entries()) {
      let want = '';
      if (page.close) {
        const host = document.createElement('div');
        const close = mount(() => this.view(page.spec, true), host);
        want = host.innerHTML;
        close();
      }
      if (page.host.innerHTML !== want) return `page ${at} shows\n  ${page.host.innerHTML}\nand a fresh render gives\n  ${want}`;
    }
    for (const [at, instance] of this.instances.entries()) {
      const shown = this.pages.some(page => page.host.contains(instance.element));
      if (shown && instance.runs !== 1) return `instance ${at} is on the page with ${instance.runs} effects alive: ${instance.element.outerHTML}`;
      if (!shown && !instance.cached && instance.runs !== 0) return `instance ${at} left the page with ${instance.runs} effects alive: ${instance.element.outerHTML}`;
      if (instance.runs < 0 || instance.runs > 1) return `instance ${at} has ${instance.runs} effects alive`;
      if (shown && instance.clickable) {
        const before = this.clicks;
        (instance.element as HTMLElement).click();
        if (this.clicks !== before + 1) return `instance ${at} is on the page and its listener is gone: ${instance.element.outerHTML}`;
      }
    }
    return undefined;
  }

  /** Dispose everything, then write everything: nothing may answer. */
  end(): string | undefined {
    for (const page of this.pages) page.close?.();
    for (const dispose of this.open.splice(0)) dispose();
    const alive = this.instances.filter(instance => instance.runs !== 0).length;
    if (alive) return `${alive} instances have effects alive after everything was disposed`;
    if (this.pages.some(page => page.host.innerHTML !== '')) return 'a closed page is not empty';
    const reads = this.reads, runs = this.effectRuns, clicks = this.clicks;
    for (const [, set] of this.nums) set(old => old + 5);
    for (const c of [0, 1]) {
      this.keys[c]![1](['x', 'y']);
      this.items[c]![1]([{ id: 'x', v: 9 }]);
      this.stores[c]!.replace([{ id: 'x', v: 9 }, ...this.stored[c]!.map(item => ({ ...item, v: 9 }))]);
    }
    for (const instance of this.instances) if (instance.clickable) (instance.element as HTMLElement).click();
    if (this.reads !== reads) return `${this.reads - reads} readers ran after everything was disposed`;
    if (this.effectRuns !== runs) return `${this.effectRuns - runs} effects ran after everything was disposed`;
    if (this.clicks !== clicks) return `${this.clicks - clicks} listeners answered after everything was disposed`;
    return undefined;
  }
}

/** Run one program. Returns what broke the rule, with all that is needed to run it again. */
function runProgram(seed: number, profile: string): string | undefined {
  const program = new Program(seed, profile), r = program.random;
  const fail = (at: string, problem: string) =>
    `seed ${seed} (${profile}), ${at}: ${problem}\n${program.trace.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}`;
  // The pages are in the document, as pages are.
  const hosts = [document.createElement('div'), document.createElement('div')];
  document.body.append(...hosts);
  // Nothing may be reported: neither a binding that threw nor a helper that did not come to rest.
  const reported: string[] = [];
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const off = onError((error, info) => { reported.push(`${info?.source}: ${(error as Error)?.message ?? error}`); });
  try {
    const before = r.int(3);
    for (let i = 0; i < before; i++) program.writer();
    for (let i = 0; i < 2; i++) {
      const page = { spec: program.scope(0), host: hosts[i]!, close: null };
      program.pages.push(page);
      program.mountPage(page);
    }
    for (let i = r.int(3); i > 0; i--) program.writer();
    const check = () => reported[0] ? `reported ${reported[0]}` : program.check();
    let problem = check();
    if (problem) return fail('after the first render', problem);
    const steps = 6 + r.int(10);
    for (let step = 1; step <= steps; step++) {
      program.step();
      problem = check();
      if (problem) return fail(`after step ${step}`, problem);
    }
    problem = program.end() ?? (reported[0] && `reported ${reported[0]}`);
    return problem ? fail('at the end', problem) : undefined;
  } catch (error) {
    return fail('thrown', String((error as Error)?.stack ?? error));
  } finally {
    off();
    quiet.mockRestore();
    for (const host of hosts) host.remove();
  }
}

// ---------------------------------------------------------------------------

afterEach(() => { document.body.innerHTML = ''; });

const from = Number(process.env.FORMA_ORACLE_FROM ?? 1);
const count = process.env.FORMA_ORACLE_PROGRAMS;
const kinds = (process.env.FORMA_ORACLE_KINDS ?? 'all,guard,336,659').split(',');
const programs = (kind: string) => Number(count ?? ({ all: 240, guard: 240 }[kind] ?? 40));

describe('the ownership oracle', () => {
  it.each(kinds)('programs by chance keep the page equal to a fresh render, and leave nothing behind (%s)', async kind => {
    const failures: string[] = [];
    let failed = 0;
    for (let seed = from; seed < from + programs(kind); seed++) {
      const problem = runProgram(seed, kind);
      if (problem && ++failed <= 3) failures.push(problem);
      // The DOM of the test environment holds each query result through a
      // WeakRef, which lives to the end of the task. Without this pause a
      // long run keeps every page it ever drew.
      await new Promise(resolve => setTimeout(resolve));
    }
    expect(failures.join('\n\n'), `${failed} of ${programs(kind)} programs break the rule; the first ones follow`).toBe('');
    expect(failed).toBe(0);
  }, 7_200_000);
});
