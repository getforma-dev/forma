// What gate G5 says is wrong with a surface, a smaller surface with the same fault, and faults that are put in on
// purpose, to see that each of the three comparisons finds them.
import { isFields, type Fields } from '../../../tests/conformance/suites.js';
import type { Surface, Taken, Write } from '../../pages/parity.js';
import { isBox, type Box, type Plain } from '../../pages/plain.js';
import { componentsOf, dataOf, type Compared, type Difference } from './compare.js';
import { IN_ANOTHER_SCRIPT, ruleFor, type Rule } from './rules.js';

/** A place that differs, as the write that would make it the same. */
const asWrite = ({ component, tag, name, from, to }: Difference): Write => ({ ...(component !== undefined && { component }), tag, class: '', kind: name === '#text' ? 'text' : name === '#nodes' ? 'made' : 'attribute', name, from, to });

export interface Judged { readonly html: string[]; readonly taken: string[]; readonly after: string[] }

function unexplained(surface: Surface, writes: readonly Write[], rules?: readonly Rule[]): string[] {
  const components = componentsOf(surface);
  return writes.filter(write => ruleFor(write, components.get(write.component ?? ''), writes, rules) === undefined)
    .map(({ component, tag, kind, name, from, to }) => `${component ?? 'the frame'}: ${kind} ${name} of <${tag}>, ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
}

/**
 * 1. What is wrong in the HTML. What the page writes later is no reason here: the page describes none of that yet. And no
 * other comparison sees an attribute that core does not compare and the page then puts right.
 */
export const wrongInHtml = (surface: Surface, html: readonly Difference[]): string[] => unexplained(surface, html.map(asWrite), [IN_ANOTHER_SCRIPT]);

/** 2. What is wrong in the takeover. */
export const wrongInTakeover = (surface: Surface, { refusal, writes }: Taken): string[] => [...(refusal === undefined ? [] : [`refused: ${refusal}`]), ...unexplained(surface, writes)];

/** What no rule explains, by comparison. */
export const judge = ({ surface, paint, html, taken, after, told }: Compared): Judged => ({
  html: [...(paint === '' ? [] : [`another paint: ${paint}`]), ...wrongInHtml(surface, html)],
  taken: wrongInTakeover(surface, taken),
  after: [...after.map(({ at, name, from, to }) => `${at} ${name}: ${JSON.stringify(from)}, and mounted ${JSON.stringify(to)}`), ...told.map(([one, other]) => `a reader says ${JSON.stringify(one)}, and mounted ${JSON.stringify(other)}`)],
});

/** Every value that is one step smaller: without one member or entry, with a text of one letter, or with what a component holds in its place. */
function* smaller(value: unknown, held: (id: string) => readonly string[] = () => []): Generator<unknown> {
  if (typeof value === 'string') {
    yield* held(value);
    if (value.length > 1) yield 'a';
  } else if (Array.isArray(value)) for (const [at, each] of value.entries()) {
    yield value.toSpliced(at, 1);
    for (const less of smaller(each, held)) yield value.with(at, less);
  } else if (isFields(value)) for (const [name, each] of Object.entries(value)) {
    const { [name]: _, ...rest } = value;
    yield rest;
    for (const less of smaller(each, held)) yield { ...value, [name]: less };
  }
}

/** Every text in a value: among them are the ids of what a component holds. */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];
}

/** The components that the root still leads to: a server takes no other. */
function reachable(components: readonly Fields[]): Fields[] {
  const byId = new Map(components.map(each => [String(each.id), each]));
  const found = new Set<Fields>();
  const visit = (id: string): void => {
    const each = byId.get(id);
    if (each === undefined || found.has(each)) return;
    found.add(each);
    textsIn(each).forEach(visit);
  };
  visit('root');
  return [...found];
}

/**
 * The smallest surface that was found to have a fault as `surface` has. `firstFaulty` gives the first of the surfaces
 * that has one, and is asked about many at once. What the server refuses has none.
 */
export async function shrink(surface: Surface, firstFaulty: (candidates: readonly Surface[]) => Promise<Surface | undefined>): Promise<Surface> {
  const catalogId = surface.messages.map(({ createSurface }) => (createSurface as Fields | undefined)?.catalogId).find(id => id !== undefined);
  let round = 0;
  const made = (components: readonly Fields[], dataModel: unknown): Surface => {
    const id = `smaller-${round += 1}`;
    return { id, messages: [{ version: '1.0', createSurface: { surfaceId: id, catalogId, components: reachable(components), dataModel } }] };
  };
  let now = made([...componentsOf(surface).values()], dataOf(surface.messages));
  for (;;) {
    const components = [...componentsOf(now).values()];
    const data = dataOf(now.messages);
    const held = (id: string): string[] => components.filter(each => each.id === id).flatMap(({ id: own, ...rest }) => textsIn(rest).filter(text => text !== own && components.some(each => each.id === text)));
    const candidates: Surface[] = [];
    for (const each of components) if (each.id !== 'root') candidates.push(made([{ ...each, id: 'root' }, ...components.filter(({ id }) => id !== 'root' && id !== each.id)], data));
    for (const less of smaller(data)) candidates.push(made(components, less));
    for (const [at, { id, component, ...settings }] of components.entries()) for (const less of smaller(settings, held)) candidates.push(made(components.with(at, { id, component, ...(less as Fields) }), data));
    const size = (each: Surface): number => JSON.stringify(each.messages).length;
    const next = await firstFaulty(candidates.filter(each => size(each) < size(now)).sort((one, other) => size(one) - size(other)));
    if (next === undefined) return now;
    now = next;
  }
}

/** One thing changed in a tree. */
export interface Fault { readonly kind: string; readonly tree: Plain[] }

const every = (tree: Plain[]): Box[] => tree.flatMap(part => (isBox(part) ? [part, ...every(part.children)] : []));

/**
 * Trees with one fault each, for each kind the first `most` places that can have it, spread over the tree: an attribute
 * more, less or other, a text, a marker, an order, a key, a node more or less.
 */
export function spoiled(tree: readonly Plain[], most: number): Fault[] {
  const count = every(tree as Plain[]).length;
  const found: Fault[] = [];
  const put = (kind: string, change: (box: Box) => boolean): void => {
    let left = most;
    for (let at = 0; at < count && left > 0; at += 1) {
      const copy = structuredClone(tree) as Plain[];
      if (!change(every(copy)[(at * 7) % count] as Box)) continue;
      // Of a number of boxes that 7 divides, some are never asked: there are others.
      found.push({ kind, tree: copy });
      left -= 1;
    }
  };
  const own = ({ attributes }: Box): string[] => Object.keys(attributes).filter(name => !['data-forma-key', 'data-a2ui-id'].includes(name));
  const change = (children: Plain[], is: (part: Plain) => boolean, to: (part: Plain) => Plain[]): boolean => {
    const at = children.findIndex(is);
    if (at < 0) return false;
    children.splice(at, 1, ...to(children[at] as Plain));
    return true;
  };
  const isText = (part: Plain): part is string => typeof part === 'string';
  const isMark = (part: Plain): boolean => typeof part === 'object' && 'mark' in part;
  put('an attribute more', ({ attributes }) => { attributes['data-more'] = '1'; return true; });
  put('an attribute less', box => { const [name] = own(box); if (name === undefined) return false; delete box.attributes[name]; return true; });
  put('another attribute', box => { const [name] = own(box); if (name === undefined) return false; box.attributes[name] += 'x'; return true; });
  put('another component', ({ attributes }) => { if (attributes['data-a2ui-id'] === undefined) return false; attributes['data-a2ui-id'] += 'x'; return true; });
  put('another key', ({ attributes }) => { if (attributes['data-forma-key'] === undefined) return false; attributes['data-forma-key'] += 'x'; return true; });
  put('no key', ({ attributes }) => { const had = 'data-forma-key' in attributes; delete attributes['data-forma-key']; return had; });
  put('another text', ({ children }) => change(children, isText, text => [`${text as string}x`]));
  put('a text less', ({ children }) => change(children, part => isText(part) && part !== '\u200b', () => []));
  put('a marker less', ({ children }) => change(children, isMark, () => []));
  put('another marker', ({ children }) => change(children, isMark, () => [{ mark: 'f:x0' }]));
  put('a node more', ({ children }) => change(children, isBox, box => [box, structuredClone(box)]));
  put('a node less', ({ children }) => change(children, isBox, () => []));
  put('another order', ({ children }) => {
    const [one, other] = children.flatMap((part, at) => (isBox(part) ? [at] : []));
    if (one === undefined || other === undefined || JSON.stringify(children[one]) === JSON.stringify(children[other])) return false;
    [children[one], children[other]] = [children[other] as Plain, children[one] as Plain];
    return true;
  });
  return found;
}

/** What a server could put on the element of a component that core does not compare. */
const MORE: Readonly<Record<string, string>> = { 'aria-hidden': 'true', inert: '', 'aria-describedby': 'nowhere', 'aria-labelledby': 'nowhere', 'aria-description': 'More', role: 'none', lang: 'xx' };

/** Gives to `each` the tree with one attribute less, other or more, for every attribute of every element. It is the same tree each time, and whole again in the end. */
export function withEachAttribute(tree: readonly Plain[], each: (kind: string, tree: readonly Plain[]) => void): void {
  const copy = structuredClone(tree) as Plain[];
  for (const { attributes } of every(copy)) {
    const id = attributes['data-a2ui-id'] ?? '';
    const put = (kind: string, name: string, value: string | undefined): void => {
      const own = attributes[name];
      if (value === undefined) delete attributes[name];
      else attributes[name] = value;
      each(`${kind} ${name} ${id}`, copy);
      if (own === undefined) delete attributes[name];
      else attributes[name] = own;
    };
    for (const [name, value] of Object.entries(attributes)) {
      put('no', name, undefined);
      put('another', name, `${value} x`);
    }
    if (id !== '') for (const [name, value] of Object.entries(MORE)) if (!(name in attributes)) put('one more:', name, value);
  }
}
