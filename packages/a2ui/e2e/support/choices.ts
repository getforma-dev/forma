// What the tests of the Basic Catalog's controls do again and again: draw, send, press, and read the data.
import type { Page } from '@playwright/test';
import type { Rig } from '../pages/rig.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']>; var written: unknown[] }

export type Body = Record<string, unknown>;
export const at = (path: string): Body => ({ '@path': path });
export const text = (id: string, value: unknown): Body => ({ id, component: 'Text', text: value });

/** Draws with the Basic Catalog, and leaves the stage for the steps of the test. */
export const draw = (page: Page, components: Body[], dataModel: Body = {}): Promise<void> =>
  page.evaluate(body => { globalThis.stage = rig.draw({ catalogId: rig.basicCatalog.id, ...body }); }, { components, dataModel });
export const data = (page: Page, path: string, value: unknown): Promise<void> => page.evaluate(([path, value]) => globalThis.stage.send(rig.messages.data(path, value)), [path, value] as const);
export const send = (page: Page, ...components: Body[]): Promise<void> => page.evaluate(components => globalThis.stage.send(rig.messages.components(components)), components);
export const model = (page: Page): Promise<unknown> => page.evaluate(() => globalThis.stage.surface.dataModel.get('/'));
export const reports = (page: Page): Promise<string[]> => page.evaluate(() => globalThis.stage.codes());
/** The name and the context of each action that left. */
export const sent = (page: Page): Promise<unknown[]> => page.evaluate(() => globalThis.stage.actions.map(({ name, context }) => [name, context]));

/** Notes each write to a path from here on, also one that changes nothing. `written` gives them, and starts anew. */
export const watch = (page: Page, path: string): Promise<void> => page.evaluate(path => {
  globalThis.written = [];
  const { dataModel } = globalThis.stage.surface;
  const set = dataModel.set.bind(dataModel);
  dataModel.set = (target, value) => {
    if (target === path) globalThis.written.push(structuredClone(value));
    set(target, value);
  };
}, path);
export const written = (page: Page): Promise<unknown[]> => page.evaluate(() => globalThis.written.splice(0));

export interface Spoken { role: string; name: string; description: string; value: unknown; states: Record<string, unknown> }

/** What a screen reader is told of the one thing that has this role and this name. */
export async function spoken(page: Page, role: string, name: string): Promise<Spoken> {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  const found = nodes.filter(node => !node.ignored && node.role?.value === role && node.name?.value === name);
  if (found.length !== 1) throw new Error(`${found.length} of role ${role} are named "${name}": ${JSON.stringify(nodes.filter(node => !node.ignored).map(node => [node.role?.value, node.name?.value]))}`);
  const { description, value, properties = [] } = found[0]!;
  return { role, name, description: String(description?.value ?? ''), value: value?.value, states: Object.fromEntries(properties.map(({ name, value }) => [name, value.value])) };
}
