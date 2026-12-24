// The tree of a surface, as ids: what refers to what, how deep it is and how much it draws. A message is laid over it, judged, and taken back out if it is refused.
import type { ComponentTable } from './catalog.js';
import type { Reference } from './check.js';
import { A2uiError, type Place } from './errors.js';
import { isObject, jsonEquals, own, type Json } from './json.js';
import { MAX_LIST_INDEX, MAX_NESTING, MAX_NODES, MAX_WARNINGS } from './limits.js';
import { parsePointer, resolvePath } from './pointer.js';
import type { ValidationConfig } from './validation.js';

const ROOT = 'root';

/** What the tree has to know of a component. */
export interface Placed {
  readonly id: string;
  readonly type: string;
  /** Undefined for a type that its catalog does not have. */
  readonly table: ComponentTable | undefined;
  readonly references: readonly Reference[];
  /** The path of a call of `@index`, from the component. */
  readonly indexCall: string | undefined;
}

/** How often a parent names a child: as it is, and once for each row of a list. */
interface Edge { plain: number; repeated: number }

/**
 * What is drawn under a component, itself included. `counts[0]` is how often `@index` is called outside a template,
 * and `counts[n]` how many nodes are inside `n - 1` templates. So a list that grows changes no count.
 */
interface Size {
  /** At least the levels below it. It grows with them at once, and shrinks when all are measured again. */
  readonly height: number;
  readonly counts: readonly number[];
}

/** Adds what a child draws to what its parent does. A template puts everything one level further in. */
function addTo(counts: number[], child: readonly number[], { plain, repeated }: Edge): void {
  child.forEach((count, level) => {
    counts[level] = (counts[level] ?? 0) + plain * count;
    if (level > 0 && repeated !== 0) counts[level + 1] = (counts[level + 1] ?? 0) + repeated * count;
  });
}

/** The nodes that `counts` stand for when no list has more than `rows` rows. */
const nodesOf = (counts: readonly number[], rows: number): number => counts.reduceRight((sum, count, level) => (level === 0 ? sum : sum * rows + count), 0);

const rowsOf = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

/** The length of the longest list in a value. */
function longestList(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  return Object.values(value).reduce<number>((longest, member) => Math.max(longest, longestList(member)), rowsOf(value));
}

/** How long a list is at least when something is written at this place in it. */
const lengthFor = (segment: string): number => (/^\d+$/.test(segment) && Number(segment) <= MAX_LIST_INDEX ? Number(segment) + 1 : 0);

