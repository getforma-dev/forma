// The layout set as markup: every setting of the catalog is there for a stylesheet, in the catalog's words alone.
import { afterEach, describe, expect, it } from 'vitest';
import document_ from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };
import { basicCatalog, BASIC_CATALOG_ID } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type ComponentImplementation } from '../../src/index.js';
import { optionsFor } from '../renderer/options.js';

afterEach(() => document.body.replaceChildren());

type Settings = Record<string, unknown>;
const TEXTS = ['a', 'b'].map(id => ({ id, component: 'Text', text: id }));

function draw(root: Settings, ...others: Settings[]) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog], ...optionsFor('permissive') });
  const codes: string[] = [];
  processor.onReport(({ code }) => codes.push(code));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: BASIC_CATALOG_ID, components: [{ id: 'root', ...root }, ...TEXTS, ...others] } });
  const { element } = mountSurface(processor.surface('s')!, document.body);
  return {
    codes, root: () => element.querySelector<HTMLElement>('[data-a2ui-id=root]')!,
    send: (settings: Settings) => processor.processMessages({ version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', ...settings }] } }),
  };
}
const optionsOf = (component: string, setting: string): string[] => (document_.components as unknown as Record<string, { properties: Record<string, { enum: string[] }> }>)[component]!.properties[setting]!.enum;

describe('Row, Column and List', () => {
  const SETTINGS = { Row: { justify: 'start', align: 'stretch' }, Column: { justify: 'start', align: 'stretch' }, List: { direction: 'vertical', align: 'stretch' } };
  for (const [component, defaults] of Object.entries(SETTINGS)) it(`${component} says every setting in an attribute, and its default when it is left out`, () => {
    const { root, send, codes } = draw({ component, children: ['a', 'b'] });
    const element = root();
    expect([element.className, { ...element.dataset }, [...element.children].map(each => each.textContent)]).toEqual([`a2ui-${component.toLowerCase()}`, { a2uiId: 'root', ...defaults }, ['a', 'b']]);
    for (const setting of Object.keys(defaults)) {
      const words = optionsOf(component, setting);
      expect(words.length).toBeGreaterThan(1);
      for (const word of words) {
        send({ component, children: ['a', 'b'], [setting]: word });
        expect(element.dataset[setting]).toBe(word);
      }
      send({ component, children: ['a', 'b'] });
      expect({ ...element.dataset }).toEqual({ a2uiId: 'root', ...defaults });
    }
    expect([root() === element, codes]).toEqual([true, []]);
  });
});

it('a weight is the share of a child of any of them, and goes with the setting', () => {
  for (const component of ['Row', 'Column', 'List', 'Card', 'Tabs', 'Modal']) {
    const settings = { Card: { child: 'a' }, Tabs: { tabs: [{ title: 'T', child: 'a' }] }, Modal: { trigger: 'a', content: 'b' } }[component] ?? { children: ['a'] };
    const { root, send, codes } = draw({ component, ...settings, weight: 2.5 });
    expect(root().style.flexGrow, component).toBe('2.5');
    send({ component, ...settings });
    expect([root().style.flexGrow, codes], component).toEqual(['', []]);
  }
});

it('a card holds its one child', () => {
  const { root, send } = draw({ component: 'Card', child: 'a' });
  expect([root().className, root().children.length, root().textContent]).toEqual(['a2ui-card', 1, 'a']);
  send({ component: 'Card', child: 'b' });
  expect(root().textContent).toBe('b');
});

it('a modal shows its trigger alone, and is named after what was pressed', () => {
  const label = (child: string, extra: Settings = {}): Settings => ({ id: 'open', component: 'Button', child, action: { event: { name: 'open' } }, ...extra });
  const { root } = draw({ component: 'Modal', trigger: 'open', content: 'b' }, label('a'));
  expect([root().className, root().textContent, root().querySelector('dialog')]).toEqual(['a2ui-modal', 'a', null]);
  const trigger = root().querySelector('button')!;
  trigger.setAttribute('aria-label', 'More about a');
  trigger.click();
  const dialog = document.querySelector('dialog')!;
  expect([dialog.getAttribute('aria-label'), dialog.className, dialog.textContent]).toEqual(['More about a', 'a2ui-modal-dialog', 'Closeb']);
});

it('a modal opens in a DOM without `innerText`, such as jsdom, and has its name', () => {
  const property = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText')!;
  Reflect.deleteProperty(HTMLElement.prototype, 'innerText');
  try {
    const { root } = draw({ component: 'Modal', trigger: 'open', content: 'b' }, { id: 'open', component: 'Button', child: 'a', action: { event: { name: 'open' } } });
    const button = root().querySelector('button')!;
    expect(button.innerText).toBeUndefined();
    button.click();
    expect(document.querySelector('dialog')?.getAttribute('aria-label')).toBe('a');
  } finally {
    Object.defineProperty(HTMLElement.prototype, 'innerText', property);
  }
});
