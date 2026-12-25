// Which address a picture, a sound or a film of the Basic Catalog gets (AS-6, AS-11).
import { afterEach, expect, it } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, mountSurface, type MountOptions } from '../../src/index.js';

const at = (path: string): object => ({ '@path': path });
afterEach(() => document.body.replaceChildren());

/** The addresses in the markup of an Image, a Video with its poster and an AudioPlayer, given as a value and from the data. */
function show(first: unknown, options?: MountOptions) {
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  const parts = [first, at('/url')].flatMap((url, index) => [
    { id: `image${index}`, component: 'Image', url }, { id: `video${index}`, component: 'Video', url, posterUrl: url }, { id: `audio${index}`, component: 'AudioPlayer', url },
  ]);
  processor.processMessages([{ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id, dataModel: { url: first }, components: [{ id: 'root', component: 'Column', children: parts.map(({ id }) => id) }, ...parts] } }]);
  mountSurface(processor.surface('s')!, document.body, options);
  return {
    addresses: () => [...document.querySelectorAll('img, video, audio')].flatMap(each => (each.matches('video') ? ['src', 'poster'] : ['src']).map(name => each.getAttribute(name))),
    update: (url: unknown) => processor.processMessages([{ version: '1.0', updateDataModel: { surfaceId: 's', path: '/url', value: url } }]),
  };
}
const all = (address: string | null): (string | null)[] => Array<string | null>(8).fill(address);

it.each([
  'javascript:alert(1)', 'java\tscript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:image/png;base64,AAAA', 'data:image/svg+xml,<svg/>', 'blob:https://page.test/1', 'file:///etc/passwd', 'ftp://media.example/a', 'vbscript:x',
  '//media.example/a.png', '/\\media.example/a.png', 'https:media.example/a.png', 'https://user@media.example/a.png', 'https://user:word@media.example/a.png', 'https://media.example:99999/a.png',
  ' https://media.example/a.png', 'https://media.example/a.png\n', 'https://media.example/a b.png', 'https://media.example/\u202ea.png', 'https://\u200bmedia.example/a.png', '',
])('Image, Video and AudioPlayer leave the address absent for %s', address => {
  const { addresses, update } = show(address, { mediaOrigins: [location.origin, 'https://media.example'] });
  expect(addresses()).toEqual(all(null));
  update('https://media.example/good');
  expect(addresses().slice(4)).toEqual(all('https://media.example/good').slice(4));
  update(address);
  expect(addresses()).toEqual(all(null));
});

it("an address whose origin is not on the host's list is left absent", () => {
  const elsewhere = 'https://evil.example/p.gif?d=4111111111111111';
  expect(show('a.png').addresses()).toEqual(all('a.png'));
  document.body.replaceChildren();
  expect(show(elsewhere).addresses()).toEqual(all(null));
  document.body.replaceChildren();
  const { addresses, update } = show('https://media.example/shop/a.png', { mediaOrigins: ['https://media.example/shop/'] });
  expect(addresses()).toEqual(all('https://media.example/shop/a.png'));
  // A list replaces the page's own origin, and a path in it is a limit.
  for (const other of [elsewhere, 'a.png', 'https://media.example/a.png', 'http://media.example/shop/a.png', 'https://media.example.evil.example/shop/a.png']) {
    update(other);
    expect(addresses().slice(4), other).toEqual(all(null).slice(4));
  }
});

it('nothing but the address itself is written where a browser would fetch from', () => {
  show('a.png');
  for (const name of ['srcset', 'href', 'xlink:href', 'background', 'data', 'autoplay', 'style']) expect(document.querySelectorAll(`.a2ui-surface-content [${name.replace(':', '\\:')}]`), name).toHaveLength(0);
  expect(document.querySelectorAll('link, source, track, iframe, object, embed')).toHaveLength(0);
});
