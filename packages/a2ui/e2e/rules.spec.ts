// What an agent may send at any moment, and what the DOM may be asked to do about it (fixtures/rules.json).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Counts, Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;

interface Case { name: string; data?: [string, unknown][]; components?: Record<string, unknown>[]; shows: Record<string, unknown>; dom: Partial<Counts> }
const { surface, alive, cases } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/rules.json'), 'utf8')) as { surface: Record<string, unknown>; alive: { path: string; value: string }; cases: Case[] };
const NOTHING: Counts = { created: 0, removed: 0, moved: 0, texts: 0, attributes: 0 };

for (const { name, data = [], components = [], shows, dom } of cases) {
  test(name, async ({ page }) => {
    const outcome = await page.evaluate(({ surface, alive, data, components }) => {
      const { messages, describeView } = rig;
      const set = rig.draw(surface);
      for (const [path, value] of data) set.send(messages.data(path, value));
      if (components.length > 0) set.send(messages.components(components));
      const dom = set.count();
      // Throws when the page and the renderer disagree.
      describeView(set.view);
      const cells = (row: Element): string => [...row.children].map(cell => cell.textContent).join('|');
      const shows = {
        rows: set.findAll('.summary tr').map(cells), caption: set.host.querySelector('caption')?.textContent, releases: set.findAll('[data-a2ui-id=release]').map(row => row.textContent),
        order: set.findAll('[data-a2ui-id=main] [data-a2ui-id]').map(element => element.dataset.a2uiId).filter(id => !id!.startsWith('release_') && id !== 'release'),
      };
      set.send(messages.data(alive.path, alive.value));
      return { dom, shows, alive: set.find('[data-a2ui-id=heading]').textContent, after: set.count(), reports: set.codes(), errors: rig.errors };
    }, { surface, alive, data, components });
    expect(outcome.dom).toEqual({ ...NOTHING, ...dom });
    expect(outcome.shows).toMatchObject(shows);
    expect([outcome.alive, outcome.after]).toEqual([alive.value, { ...NOTHING, texts: 1 }]);
    expect([outcome.reports, outcome.errors]).toEqual([[], []]);
  });
}
