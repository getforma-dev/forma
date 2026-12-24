// What a stylesheet and a screen reader find on the components that only show something.
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface } from '../../src/index.js';

afterEach(() => document.body.replaceChildren());

/** The attributes of the one element that each of `components` is drawn as. */
function looks(...components: object[]): Record<string, string>[] {
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  const parts = components.map((component, index) => ({ id: `c${index}`, ...component }));
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Row', children: parts.map(({ id }) => id) }, ...parts] } }]);
  mountSurface(processor.surface('s')!, document.body);
  return parts.map(({ id }) => {
    const element = document.querySelector(`[data-a2ui-id=${id}]`)!;
    return { is: element.localName, ...Object.fromEntries([...element.attributes].filter(({ name }) => name !== 'data-a2ui-id').map(({ name, value }) => [name, value])) };
  });
}

it('a Divider is a separator that says which way it runs', () => {
  expect(looks({ component: 'Divider' }, { component: 'Divider', axis: 'vertical' })).toEqual([
    { is: 'hr', class: 'a2ui-divider', 'aria-orientation': 'horizontal' }, { is: 'hr', class: 'a2ui-divider', 'aria-orientation': 'vertical' },
  ]);
});

it('a Text says its variant, and is one text node', () => {
  expect(looks({ component: 'Text', text: 'a' }, { component: 'Text', text: '# *b*', variant: 'caption' })).toEqual([
    { is: 'span', class: 'a2ui-text', 'data-variant': 'body' }, { is: 'span', class: 'a2ui-text', 'data-variant': 'caption' },
  ]);
  expect([...document.querySelectorAll('.a2ui-text')].map(({ textContent, childElementCount }) => [textContent, childElementCount])).toEqual([['a', 0], ['# *b*', 0]]);
});

it('an Image says its size and its fit in the words of the catalog', () => {
  expect(looks({ component: 'Image', url: 'a.png' }, { component: 'Image', url: 'a.png', description: 'A cat', fit: 'scaleDown', variant: 'avatar' })).toEqual([
    { is: 'img', class: 'a2ui-image', 'data-variant': 'mediumFeature', 'data-fit': 'fill', src: 'a.png', alt: '', 'data-state': expect.any(String) },
    { is: 'img', class: 'a2ui-image', 'data-variant': 'avatar', 'data-fit': 'scaleDown', src: 'a.png', alt: 'A cat', 'data-state': expect.any(String) },
  ]);
});
