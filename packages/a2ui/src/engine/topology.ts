// The tree of a surface, as ids: what names what, how deep it is and how much it draws. A message is laid over it, judged, and taken out again if it is refused.
import type { ComponentTable } from './catalog.js';
import { pointerTo, type Reference } from './check.js';
import { indexOf, memberOf } from './data-model.js';
import { A2uiError, type ReportCode } from './errors.js';
import { asKey, isObject, type Json } from './json.js';
import { MAX_LIST_INDEX, MAX_NESTING, MAX_NODES, MAX_WARNINGS, TREE_WORK, type Work } from './limits.js';
import { dataPath, type DataPath } from './pointer.js';
import type { ValidationConfig } from './validation.js';

const ROOT = 'root';

/** A child, and for a template where its rows are. */
interface Child extends Reference {
  readonly list: DataPath | undefined;
}

/** The list of a template. Undefined for a child without one, and for a path so long that no data can be there. */
export function listOf({ template }: Reference): DataPath | undefined {
  const list = template === undefined ? undefined : dataPath(template);
  return list !== undefined && list.segments.length <= MAX_NESTING ? list : undefined;
}

/** What the tree has to know of a component. */
export interface Placed {
  /** As a key: see asKey. */
  readonly id: string;
  readonly type: string;
  /** Undefined for a type that its catalog does not have. */
  readonly table: ComponentTable | undefined;
  readonly references: readonly Child[];
  /** The path of a call of `@index`, from the component. */
  readonly indexCall: string | undefined;
}

/**
 * One for each surface. A message costs what it changes and what is above that, so a surface that arrives in many
 * small messages takes time in proportion to its size.
 */
export interface ComponentTree {
  /** Takes the components of one message in, or throws and is as it was. No id comes twice. */
  accept(incoming: readonly Placed[], config: ValidationConfig): void;
  /** Throws if the rows that a write to the data brings could make the surface draw too much. */
  acceptData(segments: readonly string[], value: Json | undefined): void;
  /** What a run left open: no root, children that did not come, and the components sent since the last call that the root does not reach. */
  unresolved(): { readonly message: string; readonly componentId: string }[];
}

/** How often a parent names a child: as it is, and once for each row of a list. */
type Edge = [plain: number, repeated: number];

/** Who names a child, and how many were taken out since the Map was made. */
interface Holders { readonly edges: Map<string, Edge>; gone: number }

/**
 * A Map leaves a gap where a key was taken out, and finds that key more slowly for each gap it left. A key that comes
 * and goes in a large Map leaves thousands. A copy has none, so a Map is copied once a key may have left this many.
 */
const MAX_GAPS = 512;

/**
 * What a component draws, itself included.
 * - `height` is at least the levels below it. It grows with them at once, and shrinks when all are measured again.
 *   `below` is the child that it comes from.
 * - `counts[0]` is how often `@index` is called outside a template, and `counts[n]` how many nodes are inside `n - 1`
 *   templates. So a list that grows changes no count.
 */
interface Size { height: number; below?: string | undefined; counts: number[] }

/** A child that has not arrived. The renderer keeps a place for it, so it counts as one node, on no level. */
const PENDING: Readonly<Size> = { height: -1, counts: [0, 1] };

/** The nodes of a component when no list has more than `rows` rows. */
const nodesOf = ({ counts }: Size, rows: number): number => counts.reduceRight((sum, count, level) => (level === 0 ? sum : sum * rows + count), 0);

const rowsOf = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

/** The length of the longest list in a value. */
function longestList(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  return Object.values(value).reduce<number>((longest, member) => Math.max(longest, longestList(member)), rowsOf(value));
}

/** How long a list is at least once something is written at this place in it. */
const lengthFor = (segment: string): number => (indexOf(segment) <= MAX_LIST_INDEX ? indexOf(segment) + 1 : 0);

// The sentences hold the words that upstream's cases look for.
const NO_ROOT = `Missing root component: no component has the id '${ROOT}'.`;
const tooDeep = (id: string): string => `Global recursion limit exceeded: the components nest too deep at '${id}'.`;
const noRow = (id: string): string => `@index function can only be evaluated inside a collection template iteration scope. Component '${id}' can be reached outside one.`;
const unreachable = (id: string): string => `Component '${id}' is not reachable from '${ROOT}'.`;
const dangling = (id: string, references: readonly Reference[]): string => `Dangling reference: component '${id}' references non-existent component ${
  references.slice(0, 10).map(({ componentId, way }) => `'${componentId}' in field '${way.map((key, index) => (typeof key === 'number' ? `[${key}]` : index === 0 ? key : `.${key}`)).join('')}'`).join(', ')}.`;

