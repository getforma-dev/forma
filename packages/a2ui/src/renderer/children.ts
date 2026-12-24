// Which components stand in a child position: the one a property names, a list of ids, or a template over a list in the data.
import { isObject } from '../engine/json.js';
import { MAX_NODES } from '../engine/limits.js';
import { resolvePath } from '../engine/pointer.js';
import type { Held, References, View } from './kernel.js';
import { tracked } from './tracked.js';

/** One component for each row of the list at `path`. */
interface Template {
  readonly componentId: string;
  readonly path: string;
  readonly rows: number;
}

/** `now` is what names the child, or the children, as the component was sent. */
export function childOf({ scope }: Held, now: () => unknown): References {
  return () => {
    const id = now();
    return typeof id === 'string' ? [{ id, scope, suffix: '' }] : [];
  };
}

export function childrenOf(view: View, instance: Held, now: () => unknown): References {
  const { scope } = instance;
  // A change inside a row does not change which rows there are.
  const list = tracked<readonly unknown[] | Template>(view, instance, read => {
    const value = now();
    if (Array.isArray(value)) return value;
    if (!isObject(value) || typeof value.componentId !== 'string' || typeof value.path !== 'string') return [];
    const path = resolvePath(value.path, scope.path);
    const rows = read(path);
    return { componentId: value.componentId, path, rows: Array.isArray(rows) ? Math.min(rows.length, MAX_NODES) : 0 };
  }, sameList);

  const references = (most: number) => {
    const value = list() ?? [];
    if ('componentId' in value) {
      const base = value.path === '/' ? '' : value.path;
      // The row's place in the data is in its key, so a template that points at another list makes other rows.
      return Array.from({ length: Math.min(value.rows, most) }, (_, index) => ({ id: value.componentId, scope: { path: `${base}/${index}`, index }, suffix: `:${base}/${index}` }));
    }
    const seen = new Map<string, number>();
    return value.slice(0, most).flatMap(id => {
      if (typeof id !== 'string') return [];
      const earlier = seen.get(id) ?? 0;
      seen.set(id, earlier + 1);
      return [{ id, scope, suffix: earlier > 0 ? `#${earlier}` : '' }];
    });
  };
  return Object.assign(references, { release: list.release });
}

/** A property keeps its value while its JSON does, so a list of ids is the same only if it is that very list. */
function sameList(before: readonly unknown[] | Template | undefined, now: readonly unknown[] | Template | undefined): boolean {
  if (before === undefined || now === undefined || !('componentId' in before) || !('componentId' in now)) return before === now;
  return before.componentId === now.componentId && before.path === now.path && before.rows === now.rows;
}
