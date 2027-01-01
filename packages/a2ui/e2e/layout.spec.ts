// Row, Column, List and Card around what a person is doing.
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

type Body = Record<string, unknown>;
const text = (id: string): Body => ({ id, component: 'Text', text: id });
const NOTE = { id: 'note', component: 'Entry', label: 'Note', value: { '@path': '/note' } };
const CASES: Record<string, [before: Body, after: Body]> = {
  Row: [{ children: ['a', 'note'] }, { children: ['note', 'b', 'a'], justify: 'spaceBetween', align: 'center', weight: 2 }],
  Column: [{ children: ['a', 'note'] }, { children: ['note', 'b', 'a'], justify: 'end', align: 'start', weight: 2 }],
  List: [{ children: ['a', 'note'] }, { children: ['note', 'b', 'a'], direction: 'horizontal', align: 'end', weight: 2 }],
  Card: [{ child: 'note' }, { child: 'note', weight: 2 }],
};

for (const [component, [before, after]] of Object.entries(CASES)) test(`an update of a ${component} while a person types in it changes what it says and leaves them there`, async ({ page }) => {
  await page.evaluate(components => { globalThis.stage = rig.draw({ catalogId: rig.controls.id, components }); }, [{ id: 'root', component, ...before }, text('a'), text('b'), NOTE]);
  await page.getByLabel('Note').click();
  await page.keyboard.type('half a wo');
  await page.evaluate(root => {
    globalThis.stage.count();
    globalThis.stage.send(rig.messages.components([root]), rig.messages.data('/note', 'from the agent'));
  }, { id: 'root', component, ...after });
  await page.keyboard.type('rd');
  const { children, child: _, weight, ...settings } = after;
  expect(await page.evaluate(() => {
    const { stage } = globalThis;
    rig.describeView(stage.view);
    const root = stage.find('[data-a2ui-id=root]');
    const { a2uiId: _, ...said } = root.dataset;
    return [(document.activeElement as HTMLInputElement).value, stage.surface.dataModel.get('/note'), said, root.style.flexGrow, [...root.children].map(each => (each as HTMLElement).dataset.a2uiId), stage.count().removed];
  })).toEqual(['half a word', 'half a word', settings, String(weight), children ?? ['note'], 0]);
});
