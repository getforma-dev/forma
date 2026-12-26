// What a stylesheet and a screen reader find on the components that only show something.
import { afterEach, expect, it } from 'vitest';
import { basicCatalog, createBasicCatalog, plainText } from '../../src/basic.js';
import { drawSurface } from '../../src/testing.js';

afterEach(() => document.body.replaceChildren());

/** The attributes of the one element that each of `components` is drawn as. */
async function looks(...components: { component: string }[]): Promise<Record<string, string>[]> {
  return looksWith(basicCatalog, ...components);
}
async function looksWith(catalog: typeof basicCatalog, ...components: { component: string }[]): Promise<Record<string, string>[]> {
  const parts = components.map((component, index) => ({ id: `c${index}`, ...component }));
  const screen = await drawSurface(catalog, { components: [{ id: 'root', component: 'Row', children: parts.map(({ id }) => id) }, ...parts] });
  return parts.map(({ id }) => {
    const element = screen.element(id);
    return { is: element.localName, ...Object.fromEntries([...element.attributes].filter(({ name }) => name !== 'data-a2ui-id').map(({ name, value }) => [name, value])) };
  });
}

it('a Divider is a separator that says which way it runs', async () => {
  expect(await looks({ component: 'Divider' }, { component: 'Divider', axis: 'vertical' })).toEqual([
    { is: 'hr', class: 'a2ui-divider', 'aria-orientation': 'horizontal' }, { is: 'hr', class: 'a2ui-divider', 'aria-orientation': 'vertical' },
  ]);
});

const TEXTS = [{ component: 'Text', text: 'a' }, { component: 'Text', text: '# *b*', variant: 'caption' }, { component: 'Text', text: '' }];
const SPANS = [{ is: 'span', class: 'a2ui-text', 'data-variant': 'body' }, { is: 'span', class: 'a2ui-text', 'data-variant': 'caption' }, { is: 'span', class: 'a2ui-text', 'data-variant': 'body' }];
const inside = (): string[] => [...document.querySelectorAll('.a2ui-text')].map(({ innerHTML }) => innerHTML);

it('a Text says its variant. Words are one text node in it, and a heading that an agent wrote is a heading', async () => {
  expect(await looks(...TEXTS)).toEqual(SPANS);
  expect(inside()).toEqual(['a', '<h1><em>b</em></h1>', '']);
  expect([...document.querySelectorAll('.a2ui-text')].map(({ childNodes }) => childNodes.length)).toEqual([1, 1, 1]);
});

it('with plainText a Text is the same element, and shows what an agent wrote as it is written', async () => {
  expect(await looksWith(createBasicCatalog({ components: { Text: { impl: plainText } } }), ...TEXTS)).toEqual(SPANS);
  expect(inside()).toEqual(['a', '# *b*', '']);
});

it('an Image says its size and its fit in the words of the catalog', async () => {
  expect(await looks({ component: 'Image', url: 'a.png' }, { component: 'Image', url: 'a.png', description: 'A cat', fit: 'scaleDown', variant: 'avatar' })).toEqual([
    { is: 'img', class: 'a2ui-image', 'data-variant': 'mediumFeature', 'data-fit': 'fill', src: 'a.png', alt: '', 'data-state': expect.any(String) },
    { is: 'img', class: 'a2ui-image', 'data-variant': 'avatar', 'data-fit': 'scaleDown', src: 'a.png', alt: 'A cat', 'data-state': expect.any(String) },
  ]);
});
