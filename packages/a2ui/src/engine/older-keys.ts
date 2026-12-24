// The names that early drafts of 1.0 gave the envelope of a component, without "@". Upstream still reads them while agents change over, and nothing past this file knows them.
import { describes, type CheckScope } from './check.js';
import { isObject, own } from './json.js';

/** `catalogId` comes first: the default catalog reads it, and it says which catalog reads the others. */
const OLDER = ['catalogId', 'metadata', 'accessibility', 'checks'];

/**
 * Gives the older names in a message their "@", in place. A name that the component's own catalog has a setting of is
 * that setting, and stays. So does one beside its new form, and `checkMessage` then refuses it.
 */
export function readOlderKeys(message: unknown, { catalog, surface }: CheckScope): void {
  if (!isObject(message)) return;
  const { createSurface, updateComponents } = message;
  const body = createSurface ?? updateComponents;
  if (!isObject(body) || !Array.isArray(body.components)) return;
  // For a surface that is not there nothing is known, and the message is refused.
  const from = body === createSurface ? body : surface(body.surfaceId as string);
  if (from === undefined) return;
  for (const component of body.components as unknown[]) {
    if (!isObject(component)) continue;
    for (const name of OLDER) {
      if (!Object.hasOwn(component, name) || Object.hasOwn(component, `@${name}`)) continue;
      const { component: type, '@catalogId': named = from.catalogId } = component;
      const entry = typeof type === 'string' ? own(catalog(named as string)?.components ?? {}, type) : undefined;
      if (entry !== undefined && describes(entry.table, name)) continue;
      component[`@${name}`] = component[name];
      delete component[name];
    }
  }
}
