// What build.ts changes after it declares it (BB-105). The reader in
// entries.ts takes a literal for what it holds at the build() call; this says
// which literals that does not hold for. Nothing runs.
//
// It works out which list, object and function literals of the file each name
// and expression may stand for, in rounds until nothing is added: an alias, a
// loop's variable, a callback's or a called function's parameter, a member of
// another object. A change is then a change to those literals: an assignment
// to a member or a delete of one, a method that changes its array, a call of a
// function that the file does not hold. What stands for no literal (a string
// out of a list, the fresh copy `map` gives) changes none.

import { isBuiltin } from 'node:module';

// Babel's node types are not a dependency here; the walker reads plain objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = any;

/** What an expression may stand for: a literal or function node, a Copy, OTHER or READER. */
type Refs = ReadonlySet<Node>;

/** A fresh list or object whose members are `items`; of an `entry` (Object.entries), the first is a key. */
interface Copy {
  type: 'Copy';
  items: Set<Node>;
  entry: boolean;
}

/** A value from outside the file: a function like it may change what it is given. */
const OTHER: Node = { type: 'Other' };
/** A function from outside the file that only reads what it is given: Node's own modules and READERS. */
const READER: Node = { type: 'Reader' };
const READERS = new Set(
  'console JSON Object Array Promise String Number Boolean Math Symbol Set Map WeakSet WeakMap Error TypeError URL Date RegExp process structuredClone encodeURI encodeURIComponent parseInt parseFloat'.split(' '),
);