const field = ({ path }: Reference): string => path.slice(1).replace(/\/(\d+)/g, '[$1]').replace(/\//g, '.');
const tooManyNodes = (place?: Place): A2uiError => new A2uiError('INTEGRITY_ERROR', `The surface would draw more than ${MAX_NODES} nodes.`, place);

/**
 * One for each surface. A message costs what it changes and the components above that, so a surface that arrives in
 * many small messages takes time in proportion to its size.
 */
export class ComponentTree {
  private readonly placed = new Map<string, Placed>();
  /** For each id that is named, who names it. */
  private readonly parents = new Map<string, Map<string, Edge>>();
  /** The ids that are named and have not arrived. */
  private readonly missing = new Set<string>();
  /** The components, apart from the root, that nothing names. Where there is no cycle, the root reaches all others exactly when there are none. */
  private readonly loose = new Set<string>();
  /** Undefined while there is a cycle, which only a setting lets in: then nothing has a size. */
  private sizes: Map<string, Size> | undefined = new Map();
  /** What was sent since the last `unresolved`, less what a later message left behind. */
  private sent = new Set<string>();
  /** No list in the data is longer than this. */
  private longest: number;
  private readonly read: (path: string) => Json | undefined;

  /** `read` gives the data at an absolute path, and `data` is all of it now. */
  constructor(data: unknown, read: (path: string) => Json | undefined) {
    this.longest = longestList(data);
    this.read = read;
  }

  /** Takes the components of one message in, or throws and is as it was. No id comes twice. */
  accept(incoming: readonly Placed[], config: ValidationConfig): void {
    const before = incoming.map(({ id }) => this.placed.get(id));
    const changed = incoming.filter((component, index) => !jsonEquals({ ...before[index], table: 0 }, { ...component, table: 0 }) || before[index]?.table !== component.table);
    changed.forEach(component => this.put(component.id, component));
    let sizes: Map<string, Size> | undefined;
    try {
      const indexes = new Map(incoming.map(({ id }, index) => [id, index]));
      this.checkComposition(changed, indexes);
      this.checkArrived(incoming, indexes, config);
      sizes = this.measure(changed.map(({ id }) => id), indexes, config, this.sizes);
      this.checkDrawn(sizes, this.longest, path => rowsOf(this.read(path)), config.maxDepth, { path: '/components' });
      this.checkIndexCalls(sizes, indexes);
      this.checkReached(sizes, indexes, config);
    } catch (error) {
      incoming.forEach(({ id }, index) => this.put(id, before[index]));
      throw error;
    }
    if (sizes === undefined || this.sizes === undefined) this.sizes = sizes;
    else for (const [id, size] of sizes) this.sizes.set(id, size);

    before.forEach((component, index) => {
      const kept = new Set(incoming[index]?.references.map(({ componentId }) => componentId));
      this.leaveBehind(component?.references.map(({ componentId }) => componentId).filter(id => !kept.has(id)) ?? []);
    });
    incoming.forEach(({ id }) => this.sent.add(id));
  }

  /** Lets a write to the data pass, or throws: the rows it brings may make the surface draw too much. */
  acceptData(segments: readonly string[], value: unknown): void {
    // A write past the end of a list makes it longer.
    const longest = Math.max(this.longest, longestList(value), ...segments.map(lengthFor));
    this.checkDrawn(this.sizes, longest, path => {
      const at = parsePointer(path);
      const parted = segments.findIndex((segment, index) => segment !== at[index]);
      // At or below the place that is written, the new value counts.
      if (parted === -1) return rowsOf(at.slice(segments.length).reduce<unknown>((node, segment) => (node !== null && typeof node === 'object' ? own(node as Record<string, unknown>, segment) : undefined), value));
      const there = this.read(path);
      return Math.max(rowsOf(there), parted === at.length && !isObject(there) ? lengthFor(segments[parted] as string) : 0);
    }, MAX_NESTING, { path: '/value' });
    this.longest = longest;
  }

  /** What a finished run left open: no root, a child that never came, or a component sent since the last call that the root does not reach. */
  unresolved(): { readonly message: string; readonly componentId: string }[] {
    const found: { message: string; componentId: string }[] = [];
    if (this.placed.size === 0) return found;
    if (!this.placed.has(ROOT)) found.push({ message: `Missing root component: no component has the id '${ROOT}'.`, componentId: ROOT });
    const holders = new Set([...this.missing].flatMap(id => [...this.parents.get(id)?.keys() ?? []]));
    for (const id of holders) {
      const names = this.placed.get(id)?.references.filter(({ componentId }) => this.missing.has(componentId)).map(({ componentId }) => componentId) ?? [];
      found.push({ message: `Dangling reference: component '${id}' references ${names.length} components that did not arrive, '${names[0]}' first.`, componentId: id });
    }
    const reached = this.reach([ROOT]);
    if (reached.size > 0) for (const id of this.sent) if (!reached.has(id)) found.push({ message: `Component '${id}' is not reachable from '${ROOT}'.`, componentId: id });
    this.sent = new Set();
    return found.slice(0, MAX_WARNINGS);
  }

  private put(id: string, component: Placed | undefined): void {
    const previous = this.placed.get(id);
    if (previous === component) return;
    for (const { componentId } of previous?.references ?? []) {
      const parents = this.parents.get(componentId);
      parents?.delete(id);
      if (parents?.size === 0) this.parents.delete(componentId);
    }
    if (component === undefined) this.placed.delete(id);
    else this.placed.set(id, component);
    for (const { componentId, template } of component?.references ?? []) {
      let parents = this.parents.get(componentId);
      if (parents === undefined) this.parents.set(componentId, parents = new Map());
      let edge = parents.get(id);
      if (edge === undefined) parents.set(id, edge = { plain: 0, repeated: 0 });
      edge[template === undefined ? 'plain' : 'repeated'] += 1;
    }
    for (const touched of [id, ...[...previous?.references ?? [], ...component?.references ?? []].map(({ componentId }) => componentId)]) {
      const [named, here] = [this.parents.has(touched), this.placed.has(touched)];
      this.missing[named && !here ? 'add' : 'delete'](touched);
      this.loose[here && !named && touched !== ROOT ? 'add' : 'delete'](touched);
    }
  }

  /** `allowedParents` and `allowedChildren`, on every pair that the changed components are in. */
  private checkComposition(changed: readonly Placed[], indexes: ReadonlyMap<string, number>): void {
    const at = (id: string, path = ''): string | undefined => (indexes.has(id) ? `/components/${indexes.get(id)}${path}` : undefined);
    const pair = (parent: { id: string; type: string; table?: ComponentTable | undefined }, child: Placed): void => {
      const place = (): string | undefined => {
        const reference = this.placed.get(parent.id)?.references.find(({ componentId }) => componentId === child.id);
        return reference && at(parent.id, reference.path);
      };
      const { allowedParents = [] } = child.table ?? {};
      if (allowedParents.length > 0 && !allowedParents.includes(parent.type)) {
        throw new A2uiError('UNALLOWED_PARENT', `Component '${child.id}' (${child.type}) cannot be placed under parent '${parent.id}' (${parent.type}). Allowed parents: ${allowedParents.join(', ')}.`, { path: at(child.id) ?? place() ?? '', componentId: child.id });
      }
      const { allowedChildren = [] } = parent.table ?? {};
      if (allowedChildren.length > 0 && !allowedChildren.includes(child.type)) {
        throw new A2uiError('UNALLOWED_CHILD', `Container '${parent.id}' (${parent.type}) cannot contain child '${child.id}' (${child.type}). Allowed children: ${allowedChildren.join(', ')}.`, { path: place() ?? at(child.id) ?? '', componentId: parent.id });
      }
    };
    for (const component of changed) {
      if (component.id === ROOT) pair({ id: 'Surface', type: 'Surface' }, component);
      for (const id of this.parents.get(component.id)?.keys() ?? []) pair(this.placed.get(id) as Placed, component);
      for (const { componentId } of component.references) {
        const child = this.placed.get(componentId);
        if (child !== undefined) pair(component, child);
      }
    }
  }

  private checkArrived(incoming: readonly Placed[], indexes: ReadonlyMap<string, number>, { allowMissingRoot, allowDanglingReferences }: ValidationConfig): void {
    if (!allowMissingRoot && !this.placed.has(ROOT)) throw new A2uiError('INTEGRITY_ERROR', `Missing root component: no component has the id '${ROOT}'.`, { path: '/components' });
    const [first] = this.missing;
    if (allowDanglingReferences || first === undefined) return;
    // One that this message names, if there is one.
    const holder = incoming.find(({ references }) => references.some(({ componentId }) => this.missing.has(componentId))) ?? this.placed.get([...this.parents.get(first)?.keys() ?? []][0] ?? '');
    const reference = holder?.references.find(({ componentId }) => this.missing.has(componentId));
    if (holder === undefined || reference === undefined) return;
    const index = indexes.get(holder.id);
    throw new A2uiError('INTEGRITY_ERROR', `Dangling reference: component '${holder.id}' references non-existent component '${reference.componentId}' in field '${field(reference)}'.`, { path: index === undefined ? '/components' : `/components/${index}${reference.path}`, componentId: holder.id });
  }

  /**
   * The new sizes of the changed components and of everything above them. Every cycle that they close goes through one
   * of them. Undefined for a cycle that is allowed.
   */
  private measure(changed: Iterable<string>, indexes: ReadonlyMap<string, number>, config: ValidationConfig, known: ReadonlyMap<string, Size> | undefined): Map<string, Size> | undefined {
    const { allowCycles, maxDepth } = config;
    const again = new Set(known === undefined ? this.placed.keys() : changed);
    const place = (id: string): Place => ({ path: indexes.has(id) ? `/components/${indexes.get(id)}` : '/components', componentId: id });
    const tooDeep = (id: string): A2uiError => new A2uiError('RECURSION_LIMIT_EXCEEDED', `Global recursion limit exceeded: components may nest ${maxDepth} levels deep.`, place(id));

    // Parents before their children. A chain upwards that is longer than the cap is refused, so this never goes deep.
    const order: string[] = [];
    const climbing = new Map<string, boolean>();
    const climb = (id: string, depth: number): boolean => {
      const state = climbing.get(id);
      if (state === true) {
        if (allowCycles) return false;
        // Upstream's cases match one sentence in one place and the other in another.
        throw new A2uiError('RECURSION_LIMIT_EXCEEDED', this.parents.get(id)?.has(id)
          ? `Self-reference detected: component '${id}' is its own child. Circular reference detected.`
          : `Circular reference detected. Circular component reference: '${id}' is inside itself.`, place(id));
      }
      if (state === false) return true;
      if (depth > maxDepth) throw tooDeep(id);
      climbing.set(id, true);
      for (const parent of this.parents.get(id)?.keys() ?? []) if (!climb(parent, depth + 1)) return false;
      climbing.set(id, false);
      order.push(id);
      return true;
    };
    for (const id of again) if (!climb(id, 0)) return undefined;

    const sizes = new Map<string, Size>();
    /** What the children of a component that did not change itself add to it. */
    const gained = new Map<string, { height: number; counts: number[] }>();
    for (const id of order.reverse()) {
      const was = known?.get(id);
      const size = gained.get(id) ?? { height: 0, counts: [] };
      if (was !== undefined && !again.has(id)) {
        size.height = Math.max(size.height, was.height);
        addTo(size.counts, was.counts, { plain: 1, repeated: 0 });
      } else {
        const component = this.placed.get(id) as Placed;
        size.height = 0;
        size.counts = [component.indexCall === undefined ? 0 : 1, 1];
        for (const { componentId, template } of component.references) {
          const child = sizes.get(componentId) ?? known?.get(componentId);
          if (child === undefined) continue;
          size.height = Math.max(size.height, child.height + 1);
          addTo(size.counts, child.counts, template === undefined ? { plain: 1, repeated: 0 } : { plain: 0, repeated: 1 });
        }
      }
      if (size.height > maxDepth) {
        // Without anything known the height is exact.
        if (known === undefined) throw tooDeep(id);
        return this.measure([], indexes, config, undefined);
      }
      // Also with one row in each list. It keeps the numbers small, whatever multiplies here.
      if (nodesOf(size.counts, 1) > MAX_NODES) throw tooManyNodes(place(id));
      sizes.set(id, size);
      const more = size.counts.map((count, level) => count - (was?.counts[level] ?? 0));
      for (const [parent, edge] of this.parents.get(id) ?? []) {
        if (again.has(parent)) continue;
        const gain = gained.get(parent) ?? { height: 0, counts: [] };
        gain.height = Math.max(gain.height, size.height + 1);
        addTo(gain.counts, more, edge);
        gained.set(parent, gain);
      }
    }
    // One message may allow less than the messages before it.
    if (known !== undefined && (known.get(ROOT)?.height ?? 0) > maxDepth) return this.measure([], indexes, config, undefined);
    return sizes;
  }

  /** Counts the nodes, with a row for each item of a list. Only a surface that could be too large is walked. */
  private checkDrawn(sizes: ReadonlyMap<string, Size> | undefined, longest: number, rows: (path: string) => number, maxDepth: number, place: Place): void {
    const sizeOf = (id: string): Size | undefined => sizes?.get(id) ?? this.sizes?.get(id);
    const root = sizeOf(ROOT);
    const cyclic = sizes === undefined;
    if (!cyclic && (root === undefined || nodesOf(root.counts, longest) <= MAX_NODES)) return;
    let left = MAX_NODES;
    const above = new Set<string>();
    const draw = (id: string, scope: string): void => {
      const component = this.placed.get(id);
      const size = cyclic ? undefined : sizeOf(id);
      // Without a template below it, a component always draws the same.
      left -= size?.counts.length === 2 ? size.counts[1] as number : 1;
      if (left < 0) throw tooManyNodes(place);
      // A component inside itself is drawn as a fallback.
      if (component === undefined || size?.counts.length === 2 || above.has(id)) return;
      if (above.size > maxDepth) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', 'Global recursion limit exceeded: the components nest too deep.', place);
      above.add(id);
      for (const { componentId, template } of component.references) {
        if (!this.placed.has(componentId)) continue;
        if (template === undefined) draw(componentId, scope);
        else {
          const list = resolvePath(template, scope);
          for (let row = 0, count = rows(list); row < count; row += 1) draw(componentId, `${list}/${row}`);
        }
      }
      above.delete(id);
    };
    draw(ROOT, '/');
  }

  /** `@index` is the number of a row, so a component that calls it may be reached only through a template. */
  private checkIndexCalls(sizes: ReadonlyMap<string, Size> | undefined, indexes: ReadonlyMap<string, number>): void {
    if (sizes !== undefined && !(sizes.get(ROOT) ?? this.sizes?.get(ROOT))?.counts[0]) return;
    for (const id of this.reach([ROOT], false)) {
      const call = this.placed.get(id)?.indexCall;
      if (call === undefined) continue;
      const index = indexes.get(id);
      throw new A2uiError('VALIDATION_FAILED', '@index function can only be evaluated inside a collection template iteration scope.', { path: index === undefined ? '/components' : `/components/${index}${call}`, componentId: id });
    }
  }

  private checkReached(sizes: ReadonlyMap<string, Size> | undefined, indexes: ReadonlyMap<string, number>, { allowOrphanComponents }: ValidationConfig): void {
    if (allowOrphanComponents || !this.placed.has(ROOT)) return;
    let { loose } = this;
    if (sizes === undefined) {
      const reached = this.reach([ROOT]);
      loose = new Set([...this.placed.keys()].filter(id => !reached.has(id)));
    }
    const id = [...indexes.keys()].find(id => loose.has(id)) ?? [...loose][0];
    if (id === undefined) return;
    throw new A2uiError('INTEGRITY_ERROR', `Component '${id}' is not reachable from '${ROOT}'.`, { path: indexes.has(id) ? `/components/${indexes.get(id)}` : '/components', componentId: id });
  }

  /** The components under some ids, those included. */
  private reach(ids: readonly string[], throughTemplates = true): Set<string> {
    const reached = new Set<string>();
    const waiting = [...ids];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      const component = this.placed.get(id);
      if (component === undefined || reached.has(id)) continue;
      reached.add(id);
      for (const { componentId, template } of component.references) if (throughTemplates || template === undefined) waiting.push(componentId);
    }
    return reached;
  }

  /** A component that a message takes out of the tree was drawn, or could have been. So was what is under it. */
  private leaveBehind(ids: readonly string[]): void {
    for (const id of this.reach(ids)) this.sent.delete(id);
  }
}