/** Whether two versions of a component name the same children. Where they name them does not matter, and may be long. */
const sameChildren = (a: readonly Reference[], b: readonly Reference[]): boolean =>
  a.length === b.length && a.every(({ componentId, template }, index) => componentId === b[index]?.componentId && template === b[index]?.template);

/** A place in the data, as it will be when something is written. `at` is how many parts of the written path lead here, or -1 when none of it is below. */
interface Scope { readonly there: Json | undefined; readonly at: number }

/** `data` gives all the data of the surface as it is now. */
export function componentTree(data: () => Json | undefined, work: Work): ComponentTree {
  let placed = new Map<string, Placed>();
  /** For each id that is named, who names it. */
  let parents = new Map<string, Holders>();
  /** The ids that are named and have not arrived. */
  let missing = new Set<string>();
  /** The components, apart from the root, that nothing names. Without a cycle the root reaches all others exactly when there are none. */
  let loose = new Set<string>();
  /** What was sent since the last `unresolved`, less what a later message left behind. */
  let sent = new Set<string>();
  /** Undefined while there is a cycle, which only a setting lets in: then nothing has a size. */
  let sizes: Map<string, Size> | undefined = new Map();
  /** No list in the data is longer than this. */
  let longest = longestList(data());
  let accepts = 0;
  /** The place in the message of each component it brings. */
  let places = new Map<string, number>();

  const parentsOf = (id: string): Iterable<[string, Edge]> => parents.get(id)?.edges ?? [];
  const placeOf = (id: string, inside = ''): string | undefined => (places.has(id) ? `/components/${places.get(id)}${inside}` : undefined);
  const refuse = (code: ReportCode, message: string, componentId: string, path = placeOf(componentId) ?? '/components'): never => {
    throw new A2uiError(code, message, { path, componentId });
  };

  const put = (id: string, component: Placed | undefined): void => {
    const before = placed.get(id)?.references ?? [];
    const after = component?.references ?? [];
    // The message brought as many as it has. The others are here for it to take out, or to put back.
    work.done += TREE_WORK * Math.abs(before.length - after.length);
    const edges = new Map<string, Edge>();
    for (const { componentId, template } of after) {
      const edge = edges.get(componentId) ?? [0, 0];
      edge[template === undefined ? 0 : 1] += 1;
      edges.set(componentId, edge);
    }
    // A child that stays keeps its place.
    const touched = [id];
    for (const { componentId } of before) {
      const holders = parents.get(componentId);
      if (edges.has(componentId) || !holders?.edges.delete(id)) continue;
      touched.push(componentId);
      holders.gone += 1;
      if (holders.edges.size === 0) parents.delete(componentId);
      else if (holders.gone === MAX_GAPS) {
        work.done += holders.edges.size;
        parents.set(componentId, { edges: new Map(holders.edges), gone: 0 });
      }
    }
    if (component === undefined) placed.delete(id);
    else placed.set(id, component);
    for (const [componentId, edge] of edges) {
      const holders = parents.get(componentId) ?? { edges: new Map<string, Edge>(), gone: 0 };
      if (!holders.edges.has(id)) touched.push(componentId);
      holders.edges.set(id, edge);
      parents.set(componentId, holders);
    }
    // Who names whom is kept twice, so a reference that comes or goes takes twice as long as one that is measured again.
    work.done += 2 * TREE_WORK * touched.length;
    for (const id of touched) {
      const [named, here] = [parents.has(id), placed.has(id)];
      missing[named && !here ? 'add' : 'delete'](id);
      loose[here && !named && id !== ROOT ? 'add' : 'delete'](id);
    }
  };

  /** Adds what a child draws to what its parent does. A template puts everything one level further in. */
  const add = (counts: number[], child: readonly number[], [plain, repeated]: Edge): void => {
    work.done += child.length;
    child.forEach((count, level) => {
      counts[level] = (counts[level] ?? 0) + plain * count;
      if (level > 0 && repeated !== 0) counts[level + 1] = (counts[level + 1] ?? 0) + repeated * count;
    });
  };

  /** The components under some ids, those included. */
  const reach = (ids: string[], throughTemplates = true): Set<string> => {
    const reached = new Set<string>();
    for (let id = ids.pop(); id !== undefined; id = ids.pop()) {
      const component = placed.get(id);
      if (component === undefined || reached.has(id)) continue;
      reached.add(id);
      work.done += 1 + component.references.length;
      for (const { componentId, template } of component.references) if (throughTemplates || template === undefined) ids.push(componentId);
    }
    return reached;
  };

  /** `allowedParents` and `allowedChildren`, for one child in one parent. An empty list allows all, as upstream reads it. */
  const checkPair = (parent: Pick<Placed, 'id' | 'type' | 'table' | 'references'>, child: Placed): void => {
    const wrong = (allowed: readonly string[] | undefined, type: string): boolean => allowed !== undefined && allowed.length > 0 && !allowed.includes(type);
    const code = wrong(child.table?.allowedParents, parent.type) ? 'UNALLOWED_PARENT' : wrong(parent.table?.allowedChildren, child.type) ? 'UNALLOWED_CHILD' : undefined;
    if (code === undefined) return;
    // The standard names the child's own place for the first code, and its place in the parent for the second.
    const here = placeOf(child.id);
    // Only a parent that the message brings has a place in it. Another may have thousands of children to look through.
    const inParent = places.has(parent.id) ? placeOf(parent.id, pointerTo(parent.references.find(({ componentId }) => componentId === child.id)?.way ?? [])) : undefined;
    refuse(code, `Component '${child.id}' (${child.type}) may not be inside '${parent.id}' (${parent.type}).`, child.id, code === 'UNALLOWED_PARENT' ? here ?? inParent : inParent ?? here);
  };

  /**
   * The new sizes of the changed components and of everything above them, from the sizes that are known, or of all
   * components when none are. Every cycle that a message closes goes through a component it brings. Undefined for a
   * cycle that is allowed.
   */
  const measure = (changed: Iterable<string>, config: ValidationConfig, known: ReadonlyMap<string, Size> | undefined): Map<string, Size> | undefined => {
    const { allowCycles, maxDepth } = config;
    if (known === undefined) work.done += placed.size;
    const again = new Set(known === undefined ? placed.keys() : changed);
    // Parents before their children. A longer way up than the cap is refused, so this never goes deep.
    const order: string[] = [];
    const climbing = new Map<string, boolean>();
    const climb = (id: string, depth: number): boolean => {
      const state = climbing.get(id);
      if (state === true && !allowCycles) {
        refuse('RECURSION_LIMIT_EXCEEDED', `Circular reference detected. ${parents.get(id)?.edges.has(id) ? 'Self-reference detected' : 'Circular component reference'}: '${id}' is inside itself.`, id);
      }
      if (state !== undefined) return !state;
      if (depth > maxDepth) refuse('RECURSION_LIMIT_EXCEEDED', tooDeep(id), id);
      climbing.set(id, true);
      for (const [parent] of parentsOf(id)) {
        work.done += TREE_WORK;
        if (!climb(parent, depth + 1)) return false;
      }
      climbing.set(id, false);
      return order.push(id) > 0;
    };
    for (const id of again) if (!climb(id, 0)) return undefined;

    const measured = new Map<string, Size>();
    const sizeOf = (id: string): Size | undefined => measured.get(id) ?? known?.get(id);
    /** Whether there are as many levels below a component as its height says, or more than the cap. */
    const isDeep = (id: string | undefined): boolean => {
      for (let level = 0; level <= maxDepth && id !== undefined; level += 1) id = sizeOf(id)?.below;
      return id !== undefined;
    };
    /** What its children add to a component that did not change itself. */
    const gained = new Map<string, Size>();
    for (const id of order.reverse()) {
      const was = known?.get(id);
      let size = gained.get(id) ?? { height: 0, counts: [] };
      if (was !== undefined && !again.has(id)) {
        work.done += TREE_WORK;
        if (was.height >= size.height) size = { ...size, height: was.height, below: was.below };
        add(size.counts, was.counts, [1, 0]);
      } else {
        const { indexCall, references } = placed.get(id) as Placed;
        size = { height: 0, counts: [indexCall === undefined ? 0 : 1, 1] };
        if (known === undefined) work.done += TREE_WORK * (1 + references.length);
        for (const { componentId, template } of references) {
          const child = sizeOf(componentId) ?? PENDING;
          if (child.height >= size.height) size = { ...size, height: child.height + 1, below: componentId };
          add(size.counts, child.counts, template === undefined ? [1, 0] : [0, 1]);
        }
      }
      measured.set(id, size);
      // All are measured again only when the height may be one that is no longer there. Without anything known it is exact.
      if (size.height > maxDepth) return known === undefined || isDeep(id) ? refuse('RECURSION_LIMIT_EXCEEDED', tooDeep(id), id) : measure([], config, undefined);
      // One row in each list has to fit, whatever the data holds. It keeps the numbers small, whatever multiplies here.
      if (nodesOf(size, 1) > MAX_NODES) tooMany(id);
      // What it draws more than before, or less. Before it arrived it was pending.
      const more = [...size.counts];
      add(more, (was ?? PENDING).counts, [-1, 0]);
      for (const [parent, edge] of parentsOf(id)) {
        const gain = gained.get(parent) ?? { height: 0, counts: [] };
        if (size.height >= gain.height) [gain.height, gain.below] = [size.height + 1, id];
        add(gain.counts, more, edge);
        gained.set(parent, gain);
      }
    }
    // One message may allow less than the messages before it.
    return (known?.get(ROOT)?.height ?? 0) > maxDepth ? measure([], config, undefined) : measured;
  };

  const tooMany = (id: string, path?: string): never => refuse('RECURSION_LIMIT_EXCEEDED', `Expanded component tree limit exceeded: a surface may draw ${MAX_NODES} nodes.`, id, path);

  /** Counts the nodes, with a row for each item of a list. Only a surface that could draw too much is walked. `value` is what will be written at the path `written`. */
  const checkDrawn = (sizeOf: ((id: string) => Size | undefined) | undefined, longest: number, maxDepth: number, path: string, written: readonly string[] = [], value: Json | undefined = data()): void => {
    const root = sizeOf?.(ROOT);
    if (sizeOf !== undefined && (root === undefined || nodesOf(root, longest) <= MAX_NODES)) return;
    let left = MAX_NODES;
    const above = new Set<string>();
    const spend = (nodes: number, id: string): void => {
      left -= nodes;
      if (left < 0) tooMany(id, path);
    };
    const from = (there: Json | undefined, at: number): Scope => (at === written.length ? { there: value, at: -1 } : { there, at });
    const top = from(data(), 0);
    const step = ({ there, at }: Scope, name: string): Scope => {
      work.done += 1;
      return from(memberOf(there, name), at >= 0 && written[at] === name ? at + 1 : -1);
    };
    const rowsIn = ({ there, at }: Scope): number => Math.max(rowsOf(there), at < 0 || isObject(there) ? 0 : lengthFor(written[at] as string));
    /** `times` is how many rows draw it in one place. */
    const draw = (id: string, scope: Scope, times?: number): void => {
      const component = placed.get(id);
      const { counts } = (component === undefined ? PENDING : sizeOf?.(id)) ?? {};
      work.done += 1;
      // Without a template below it, a component draws the same in every row.
      if (component === undefined || counts?.length === 2) return spend((counts?.[1] ?? 1) * (times ?? 1), id);
      if (times !== undefined) {
        for (let row = 0; row < times; row += 1) draw(id, step(scope, String(row)));
        return;
      }
      spend(1, id);
      // A component inside itself is drawn as a fallback.
      if (above.has(id)) return;
      if (above.size > maxDepth) refuse('RECURSION_LIMIT_EXCEEDED', tooDeep(id), id, path);
      above.add(id);
      for (const { componentId, template, list } of component.references) {
        if (template === undefined) {
          draw(componentId, scope);
          continue;
        }
        const at = list && list.segments.reduce(step, list.relative ? scope : top);
        const count = at === undefined ? 0 : rowsIn(at);
        // The renderer keeps a place for a list without rows too, and to look at it takes time.
        if (at === undefined || count === 0) spend(1, id);
        else draw(componentId, at, count);
      }
      above.delete(id);
    };
    draw(ROOT, top);
  };

  /** Every rule about the tree as a whole, with the message in it. The new sizes, if it may stay. */
  const judge = (incoming: readonly Placed[], changed: readonly Placed[], config: ValidationConfig): Map<string, Size> | undefined => {
    for (const component of changed) {
      if (component.id === ROOT) checkPair({ id: 'Surface', type: 'Surface', table: undefined, references: [] }, component);
      for (const [parent] of parentsOf(component.id)) {
        work.done += 1;
        checkPair(placed.get(parent) as Placed, component);
      }
      for (const { componentId } of component.references) {
        const child = placed.get(componentId);
        if (child !== undefined) checkPair(component, child);
      }
    }

    if (!config.allowMissingRoot && !placed.has(ROOT)) refuse('INTEGRITY_ERROR', NO_ROOT, ROOT);
    const [absent] = missing;
    if (!config.allowDanglingReferences && absent !== undefined) {
      // One that this message names, if there is one.
      const names = ({ references }: Placed): Reference[] => references.filter(({ componentId }) => missing.has(componentId));
      const [first] = parentsOf(absent);
      const holder = incoming.find(component => names(component).length > 0) ?? placed.get(first?.[0] ?? '');
      if (holder !== undefined) {
        work.done += holder.references.length;
        const named = names(holder);
        refuse('INTEGRITY_ERROR', dangling(holder.id, named), holder.id, placeOf(holder.id, pointerTo(named[0]?.way ?? [])));
      }
    }

    const measured = measure(changed.map(({ id }) => id), config, sizes);
    const sizeOf = measured && ((id: string): Size | undefined => measured.get(id) ?? sizes?.get(id));
    if (changed.length > 0) checkDrawn(sizeOf, longest, config.maxDepth, '/components');

    // `@index` is the number of a row, so a component that calls it may be reached only through a template.
    if (sizeOf === undefined || sizeOf(ROOT)?.counts[0]) for (const id of reach([ROOT], false)) {
      const call = placed.get(id)?.indexCall;
      if (call !== undefined) refuse('VALIDATION_FAILED', noRow(id), id, placeOf(id, call));
    }

    if (!config.allowOrphanComponents && !config.allowMissingRoot) {
      let lost = loose;
      if (measured === undefined) {
        const reached = reach([ROOT]);
        work.done += placed.size;
        lost = new Set([...placed.keys()].filter(id => !reached.has(id)));
      }
      const id = incoming.find(({ id }) => lost.has(id))?.id ?? lost.values().next().value;
      if (id !== undefined) refuse('INTEGRITY_ERROR', unreachable(id), id);
    }
    return measured;
  };

  return {
    accept(incoming, config) {
      // One message takes the same key out a few times at most, so this need not count the gaps.
      if ((accepts += 1) % MAX_GAPS === 0) {
        work.done += placed.size + parents.size;
        [placed, parents, missing, loose, sent] = [new Map(placed), new Map(parents), new Set(missing), new Set(loose), new Set(sent)];
      }
      places = new Map(incoming.map(({ id }, index) => [id, index]));
      const before = incoming.map(({ id }) => placed.get(id));
      const changed = incoming.filter((component, index) => {
        const was = before[index];
        return was?.table !== component.table || was?.type !== component.type || was.indexCall !== component.indexCall || !sameChildren(was.references, component.references);
      });
      for (const component of changed) put(component.id, component);
      // The others name the same children, but maybe at other places.
      for (const component of incoming) placed.set(component.id, component);
      try {
        const measured = judge(incoming, changed, config);
        if (sizes === undefined || measured === undefined) sizes = measured;
        else for (const [id, size] of measured) sizes.set(id, size);
      } catch (error) {
        incoming.forEach(({ id }, index) => put(id, before[index]));
        throw error;
      }
      // What a message takes out of the tree was in it, and so was what is below. No message can delete it.
      incoming.forEach(({ references }, index) => {
        const kept = new Set(references.map(({ componentId }) => componentId));
        for (const id of reach((before[index]?.references ?? []).flatMap(({ componentId }) => (kept.has(componentId) ? [] : [componentId])))) sent.delete(id);
      });
      for (const { id } of incoming) sent.add(id);
    },

    acceptData(segments, value) {
      // A deletion makes no list longer.
      if (value === undefined || value === null) return;
      // A write past the end of a list does. One that brings no row cannot make the surface draw more.
      const brought = segments.reduce((longest, segment) => Math.max(longest, lengthFor(segment)), longestList(value));
      if (brought === 0) return;
      const longer = Math.max(longest, brought);
      const known = sizes;
      checkDrawn(known && (id => known.get(id)), longer, MAX_NESTING, '/value', segments.map(asKey), value);
      longest = longer;
    },

    unresolved() {
      const reached = reach([ROOT]);
      const holders = new Set([...missing].flatMap(id => [...parentsOf(id)].map(([parent]) => parent)));
      const found = [
        ...(placed.size > 0 && reached.size === 0 ? [{ message: NO_ROOT, componentId: ROOT }] : []),
        ...[...holders].map(id => ({ message: dangling(id, (placed.get(id) as Placed).references.filter(({ componentId }) => missing.has(componentId))), componentId: id })),
        // Without a root nothing is reached, and that was said.
        ...(reached.size === 0 ? [] : [...sent].flatMap(id => (reached.has(id) ? [] : [{ message: unreachable(id), componentId: id }]))),
      ];
      sent.clear();
      return found.slice(0, MAX_WARNINGS);
    },
  };
}
