import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

test('the first drawn text already holds the data', async ({ page }) => {
  const seen = await page.evaluate(() => {
    const { messages, renderSurfaces, stage } = rig;
    const set = stage();
    renderSurfaces(set.processor, set.host);
    set.send(messages.create({ dataModel: { greeting: 'Hello' }, components: [{ id: 'root', component: 'Card', child: 'text' }, { id: 'text', component: 'Text', text: { '@path': '/greeting' } }] }));
    // A text that was drawn first and filled in afterwards would have been written.
    return { counts: set.count(), text: set.host.querySelector('.a2ui-text')?.textContent };
  });
  expect(seen).toEqual({ counts: { created: 4 + 2 + 1 + 2 + 2, removed: 0, moved: 0, texts: 0, attributes: 0 }, text: 'Hello' });
});
