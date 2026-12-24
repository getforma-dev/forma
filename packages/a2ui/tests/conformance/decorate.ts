// A message as a newer 1.x peer would send it, and as a broken one would. Where PROFILE.md ("Validation, rule by rule"
// and "Metadata and extensions") says a thing is survived, the decorated message has to do what the plain one does.
// Where it, or BRIDGE.md section 6, says a thing is refused, it has to be refused. The places are written out here and
// not read from our own tables, which are what is being tested.
import { isFields, type Fields } from './suites.js';

/** An unknown key on the envelope and one in the body of the operation. */
export const UNKNOWN_PROPERTIES = ['futureEnvelopeMember', 'futureMember'] as const;
/** An extension nobody knows, and a later version of one of Forma's own. */
const EXTENSIONS = { future_vendor: { note: 'nobody reads this' }, dev_getforma_key: { version: 2, key: 'x' } };
const FUTURE = { deleteSurface: { surfaceId: 'nobody reads this' } };

export const operationOf = (message: unknown): string => Object.keys(message as Fields).find(key => key !== 'version') ?? '';
const bodyOf = (message: unknown): Fields => (message as Fields)[operationOf(message)] as Fields;
const withBody = (message: unknown, body: Fields): Fields => ({ ...(message as Fields), [operationOf(message)]: body });
const components = (body: Fields): Fields[] => (Array.isArray(body.components) ? (body.components as Fields[]) : []);

/** A message of a kind this version does not know, for the surface of the one beside it. */
export const unknownKind = (beside: unknown): Fields => ({ version: '1.0', futureSurfaceOperation: { surfaceId: bodyOf(beside).surfaceId, ...FUTURE } });

const extended = (metadata: unknown): Fields => {
  const known = isFields(metadata) ? metadata : {};
  return { ...known, extensions: { ...(known.extensions as Fields | undefined), ...EXTENSIONS } };
};

/** The older bare `metadata` of a component is read as `@metadata`, so where one is there it is the one that grows. */
function extendComponent(component: Fields): Fields {
  const key = !('@metadata' in component) && isFields(component.metadata) && 'extensions' in component.metadata ? 'metadata' : '@metadata';
  return { ...component, [key]: extended(component[key]) };
}

/** With extensions on the surface and on every component, and with unknown properties if `properties` says so. */
export function decorate(message: unknown, { properties }: { properties: boolean }): Fields {
  const body = { ...bodyOf(message) };
  if (operationOf(message) === 'createSurface') body.metadata = extended(body.metadata);
  if (Array.isArray(body.components)) body.components = components(body).map(extendComponent);
  if (properties) body.futureMember = FUTURE;
  return { ...withBody(message, body), ...(properties && { futureEnvelopeMember: FUTURE }) };
}

/** What no settings of a Forma page let through, by what says so. */
export function alwaysRefused(message: unknown): Record<string, Fields> {
  const body = bodyOf(message);
  const [first, ...rest] = components(body);
  const sibling = (metadata: unknown): Fields => ({ ...extended(metadata), futureMember: FUTURE });
  return {
    'a newer version (BRIDGE.md 6)': { ...(message as Fields), version: '1.1' },
    ...(operationOf(message) === 'createSurface' && { 'a key beside extensions in metadata (PROFILE.md)': withBody(message, { ...body, metadata: sibling(body.metadata) }) }),
    ...(first && { 'a key beside extensions in @metadata (PROFILE.md)': withBody(message, { ...body, components: [{ ...first, '@metadata': sibling(first['@metadata']) }, ...rest] }) }),
  };
}

/** Refused where components must be known: the catalog does not give a component this setting. */
export function unknownSetting(message: unknown): Fields | undefined {
  const body = bodyOf(message);
  const [first, ...rest] = components(body);
  return first && withBody(message, { ...body, components: [{ ...first, futureSetting: FUTURE }, ...rest] });
}

/** A snapshot without the planted extensions, and without the places that only they made. */
export function undecorated(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(undecorated);
  if (!isFields(value)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, member]) => {
    if (key !== 'metadata' && key !== '@metadata') return [[key, undecorated(member)]];
    const { extensions = {}, ...others } = (member ?? {}) as { extensions?: Fields };
    const kept = Object.entries(extensions).filter(([name]) => !Object.hasOwn(EXTENSIONS, name));
    const left = { ...others, ...(kept.length > 0 && { extensions: Object.fromEntries(kept) }) };
    return Object.keys(left).length > 0 ? [[key, left]] : [];
  }));
}

export const PLANTED = Object.keys(EXTENSIONS);
