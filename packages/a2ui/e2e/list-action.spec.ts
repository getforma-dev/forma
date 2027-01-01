// A press in a row of a list tells the agent about that row.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

const HINT = { '@metadata': { extensions: { dev_getforma_key: { version: 1, path: 'id' } } } };

test('an action from row 3 carries the data of row 3', async ({ page }) => {
  for (const extra of [{}, HINT]) {
    const last = await page.evaluate(async extra => {
      const rows = Array.from({ length: 5 }, (_, n) => ({ id: `order_${n + 1}`, total: n * 10 }));
      globalThis.stage = rig.draw({ dataModel: { rows, who: 'Ada' }, components: [
        { id: 'root', component: 'List', children: { path: '/rows', componentId: 'row' }, ...extra }, { id: 'row', component: 'Row', children: ['name', 'open'] }, { id: 'name', component: 'Text', text: { '@path': 'id' } },
        { id: 'open', component: 'Button', child: 'label', action: { event: { name: 'open_order', context: { id: { '@path': 'id' }, total: { '@path': 'total' }, who: { '@path': '/who' }, row: { '@call': '@index' } } } } }, { id: 'label', component: 'Text', text: 'Open' }] });
      return rows;
    }, extra);
    const press = async (): Promise<unknown> => {
      await page.locator('main').last().getByRole('button', { name: 'Open' }).nth(2).click();
      return page.evaluate(() => { const { name, sourceComponentId, context } = globalThis.stage.actions.at(-1)!; return [globalThis.stage.actions.length, name, sourceComponentId, context]; });
    };
    expect(await press()).toEqual([1, 'open_order', 'open', { id: 'order_3', total: 20, who: 'Ada', row: 2 }]);
    // Another order is in the third row now, whether or not the row moved.
    await page.evaluate(rows => globalThis.stage.send(rig.messages.data('/rows', rows)), [...last].reverse().slice(1));
    expect(await press()).toEqual([2, 'open_order', 'open', { id: 'order_2', total: 10, who: 'Ada', row: 2 }]);
  }
});
