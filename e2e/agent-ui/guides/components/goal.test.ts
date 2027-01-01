// The component of docs/agent-ui/components.md, drawn as the guide says that a person sees it. The guide's own words
// are read from it, so a sentence that changes there fails here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface, type TestScreen } from '@getforma/a2ui/testing';
import { catalog } from './src/catalogs/club/generated/page.js';

const GUIDE = readFileSync(resolve(__dirname, '../../../../docs/agent-ui/components.md'), 'utf8').replaceAll(/\s+/g, ' ');
/** The guide says it, so a test may look for it. */
const says = (words: string): string => { expect(GUIDE, `the guide says: ${words}`).toContain(words); return words; };

let screen: TestScreen | undefined;
afterEach(() => screen?.dispose());

const GIVE = { event: { name: 'give', context: { amount: { '@path': '/gift' } } } };

it('the goal that an agent writes is its label, a bar that is a quarter full, and one line', async () => {
  // The component as the guide writes it, letter for letter.
  const [, written] = /\+ \.component\("roof", "Goal", json!\((.+?)\)\)\?/.exec(GUIDE)!;
  const settings = JSON.parse(written!.replaceAll(/(^|\s)\+ /g, ' ').replace(/,\s*\+?\s*\}$/, '}'));
  screen = await drawSurface([catalog, basicCatalog], { components: [{ ...settings, id: 'root', component: 'Goal' }] });
  const goal = screen.element('root');
  says('a person sees **A new roof**, and under it `1250 of 5000 euros`');
  expect([goal.querySelector('strong')!.textContent, goal.querySelector('p')!.textContent]).toEqual(['A new roof', '1250 of 5000 euros']);
  // What the section on worked-out values adds: the bar, of a hundred parts, which is read out with the name of the goal.
  says('a bar that is a quarter full');
  says('The bar is a `progress`, the element of HTML for how far something is');
  const bar = goal.querySelector('progress')!;
  expect([bar.getAttribute('max'), bar.getAttribute('value'), bar.getAttribute('aria-label')]).toEqual(['100', '25', 'A new roof']);
  // Without `give` there is no field and no button.
  expect(goal.querySelector('button, input')).toBeNull();
});

it('what a person types is written to the data, and the press brings it to the agent', async () => {
  screen = await drawSurface([catalog, basicCatalog], {
    components: [{ id: 'root', component: 'Goal', label: 'A new roof', raised: { '@path': '/raised' }, target: 5000, amount: { '@path': '/gift' }, give: GIVE }],
    dataModel: { raised: 1250 },
  });
  const goal = screen.element('root');
  const field = goal.querySelector('input')!;
  says('A person types `20` and presses **Give**');
  field.value = '20';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  expect(screen.data('/gift')).toBe(20);
  goal.querySelector('button')!.click();
  says('the agent gets the event `give` with `{ "amount": 20 }`');
  expect(screen.actions()).toMatchObject([{ name: 'give', sourceComponentId: 'root', context: { amount: 20 } }]);
  // The bar follows the data.
  await screen.write('/raised', 2500);
  expect([goal.querySelector('progress')!.getAttribute('value'), goal.querySelector('p')!.textContent]).toEqual(['50', '2500 of 5000 euros']);
  // More than was needed fills the bar, and no more.
  await screen.write('/raised', 9000);
  expect(goal.querySelector('progress')!.getAttribute('value')).toBe('100');
  // A label that the agent gives the component goes to the element that a person uses.
  expect(field.hasAttribute('data-control')).toBe(true);
});

