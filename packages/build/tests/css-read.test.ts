/** What the build reads in a style sheet: addresses and cascade layers, and neither in a comment or a string (FORMA-655). */
import { expect, it } from 'vitest';
import { addressesIn, layersIn, lineAt, withAddresses } from '../src/css-read';

const addresses = (css: string): string[] => addressesIn(css).map(({ kind, value }) => `${kind} ${value}`);

it('reads an address in each form that CSS has for it, and where it stands', () => {
  expect(addresses(`
    @import "a.css"; @import url(b.css) layer(x) supports(background: url(no.png)) screen; @import url("c.css");
    .a { background: url(./a.png) } .b { background: URL( './b b.png' ) } .c { background: url(c\\ c.png), \\75rl("d.png") }
    .e { background: image-set("e.png" type("image/png") 1x, url(f.png) 2x); mask: -webkit-image-set('g.png' 1x) }
    @font-face { src: local("No"), url(h.eot?#iefix) format("embedded-opentype") }
    .i { --icon: url(i.svg); content: "url(no.png)"; quotes: "\\"" "url(no.png)" } /* url(no.png) */
    @supports (background: url(no.png)) { .j { background: url() } } @namespace svg url(http://no.example);
    .k { background: url(data:image/svg+xml;utf8,<svg/>) } .l { background: url(a"b) } .m { background: url(m.png`))
    .toEqual(['import a.css', 'import b.css', 'import c.css', 'url ./a.png', 'url ./b b.png', 'url c c.png', 'url d.png', 'image e.png', 'url f.png', 'image g.png',
      'url h.eot?#iefix', 'url i.svg', 'url ', 'url data:image/svg+xml;utf8,<svg/>']);
  const css = '.a {\n  background: url(a.png);\n}\n.b { background: url("b.png") }';
  expect(addressesIn(css).map(({ start, end }) => [lineAt(css, start), css.slice(start, end)])).toEqual([[2, 'url(a.png)'], [4, '"b.png"']]);
  expect(withAddresses(css, ({ value }) => (value === 'b.png' ? '"/b"' : undefined))).toBe(css.replace('"b.png"', '"/b"'));
});

it('reads @layer in every form: a statement, a block, nested, without a name, and of an @import', () => {
  expect(layersIn(`
    /* @layer no; */ @charset "utf-8"; @layer a, b.c , b.d; @import "x.css" layer(e.f) screen; @import "y.css" layer; @import "z.css" supports(layer(no)) print;
    @layer g { .x { color: red } @layer h { .y { content: "@layer no;" } } }
    @layer { .z { color: red } @layer no { .z { color: red } } }
    @media print { @layer i.j { @layer no, no2; .x { color: red } } }
    @LAYER k; @layer l { } @layer m { @layer no { } } .n { color: revert-layer } @layer a { @media print { .x { color: red } } }
  `)).toEqual({ named: ['a', 'b', 'e', '', 'g', 'i', 'k', 'l', 'm'], filled: ['e', '', 'g', 'i', 'a'], orders: [['a', 'b'], ['k']] });
  // Minified, as the sheets are that the build reads.
  expect(layersIn('@layer properties{@supports (color:red){*{--x:0}}}@layer theme{:root{--y:1}}@layer components;@layer utilities{.a{color:red}}'))
    .toEqual({ named: ['properties', 'theme', 'components', 'utilities'], filled: ['properties', 'theme', 'utilities'], orders: [['components']] });
});

it('reads a sheet of megabytes, a picture of that size in it, and a sheet that breaks off', () => {
  const large = 'A'.repeat(4_000_000);
  const css = `/*${large}*/ .a { background: url(data:image/png;base64,${large}) } .b { background: url("${large}") } .${large} { color: red } .c { background: url(c.png) }`;
  const began = performance.now();
  expect(addressesIn(css).map(({ value }) => value.length)).toEqual([large.length + 22, large.length, 5]);
  expect(layersIn(css).named).toEqual([]);
  expect(performance.now() - began).toBeLessThan(5_000);
  for (const broken of ['.a { background: url(', '.a { background: url("', '/* url(a.png)', '@import', '@layer', '@layer a', '@', '\\', '}}}', '@import "a.css" layer(']) {
    expect(() => [addressesIn(broken), layersIn(broken)], broken).not.toThrow();
  }
});