const CHANGES_ARRAY = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
/** The functions of Object that change their first argument. */
const CHANGES_OBJECT = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);
/** Methods that put their arguments into what they are called on. */
const STORES = new Set(['push', 'unshift', 'splice', 'fill', 'add', 'set']);
/** Methods that call back with (member, key, list). */
const EACH = new Set(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findLast', 'findIndex', 'findLastIndex', 'flatMap']);
const REDUCE = new Set(['reduce', 'reduceRight']);
/** Methods that give a string, a number, a boolean or nothing. */
const PLAIN = new Set(['forEach', 'some', 'every', 'findIndex', 'findLastIndex', 'indexOf', 'lastIndexOf', 'includes', 'has', 'join', 'toString', 'keys', 'push', 'unshift']);
/** Methods that give a fresh list of the members. */
const COPIES = new Set(['slice', 'filter', 'concat', 'flat', 'toSorted', 'toReversed', 'toSpliced', 'with', 'splice', 'values']);

/** The work one file may cost, and how deep one expression is followed; past either, no literal is taken as read. */
const WORK = 2_000_000;
const DEPTH = 256;
const GIVE_UP = new Error('past the budget');

export interface Changes {
  /** Each literal that is changed: the keys of an object that are, or null for any of them, and for a list. */
  changed: ReadonlyMap<Node, ReadonlySet<string> | null>;
  /** Of those, each that a call which the file does not hold may change -> that call. */
  givenTo: ReadonlyMap<Node, Node>;
  /** The object literals that are, or are spread into, the options of a build() call. */
  options: ReadonlySet<Node>;
  /** The identifiers that stand for a name of a function, a block or a loop, which is nearer than one of the file's top (BB-326). */
  nearer: ReadonlySet<Node>;
}

/** The scope a name is declared in; `fn` is the function it is in, and `self` the object literal that function's `this` is, when it is a method of one. */
interface Env {
  names: Map<string, Set<Node>>;
  parent: Env | null;
  fn: Node | null;
  self: Node | null;
}

export function propertyKey(prop: Node): string | null {
  if (prop.computed) return prop.key?.type === 'StringLiteral' ? prop.key.value : null;
  if (prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'StringLiteral') return prop.key.value;
  if (prop.key?.type === 'NumericLiteral') return String(prop.key.value);
  return null;
}

/** The key of `a.key`, `a['key']` or `a[0]`; null when it is not written out. */
function memberKey(member: Node): string | null {
  const p = member.property;
  if (!member.computed) return p?.name ?? null;
  return p?.type === 'StringLiteral' || p?.type === 'NumericLiteral' ? String(p.value) : null;
}

const isMember = (n: Node) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';
const isLiteral = (n: Node) => n?.type === 'ObjectExpression' || n?.type === 'ArrayExpression';
const isCall = (n: Node) => n.type === 'CallExpression' || n.type === 'OptionalCallExpression' || n.type === 'NewExpression';
/** A function a value may be; a class's methods are none. */
const isFunction = (n: Node) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression' || (n.type === 'ObjectMethod' && n.kind === 'method');

/** The expression inside `(x)`, `x as T`, `x!` and `await x`. */
function unwrap(node: Node): Node {
  let n = node;
  while (n && (n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression' || n.type === 'TSSatisfiesExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSTypeAssertion' || n.type === 'AwaitExpression')) {
    n = n.type === 'AwaitExpression' ? n.argument : n.expression;
  }
  return n;
}

/** The names a pattern declares. */
function* namesIn(pattern: Node): Generator<Node> {
  const stack: Node[] = [pattern];
  while (stack.length) {
    const n = stack.pop();
    if (n?.type === 'Identifier') yield n;
    else if (n?.type === 'ObjectPattern') stack.push(...n.properties);
    else if (n?.type === 'ArrayPattern') stack.push(...n.elements);
    else if (n) stack.push(n.type === 'ObjectProperty' ? n.value : n.type === 'AssignmentPattern' ? n.left : n.type === 'RestElement' ? n.argument : undefined);
  }
}

/** The literals the program changes, or null when that was not worked out within the budget. */
export function changesIn(program: Node, isBuild: (call: Node) => boolean): Changes | null {
  try {
    return analyze(program, isBuild);
  } catch (err) {
    if (err === GIVE_UP || err instanceof RangeError) return null;
    throw err;
  }
}

function analyze(program: Node, isBuild: (call: Node) => boolean): Changes {
  let work = 0;
  const spend = (n: number) => {
    work += n;
    if (work > WORK) throw GIVE_UP;
  };

  // 1. The scopes: what each name in the file is a name of.
  /** An identifier, or `this` in an object's method -> what it may stand for: one set for each declaration. */
  const nameOf = new Map<Node, Set<Node>>();
  const returns = new Map<Node, Node[]>();
  /** Functions that read `arguments`: their parameters do not say what they do with it. */
  const loose = new Set<Node>();
  /** A literal -> the literal it is written in, and its key there. */
  const parentOf = new Map<Node, { node: Node; key: string | null }>();
  const nodes: Node[] = [];
  const uses: Array<[Node, Env]> = [];
  /** A method -> the object literal it is written in. */
  const methodOf = new Map<Node, Node>();
  const declare = (env: Env, name: string): Set<Node> => {
    let set = env.names.get(name);
    if (!set) env.names.set(name, (set = new Set()));
    return set;
  };
  const stack: Array<[Node, Env]> = [[program, { names: new Map(), parent: null, fn: null, self: null }]];
  while (stack.length) {
    const [node, env] = stack.pop()!;
    spend(1);
    let inner = env;
    if (Array.isArray(node.params)) {
      if (node.type === 'FunctionDeclaration' && node.id) declare(env, node.id.name).add(node);
      inner = { names: new Map(), parent: env, fn: node, self: node.type === 'ArrowFunctionExpression' ? env.self : (methodOf.get(node) ?? null) };
      if (node.type === 'FunctionExpression' && node.id) declare(inner, node.id.name).add(node);
      for (const p of node.params) for (const id of namesIn(p)) declare(inner, id.name);
      if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') returns.set(node, [node.body]);
    } else if (node.type === 'BlockStatement' || node.type.startsWith('For') || node.type === 'CatchClause' || node.type === 'SwitchStatement') {
      inner = { names: new Map(), parent: env, fn: env.fn, self: env.self };
      if (node.type === 'CatchClause') for (const id of namesIn(node.param)) declare(inner, id.name).add(OTHER);
    } else if (node.type === 'StaticBlock' || node.type === 'TSModuleBlock') {
      // A var stays in it, as in a function.
      inner = { names: new Map(), parent: env, fn: node, self: null };
    } else if (node.type === 'VariableDeclaration') {
      let to = env;
      while (node.kind === 'var' && to.parent && to.parent.fn === env.fn) to = to.parent;
      for (const d of node.declarations) for (const id of namesIn(d.id)) declare(to, id.name);
    } else if (node.type === 'ImportDeclaration') {
      for (const spec of node.specifiers) declare(env, spec.local.name).add(isBuiltin(node.source.value) ? READER : OTHER);
    } else if (node.type === 'ClassDeclaration' && node.id) declare(env, node.id.name).add(OTHER);
    else if (node.type === 'Identifier') {
      uses.push([node, env]);
      if (node.name === 'arguments' && env.fn) loose.add(env.fn);
    } else if (node.type === 'ThisExpression') {
      if (env.self) nameOf.set(node, new Set([env.self]));
    } else if (node.type === 'ReturnStatement' && node.argument && env.fn) {
      const known = returns.get(env.fn);
      if (known) known.push(node.argument);
      else returns.set(env.fn, [node.argument]);
    } else if (isLiteral(node)) {
      for (const member of node.properties ?? node.elements) {
        const value = unwrap(member?.type === 'ObjectProperty' ? member.value : member);
        if (member?.type === 'ObjectMethod' || value?.type === 'FunctionExpression') methodOf.set(member.type === 'ObjectMethod' ? member : value, node);
        if (isLiteral(value)) parentOf.set(value, { node, key: member.type === 'ObjectProperty' ? propertyKey(member) : null });
      }
    }
    nodes.push(node);
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
      for (const child of Array.isArray(node[key]) ? node[key] : [node[key]]) if (child && typeof child.type === 'string') stack.push([child, inner]);
    }
  }
  const nearer = new Set<Node>();
  for (const [id, from] of uses) {
    for (let env: Env | null = from; env; env = env.parent) {
      spend(1);
      const set = env.names.get(id.name);
      if (set) {
        nameOf.set(id, set);
        if (env.parent) nearer.add(id);
        break;
      }
    }
  }

  // 2. What each expression may stand for, in rounds until no name gains any.
  let grown = false;
  const add = (to: Set<Node>, from: Iterable<Node>): Set<Node> => {
    for (const ref of from) {
      spend(1);
      if (to.has(ref)) continue;
      to.add(ref);
      grown = true;
    }
    return to;
  };
  const join = (...sets: Refs[]): Refs => {
    const out = new Set<Node>();
    for (const set of sets) {
      spend(set.size + 1);
      for (const ref of set) out.add(ref);
    }
    return out;
  };
  const NONE: Refs = new Set();
  const copies = new Map<Node, Copy>();
  const copy = (at: Node, items: Refs, entry = false): Refs => {
    let made = copies.get(at);
    if (!made) copies.set(at, (made = { type: 'Copy', items: new Set(), entry }));
    add(made.items, items);
    return new Set([made]);
  };
  /** What is put into a literal after it is written: `o.list = entryPoints`. */
  const stored = new Map<Node, Set<Node>>();
  /** The members that are assigned to or deleted. */
  const written = new Set<Node>();
  const memo = new Map<Node, Refs>();
  let depth = 0;

  const of = (expression: Node): Refs => {
    const node = unwrap(expression);
    spend(1);
    if (!node) return NONE;
    if (node.type === 'Identifier' || node.type === 'ThisExpression') return nameOf.get(node) ?? new Set([READERS.has(node.name) ? READER : OTHER]);
    const known = memo.get(node);
    if (known) return known;
    if (++depth > DEPTH) throw GIVE_UP;
    const refs = reach(node);
    depth--;
    memo.set(node, refs);
    return refs;
  };
  const reach = (node: Node): Refs => {
    if (isLiteral(node) || isFunction(node)) return new Set([node]);
    if (isMember(node)) return members(of(node.object), memberKey(node));
    if (isCall(node)) return result(node);
    switch (node.type) {
      case 'ConditionalExpression':
        return join(of(node.consequent), of(node.alternate));
      case 'LogicalExpression':
        return join(of(node.left), of(node.right));
      case 'AssignmentExpression':
        return of(node.right);
      case 'SequenceExpression':
        return of(node.expressions[node.expressions.length - 1]);
      case 'SpreadElement':
        return members(of(node.argument), null);
      default:
        // A string, a number and the like: no function, and nothing to change.
        return node.type.endsWith('Literal') || node.type === 'BinaryExpression' || node.type === 'UnaryExpression' ? NONE : new Set([OTHER]);
    }
  };
  /** What a member of `refs` may stand for: the one at `key`, or any of them. */
  const members = (refs: Refs, key: string | null): Refs => {
    const out = new Set<Node>();
    const take = (from: Refs) => {
      spend(from.size + 1);
      for (const ref of from) out.add(ref);
    };
    for (const ref of refs) {
      if (ref === OTHER) out.add(OTHER);
      // Array.prototype.push, but not Object.prototype.hasOwnProperty.
      else if (ref === READER) out.add(key !== null && CHANGES_ARRAY.has(key) ? OTHER : READER);
      else if (ref.type === 'Copy') {
        if (ref.entry ? key === null || key === '1' : key !== 'length' && key !== 'size') take(ref.items);
      } else if (ref.type === 'ObjectExpression') {
        for (const prop of ref.properties) {
          if (prop.type === 'SpreadElement') {
            if (++depth > DEPTH) throw GIVE_UP;
            take(members(of(prop.argument), key));
            depth--;
            continue;
          }
          const name = propertyKey(prop);
          if (key !== null && name !== null && name !== key) continue;
          if (prop.type === 'ObjectProperty') take(of(prop.value));
          else out.add(isFunction(prop) ? prop : OTHER);
        }
      } else if (ref.type === 'ArrayExpression' && (key === null || /^\d+$/.test(key))) {
        const at = key === null ? -1 : Number(key);
        const placed = at >= 0 && !ref.elements.slice(0, at + 1).some((e: Node) => e?.type === 'SpreadElement');
        for (const el of placed ? [ref.elements[at]] : ref.elements) if (el) take(of(el));
      }
      take(stored.get(ref) ?? NONE);
    }
    return out;
  };
  const functions = (refs: Refs): Node[] => [...refs].filter(isFunction);
  /** What the functions among `refs` return. */
  const returned = (refs: Refs): Refs => join(...functions(refs).flatMap((fn) => (returns.get(fn) ?? []).map(of)));
  /** The global a call names (`Object` in Object.keys), when the file declares no such name. */
  const globalOf = (n: Node): string | null => (n?.type === 'Identifier' && !nameOf.has(n) ? n.name : null);

  const result = (call: Node): Refs => {
    const obj = isMember(call.callee) ? call.callee.object : null;
    const method = obj && memberKey(call.callee);
    const args: Refs = join(...call.arguments.map(of));
    const callee = of(call.callee);
    if (call.type === 'NewExpression') {
      // An instance of a class that is not known here: its methods may change what they are given.
      if (!callee.has(READER)) return new Set([OTHER]);
      const given = members(of(call.arguments[0]), null);
      // A Map is made from pairs, and gives them and their members.
      return copy(call, globalOf(call.callee)?.endsWith('Map') ? join(given, members(given, null)) : given);
    }
    if (functions(callee).length) return join(returned(callee), callee.has(OTHER) ? new Set([OTHER]) : NONE);
    const first = () => of(call.arguments[0]);
    const each = () => members(first(), null);
    const global = globalOf(obj ?? call.callee);
    if (global === 'Object') {
      if (method === 'values') return copy(call, each());
      if (method === 'entries') return copy(call, copy(call.callee, each(), true));
      if (method === 'fromEntries') return copy(call, members(each(), null));
      return method === 'keys' || method?.startsWith('getOwn') ? NONE : first();
    }
    if (global === 'Array') return method === 'isArray' ? NONE : copy(call, join(each(), args, returned(args)));
    if (global === 'Promise') return first();
    if (global !== null && READERS.has(global)) return NONE;
    if (!obj) return new Set([OTHER]);
    const from = of(obj);
    if (method === 'map') return copy(call, returned(args));
    if (method === 'flatMap') return copy(call, join(returned(args), members(returned(args), null)));
    if (method === 'entries') return copy(call, copy(call.callee, members(from, null), true));
    if (PLAIN.has(method ?? '')) return NONE;
    if (method === 'get' && from.size && [...from].every((ref) => ref.type === 'Copy')) return members(from, null);
    if (COPIES.has(method ?? '')) return copy(call, join(members(from, null), args, members(args, null)));
    if (REDUCE.has(method ?? '')) return join(args, returned(args), call.arguments.length < 2 ? members(from, null) : NONE);
    return join(from, members(from, null), args, returned(args), from.size ? new Set([OTHER]) : NONE);
  };

  /** Gives a pattern (a name, a destructuring, a parameter, the target of an assignment) what it is bound to. */
  const bind = (pattern: Node, refs: Refs): void => {
    const p = unwrap(pattern);
    if (p?.type === 'Identifier') {
      const name = nameOf.get(p);
      if (name) add(name, refs);
    } else if (isMember(p)) {
      written.add(p);
      store(of(p.object), refs);
    } else if (p?.type === 'AssignmentPattern') bind(p.left, join(refs, of(p.right)));
    else if (p?.type === 'RestElement') bind(p.argument, copy(p, members(refs, null)));
    else if (p?.type === 'ObjectPattern') for (const prop of p.properties) prop.type === 'ObjectProperty' ? bind(prop.value, members(refs, propertyKey(prop))) : bind(prop, refs);
    else if (p?.type === 'ArrayPattern') p.elements.forEach((el: Node, i: number) => bind(el, el?.type === 'RestElement' ? refs : members(refs, String(i))));
  };
  const store = (into: Refs, refs: Refs) => {
    for (const ref of into) {
      if (ref.type === 'Copy') add(ref.items, refs);
      else if (isLiteral(ref)) {
        let set = stored.get(ref);
        if (!set) stored.set(ref, (set = new Set()));
        add(set, refs);
      }
    }
  };
  const call = (node: Node) => {
    const args: Node[] = node.arguments;
    const spread = args.findIndex((a) => a.type === 'SpreadElement');
    for (const fn of functions(of(node.callee))) {
      fn.params.forEach((p: Node, i: number) => {
        // A rest parameter, and each from a spread argument on, may be any argument.
        if (p.type === 'RestElement') bind(p.argument, copy(p, join(...args.slice(i).map(of), ...(spread >= 0 ? args.slice(spread).map(of) : []))));
        else if (spread >= 0 && i >= spread) bind(p, join(...args.slice(spread).map(of)));
        else bind(p, of(args[i]));
      });
    }
    if (!isMember(node.callee)) return;
    const method = memberKey(node.callee) ?? '';
    const whole = of(node.callee.object);
    if (STORES.has(method)) store(whole, join(...args.map(of)));
    if (globalOf(node.callee.object) === 'Object' && method === 'assign') store(of(args[0]), members(join(...args.slice(1).map(of)), null));
    const each = members(whole, null);
    for (const fn of args.flatMap((a) => functions(of(a)))) {
      const any = join(whole, each);
      const total = () => join(args.length < 2 ? each : of(args[1]), returned(new Set([fn])));
      const given: Refs[] = EACH.has(method) ? [each, NONE, whole] : REDUCE.has(method) ? [total(), each, NONE, whole] : method === 'sort' || method === 'toSorted' ? [each, each] : [any, any, any];
      fn.params.forEach((p: Node, i: number) => bind(p, p.type === 'RestElement' ? copy(p, any) : (given[i] ?? NONE)));
    }
  };
  const step = (node: Node) => {
    if (node.type === 'VariableDeclarator') {
      if (node.init) bind(node.id, of(node.init));
    } else if (node.type === 'AssignmentExpression') bind(node.left, of(node.right));
    else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
      bind(node.left.type === 'VariableDeclaration' ? node.left.declarations[0]?.id : node.left, node.type === 'ForOfStatement' ? members(of(node.right), null) : NONE);
    } else if (node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete')) {
      if (isMember(unwrap(node.argument))) written.add(unwrap(node.argument));
    } else if (isCall(node)) call(node);
    else if (Array.isArray(node.params)) for (const p of node.params) bind(p, NONE);
  };
  do {
    grown = false;
    memo.clear();
    for (const node of nodes) step(node);
  } while (grown);

  // 3. The changes.
  const changed = new Map<Node, Set<string> | null>();
  const givenTo = new Map<Node, Node>();
  const record = (literal: Node, key: string | null, call?: Node) => {
    // A literal holds those written in it: a change to one is a change to it, at its key.
    let at: { node: Node; key: string | null } | undefined = { node: literal, key };
    for (; at; at = parentOf.get(at.node)) {
      spend(1);
      if (call && !givenTo.has(at.node)) givenTo.set(at.node, call);
      const had = changed.get(at.node);
      if (at.key === null || at.node.type === 'ArrayExpression') changed.set(at.node, null);
      else if (had) had.add(at.key);
      else if (had === undefined) changed.set(at.node, new Set([at.key]));
    }
  };
  const mark = (refs: Refs, key: string | null) => {
    for (const ref of refs) if (isLiteral(ref)) record(ref, key);
  };
  /** All that `refs` hold, however deep: they are in the hands of a function that the file does not hold. */
  const handOver = (refs: Refs, call?: Node) => {
    const seen = new Set<Node>(refs);
    for (const ref of seen) {
      if (isLiteral(ref)) record(ref, null, call);
      for (const member of members(new Set([ref]), null)) seen.add(member);
    }
  };
  for (const member of written) mark(of(member.object), memberKey(member));
  const options = new Set<Node>();
  for (const node of nodes) {
    // What a class's field or an unknown `this` holds, any method may change.
    if (node.type.startsWith('Class') && node.value) handOver(of(node.value));
    else if (node.type === 'AssignmentExpression' && isMember(node.left) && node.left.object.type === 'ThisExpression' && of(node.left.object).has(OTHER)) handOver(of(node.right));
    if (!isCall(node)) continue;
    const args: Node[] = node.arguments;
    if (isBuild(node)) {
      for (const ref of of(args[0])) options.add(ref);
      continue;
    }
    const obj = isMember(node.callee) ? node.callee.object : null;
    const method = (obj && memberKey(node.callee)) ?? '';
    const on = obj ? of(obj) : NONE;
    if (CHANGES_ARRAY.has(method)) mark(on, null);
    if (globalOf(obj) === 'Object' && CHANGES_OBJECT.has(method)) {
      // Object.assign(options, { strict: true }) sets the keys that are written out; any other may set any.
      const keys: Array<string | null> = method === 'assign' ? args.slice(1).flatMap((a) => (a.type === 'ObjectExpression' ? a.properties.map((p: Node) => (p.type === 'SpreadElement' ? null : propertyKey(p))) : [null])) : [null];
      for (const key of keys) mark(of(args[0]), key);
      continue;
    }
    const callee = of(node.callee);
    const fns = functions(callee);
    // What a function of the file does with its parameters is seen where it does it.
    if (!callee.has(OTHER) && (callee.has(READER) || (fns.length > 0 && !fns.some((fn) => loose.has(fn))))) continue;
    if (on.size && [...on].every((ref) => ref.type === 'ArrayExpression' || ref.type === 'Copy')) {
      // An array's own method: only a callback from elsewhere may change its members.
      if ((EACH.has(method) || REDUCE.has(method)) && of(args[0]).has(OTHER)) handOver(members(on, null), node);
      continue;
    }
    for (const arg of args) handOver(of(arg), node);
  }
  for (const ref of options) {
    if (ref.type !== 'ObjectExpression') options.delete(ref);
    else for (const prop of ref.properties) if (prop.type === 'SpreadElement') for (const spread of of(prop.argument)) options.add(spread);
  }
  return { changed, givenTo, options, nearer };
}