it('a rule gives the step of the field for each unit, and a child stands under the button', async () => {
  says('the arrows of the field move by 5');
  says('the line ends in `hours`, and the field moves by 1');
  const goal = (unit?: string) => ({ component: 'Goal', label: 'Paint the fence', raised: 12, target: 40, ...(unit && { unit }), amount: { '@path': '/gift' }, give: GIVE });
  screen = await drawSurface([catalog, basicCatalog], {
    components: [
      { id: 'root', ...goal(), note: 'thanks' },
      { id: 'thanks', component: 'Text', '@catalogId': basicCatalog.id, text: 'Thank you, Ada.' },
    ],
  });
  expect([screen.element('root').querySelector('input')!.step, screen.element('root').querySelector('p')!.textContent]).toEqual(['5', '12 of 40 euros']);
  const parts = [...screen.element('root').children].map(part => part.tagName === 'SPAN' || part.matches('[data-a2ui-id]') ? part.textContent : part.tagName);
  expect(parts.slice(-2)).toEqual(['P', 'Thank you, Ada.']);
  screen.dispose();
  screen = await drawSurface([catalog, basicCatalog], { components: [{ id: 'root', ...goal('hours') }] });
  expect([screen.element('root').querySelector('input')!.step, screen.element('root').querySelector('p')!.textContent]).toEqual(['1', '12 of 40 hours']);
});

it('the gifts are a list: a row that changes keeps its element, one more row comes first, and there may be none', async () => {
  const gifts = [{ id: 'g2', name: 'Ben', amount: 20 }, { id: 'g1', name: 'Ada', amount: 50 }];
  screen = await drawSurface([catalog, basicCatalog], {
    components: [{ id: 'root', component: 'Goal', label: 'A new roof', raised: 70, target: 5000, gifts: { '@path': '/gifts' } }],
    dataModel: { gifts },
  });
  const rows = (): HTMLElement[] => [...screen!.element('root').querySelectorAll('li')];
  const texts = (): (string | null)[] => rows().map(row => row.textContent);
  says('Under the line a person sees `Ben: 20 euros`, and then `Ada: 50 euros`.');
  expect(texts()).toEqual(['Ben: 20 euros', 'Ada: 50 euros']);
  const [ben, ada] = rows();
  says('They then follow the data when the agent changes it, and the row itself stays.');
  await screen.write('/gifts/0/amount', 25);
  expect([texts(), rows()[0] === ben, rows()[1] === ada]).toEqual([['Ben: 25 euros', 'Ada: 50 euros'], true, true]);
  await screen.write('/gifts', [{ id: 'g3', name: 'Cem', amount: 5 }, { ...gifts[0], amount: 30 }, gifts[1]]);
  expect([texts(), rows()[1] === ben, rows()[2] === ada]).toEqual([['Cem: 5 euros', 'Ben: 30 euros', 'Ada: 50 euros'], true, true]);
  await screen.write('/gifts', []);
  expect(texts()).toEqual([]);
  screen.dispose();
  says('When an agent leaves `gifts` out, the list is empty.');
  screen = await drawSurface([catalog, basicCatalog], { components: [{ id: 'root', component: 'Goal', label: 'A new roof', raised: 0, target: 5000 }] });
  expect([rows().length, screen.reports()]).toEqual([0, []]);
});

it('a setting that the catalog does not have is refused by the page, and so is a unit that is no choice', async () => {
  for (const [wrong, place] of [[{ colour: 'red' }, '/components/0/colour'], [{ unit: 'days' }, '/components/0/unit']] as const) {
    const drawn = drawSurface([catalog, basicCatalog], { components: [{ id: 'root', component: 'Goal', label: 'A new roof', raised: 0, target: 5000, ...wrong }] });
    await expect(drawn, place).rejects.toThrow(new RegExp(`VALIDATION_FAILED[^]*${place}`));
  }
});

it('what a person types is lost where the agent gave a value and no path, and the page reports it', async () => {
  says('what was typed is lost, and a page that was built with `npm run dev` reports a warning');
  screen = await drawSurface([catalog, basicCatalog], { components: [{ id: 'root', component: 'Goal', label: 'A new roof', raised: 0, target: 5000, amount: 10, give: GIVE }] });
  const field = screen.element('root').querySelector('input')!;
  field.value = '20';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await Promise.resolve(); // a page reports after the handler
  expect(screen.reports()).toMatchObject([{ code: 'DATA_ERROR', level: 'warning', path: '/amount' }]);
  expect(screen.data('/')).not.toMatchObject({ gift: 20 });
});
