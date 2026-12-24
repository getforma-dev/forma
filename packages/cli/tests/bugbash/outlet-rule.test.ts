// 3.2.5 bug hunt, round 1, H1.1 and H1.2, documentation. A class on the
// outlet div of a native-router layout is a RENDER-601 on every page, whose fix
// line spoke of NavigationConfig, which the app has. Its fix line now gives the
// rule that forma-server 3.2.0 checks first, as DOC-28 did for the reuse key,
// and recipes/add-layout has it at the layout's page file. recipes/add-page says
// what the server writes in the head of each page, which no document said.

import { describe, expect, it } from 'vitest';
import { catalogueOf } from '../../src/core/compiler.js';
import { recipeText } from '../recipe-code.js';
import { listens, verifyServer } from './r4-verify-app.js';

const MESSAGE = '/_layout: owner outlet must be one declared empty div outside every island subtree';
const OUTLET = '<div data-forma-outlet="main"></div>';

describe("RENDER-601's outlet div", () => {
  const row = { title: 'Native navigation response refused', why: 'why', fix: 'Configure the navigation.' };

  it('the table gives the rule first: the exact div, and where a class goes', () => {
    const fix = catalogueOf(new Map([['RENDER-601', row]]))('RENDER-601', MESSAGE)?.fix ?? '';
    expect(fix).toContain(OUTLET);
    expect(fix).toMatch(/no other attribute, no children and not inside an island; put a class on an element around it\. Configure the navigation\.$/);
    expect(catalogueOf(new Map([['RENDER-601', row]]))('RENDER-601', '/: missing navigation context')?.fix).toBe(row.fix);
  });

  // Through verify full itself (a server that logs the finding), so the lookup is verify's own.
  it.skipIf(process.platform === 'win32')("verify's serve finding looks the fix up with its message", async () => {
    const r = await verifyServer(`console.error(${JSON.stringify(`ERROR forma_server: RENDER-601 ${MESSAGE}`)});\n${listens("res.end('ok');")}`);
    const fix = r.data.diagnostics.find((d) => d.code === 'RENDER-601')?.fix ?? '';
    expect(fix).toContain(OUTLET);
    expect(fix).toContain('put a class on an element around it');
  }, 60_000);

  it('recipes/add-layout gives it where the layout\'s page file is edited', () => {
    const line = recipeText('add-layout').split('\n').find((l) => l.startsWith('- `admin/src/shell/app.tsx`')) ?? '';
    expect(line).toContain(`exactly \`${OUTLET}\``);
    expect(line).toMatch(/no other attribute, no children and not in an island: put a class on an element around it/);
  });
});

it('recipes/add-page says beside the title what the server writes in the head', () => {
  const line = recipeText('add-page').split('\n').find((l) => l.includes('with_title(..)')) ?? '';
  expect(line).toMatch(/The server already writes the charset, the viewport tag for phones and the title, so the page file does not\./);
});
