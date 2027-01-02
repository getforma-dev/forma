import { afterEach, expect, it } from 'vitest';
import { mediaFrom } from '../../src/renderer/media.js';

const here = location.origin;
afterEach(() => document.head.replaceChildren());

it("the page's own origin is allowed by default, and an address is used as it is written", () => {
  const media = mediaFrom();
  for (const address of ['a.png', '/b/a.png?x=1#y', './a%20b.png', '?x', `${here}/a.png`, `${here.replace('http', 'HTTP')}/a.png`]) expect(media(address), address).toBe(address);
  for (const address of ['', ' a.png', 'a b.png', '//evil.example/a.png', '/\\evil.example/a.png', 'https://evil.example/a.png', `${here}.evil.example/a.png`, `${here.replace('//', '//user@')}/a.png`,
    'javascript:alert(1)', 'data:image/png;base64,AAAA', 'blob:x', 'file:///etc/passwd', 'https://host:99999/', 7, null, undefined, ['a.png']]) expect(media(address), String(address)).toBeUndefined();
});

it('a list of origins takes its place, and a path in it counts as in the policy of a page', () => {
  const media = mediaFrom(['https://media.example', 'https://cdn.example/shop/', 'https://one.example/logo.png']);
  for (const address of ['https://media.example/any/x.png', 'https://media.example:443/x.png', 'https://cdn.example/shop/a/b.png', 'https://one.example/logo.png?v=2']) expect(media(address), address).toBe(address);
  for (const address of ['/a.png', `${here}/a.png`, 'http://media.example/x.png', 'https://media.example:8443/x.png', 'https://media.example.evil.example/x.png', 'https://cdn.example/x.png', 'https://cdn.example/shop',
    'https://cdn.example/shop/../x.png', 'https://cdn.example/shop/%2e%2e/x.png', 'https://cdn.example/shopping/x.png', 'https://one.example/logo.png/x', 'https://one.example/']) expect(media(address), address).toBeUndefined();
  // An encoded slash or backslash separates nothing, as in a content security policy. The documentation of `mediaOrigins` says so.
  for (const address of ['https://cdn.example/shop/..%2fx.png', 'https://cdn.example/shop/..%5cx.png']) expect(media(address), address).toBe(address);
  expect(mediaFrom([])('a.png')).toBeUndefined();
  expect(() => mediaFrom(['media.example'])).toThrow();
});

it('a relative path goes where the browser would take it, so a `<base>` cannot lead it to another host', () => {
  const media = mediaFrom();
  document.head.append(Object.assign(document.createElement('base'), { href: 'https://evil.example/x/' }));
  expect(document.baseURI).toBe('https://evil.example/x/');
  expect([media('a.png'), media(`${here}/a.png`)]).toEqual([undefined, `${here}/a.png`]);
});
