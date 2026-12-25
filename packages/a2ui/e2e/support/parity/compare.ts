// The three comparisons of gate G5, on plain data: what differs, and which rule of docs/design/agent-ui/SSR.md says why.
import { DataModel } from '../../../src/engine/data-model.js';
import type { Json } from '../../../src/engine/json.js';
import { isFields, type Fields } from '../../../tests/conformance/suites.js';
import type { Surface, Taken } from '../../pages/parity.js';
import type { Plain } from '../../pages/plain.js';

/** One place where two trees are not the same. */
export interface Difference {
  readonly at: string;
  readonly component?: string | undefined;
  readonly tag: string;
  /** The name of an attribute, or `#text`, or `#nodes` where other nodes stand there. */
  readonly name: string;
  readonly from: string | null;
  readonly to: string | null;
}

const short = (part: Plain | undefined): string => (part === undefined ? 'nothing' : typeof part === 'string' ? JSON.stringify(part) : 'mark' in part ? `<!--${part.mark}-->` : `<${part.tag}>`);

/** Every place where `to` is another tree than `from`. Where other nodes stand in one, what is in them is not looked at. */
export function differences(from: readonly Plain[], to: readonly Plain[], at = '', component?: string, tag = ''): Difference[] {
  const found: Difference[] = [];
  const kind = (part: Plain): string => (typeof part === 'string' ? '#text' : 'mark' in part ? `<!--${part.mark}-->` : part.tag);
  if (from.map(kind).join() !== to.map(kind).join()) return [{ at, component, tag, name: '#nodes', from: from.map(short).join(''), to: to.map(short).join('') }];
  for (const [index, one] of from.entries()) {
    const other = to[index] as Plain;
    if (typeof one === 'string' || typeof other === 'string') {
      if (one !== other) found.push({ at, component, tag, name: '#text', from: String(one), to: String(other) });
    } else if ('tag' in one && 'tag' in other) {
      const id = one.attributes['data-a2ui-id'] ?? component;
      const here = `${at}/${one.tag}[${index}]`;
      for (const name of new Set([...Object.keys(one.attributes), ...Object.keys(other.attributes)])) {
        const [before = null, after = null] = [one.attributes[name], other.attributes[name]];
        if (before !== after) found.push({ at: here, component: id, tag: one.tag, name, from: before, to: after });
      }
      found.push(...differences(one.children, other.children, here, id, one.tag));
    }
  }
  return found;
}

/** The components of a surface, by id. */
export function componentsOf({ messages }: Surface): Map<string, Fields> {
  const all = messages.flatMap(({ createSurface, updateComponents }) => [createSurface, updateComponents].flatMap(body => ((body as Fields | undefined)?.components ?? []) as Fields[]));
  return new Map(all.map(each => [String(each.id), each]));
}

/** JSON as one text, whatever the order of the members. */
const sorted = (value: unknown): string => JSON.stringify(value, (_, each: unknown) => (isFields(each) ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1))) : each));

/** The data that the messages of one surface make. */
export function dataOf(messages: Surface['messages']): unknown {
  const data = new DataModel();
  for (const { createSurface, updateDataModel } of messages) {
    if (isFields(createSurface) && createSurface.dataModel !== undefined) data.set('/', createSurface.dataModel as Json);
    if (isFields(updateDataModel)) data.set(String(updateDataModel.path ?? '/'), (updateDataModel.value ?? null) as Json);
  }
  return data.get('/') ?? {};
}

/** Empty when the paint beside the HTML is the surface that the server was given: the same components, and the same data. */
export function unlikePaint(...both: readonly [sent: Surface['messages'], paint: Surface['messages']]): string {
  const [sent, paint] = both.map(messages => sorted({ components: [...componentsOf({ id: '', messages }).values()].map(sorted).sort(), data: dataOf(messages) }));
  return sent === paint ? '' : `${sent}\n${paint}`;
}

/** What one surface was in the three comparisons. */
export interface Compared {
  readonly surface: Surface;
  /** Why the server wrote none. Then the rest is empty. */
  readonly refused?: string | undefined;
  /** What the paint beside the HTML has otherwise than the surface that the server was given. */
  readonly paint: string;
  /** 1. The server's HTML as the parser reads it, against what the page describes. */
  readonly html: readonly Difference[];
  /** 2. What the takeover did. */
  readonly taken: Taken;
  /** 3. The page a moment later, against a page that only mounted, and what a screen reader is told there. */
  readonly after: readonly Difference[];
  readonly told: readonly (readonly [served: string, mounted: string])[];
  /** Whether a reader is told the same words with other spaces: `SPACE_BESIDE_A_MARK`. */
  readonly spaced: boolean;
  /** Whether a picture that is not there stands for its description: `WORDS_OF_A_PICTURE`. */
  readonly pictured: boolean;
}
