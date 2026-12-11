// BB-071 (bug bash stage 1 round 3, T2.3): `forma info` took time that grows
// with the square of src/main.rs when the file holds many unclosed `.route(`,
// `.bind::<A>(`, `#[derive(PageProps)] struct A {` or `#[folder = "`, or many
// `mod a;` lines: minutes on a file under the scan's own 1 MiB cap. Each match
// walked from its bracket to the end of the file (matchClose), and each `mod`
// counted braces from the start of the file (braceDepth). info is read-only
// and must answer on a hostile checkout (D64(b)); for an agent an answer that
// takes minutes is a hang.
//
// One pass over the blanked text now gives every bracket's closer and the
// brace depth at every offset; the scan looks them up. The bounds below are
// loose on purpose (a linear scan of these inputs takes milliseconds; the
// quadratic one took from 9 s to minutes), and each is the fastest of up to
// three runs, so another suite on the machine does not fail them.
//
// The results must not change: the last describe pins the scan's answers on
// 4,000 seeded token soups (brackets left open, closed in the wrong order,
// nested, with `<`, `>`, `->` and `=>` among them) to the digest the scan gave
// before this change.

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { embedFoldersIn, scanRustSource, stringLiteral, RUST_FILE_CAP } from '../../src/core/rust-scan.js';

const FILE = '/app/src/main.rs';
const BOUND_MS = 2_000;

/**
 * The fastest of up to three runs, in ms. A run under the bound ends it; so
 * does one far over it (four times), which no other suite on the machine
 * explains and which would only be waited for twice more.
 */
function fastest(run: () => void): number {
  let best = Infinity;
  for (let k = 0; k < 3 && best >= BOUND_MS && (k === 0 || best < 4 * BOUND_MS); k++) {
    const t = performance.now();
    run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

const HEAD = 'fn main() {\n    let app = Router::new()\n';

describe('BB-071: the Rust scan takes linear time on brackets left open', () => {
  const unclosed: Array<[string, string, number]> = [
    ['unclosed .route(', '.route(', 32_000],
    ['unclosed .bind::<A>(', 'pages.bind::<A>(', 16_000],
    ['unclosed #[derive(PageProps)] struct A {', '#[derive(PageProps)] struct A { ', 16_000],
    ['unclosed #[derive(', '#[derive(', 32_000],
    ['unclosed generics after a struct name', '#[derive(PageProps)] struct A<', 16_000],
    ['unclosed attribute before a struct', '#[derive(PageProps)] #[', 16_000],
    ['mod a; lines', 'mod a; ', 60_000],
    ['mod a; lines inside braces', '{ mod a; ', 60_000],
  ];
  for (const [name, token, count] of unclosed) {
    it(`${count} x ${name}: under ${BOUND_MS} ms`, { timeout: 600_000 }, () => {
      const src = HEAD + token.repeat(count) + '\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      const ms = fastest(() => scanRustSource(src, FILE));
      expect(ms).toBeLessThan(BOUND_MS);
    });
  }

  it('32000 x unclosed #[folder = (embedFoldersIn): under 2000 ms', { timeout: 600_000 }, () => {
    // Every second attribute stays code: the quote of one opens a string that the next one's quote closes.
    for (const token of ['#[folder = "', '#[folder = ']) {
      const src = token.repeat(32_000) + '\n';
      expect(fastest(() => embedFoldersIn(src, FILE))).toBeLessThan(BOUND_MS);
      expect(fastest(() => scanRustSource(src, FILE))).toBeLessThan(BOUND_MS);
    }
  });

  it('brackets closed, one inside the other: 30000 x .route( then 30000 x ): under 2000 ms', { timeout: 600_000 }, () => {
    const src = HEAD + '.route('.repeat(30_000) + ')'.repeat(30_000) + '\n';
    expect(fastest(() => scanRustSource(src, FILE))).toBeLessThan(BOUND_MS);
    const two = HEAD + '.route("/a", '.repeat(30_000) + 'h' + ')'.repeat(30_000) + '\n';
    let routes = 0;
    expect(
      fastest(() => {
        routes = scanRustSource(two, FILE).routes.length;
      }),
    ).toBeLessThan(BOUND_MS);
    expect(routes).toBe(30_000);
  });

  // Added with the fix: closed nests that were quadratic for the same reason
  // (a walk per bracket), and for one more each once the walk was gone: the
  // argument list split again at every level, a pattern that walked back over
  // the whole argument, the turbofish text folded at every level, the search
  // for a struct's body from every level.
  const nested: Array<[string, string, string, number]> = [
    ['.bind("a" ...)', '.bind("a" ', ')', 40_000],
    ['.bind(r"a" ...)', '.bind(r"a" ', ')', 40_000],
    ['.bind::<...>', '.bind::<', '>', 40_000],
    ['#[derive(PageProps)] struct A<...>', '#[derive(PageProps)] struct A<', '>', 30_000],
  ];
  for (const [name, open, close, count] of nested) {
    it(`brackets closed, one inside the other: ${count} x ${name}: under ${BOUND_MS} ms`, { timeout: 600_000 }, () => {
      const src = HEAD + open.repeat(count) + close.repeat(count) + '\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      expect(fastest(() => scanRustSource(src, FILE))).toBeLessThan(BOUND_MS);
    });
  }

  // Added after the review of the first fix (PR #272): two shapes that still
  // grew with the square once the bracket walks were lookups. A run of
  // attributes before one struct was stepped over again from every derive in
  // it (skipAttrsAndVis, a site in the triage's class audit): 44 s at 40,000.
  // And a struct whose field holds the next struct kept, as that field's type,
  // the folded text of everything inside it: 19 s and 1.8 billion characters
  // of type text at 10,000 levels, and a heap abort at 20,000 (728 KB).
  it(`40000 x #[derive(PageProps)] before one struct: under ${BOUND_MS} ms`, { timeout: 600_000 }, () => {
    const count = 40_000;
    const src = HEAD + '#[derive(PageProps)] '.repeat(count) + 'struct A;\n';
    expect(src.length).toBeLessThan(RUST_FILE_CAP);
    let structs: ReturnType<typeof scanRustSource>['structs'] = [];
    const ms = fastest(() => {
      structs = scanRustSource(src, FILE).structs;
    });
    expect(ms).toBeLessThan(BOUND_MS);
    // The answer is the one the scan gave: every derive in the run is on that struct.
    expect(structs.length).toBe(count);
    expect(structs.every((st) => st.name === 'A' && st.line === 3 && Array.isArray(st.fields) && st.fields.length === 0)).toBe(true);
  });

  for (const count of [10_000, 28_000]) {
    it(`PageProps structs closed one inside the other, ${count} levels: under ${BOUND_MS} ms, and the answer no larger than the file`, { timeout: 600_000 }, () => {
      const src = HEAD + '#[derive(PageProps)] struct A { a: '.repeat(count) + 'u8 ' + '}'.repeat(count) + '\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      let structs: ReturnType<typeof scanRustSource>['structs'] = [];
      const ms = fastest(() => {
        structs = scanRustSource(src, FILE).structs;
      });
      expect(ms).toBeLessThan(BOUND_MS);
      expect(structs.length).toBe(count);
      let typeText = 0;
      for (const st of structs) if (st.fields !== 'unknown') for (const f of st.fields) typeText += f.type.length;
      expect(typeText).toBeLessThan(src.length);
      // The innermost struct is read as before; one whose field holds the rest of the file is not guessed at.
      expect(structs[count - 1].fields).toEqual([{ name: 'a', type: 'u8' }]);
      expect(structs[count - 2].fields).toEqual([{ name: 'a', type: '#[derive(PageProps)] struct A { a: u8 }' }]);
      expect(structs[0].fields).toBe('unknown');
    });
  }

  // Found while closing the class after that review: the derive list itself.
  // Every `#[derive(` cut the text between its parentheses at each comma and
  // trimmed the pieces, so derive lists closed one inside the other cost one
  // pass over all they hold per level: 16 s at 18,000 levels (250 KB).
  for (const count of [18_000, 70_000]) {
    it(`derive lists closed one inside the other, ${count} levels: under ${BOUND_MS} ms`, { timeout: 900_000 }, () => {
      const src = HEAD + '#[derive(A, '.repeat(count) + 'PageProps' + ')]'.repeat(count) + '\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      let scan = scanRustSource('', FILE);
      const ms = fastest(() => {
        scan = scanRustSource(src, FILE);
      });
      expect(ms).toBeLessThan(BOUND_MS);
      expect(scan.structs).toEqual([]);
      // At most one line for each derive, each naming it.
      expect(scan.unknown.length).toBeLessThanOrEqual(count);
      expect(scan.unknown.every((line) => line.startsWith('a #[derive('))).toBe(true);
    });
  }

  it('a derive list longer than 4,096 characters is said to be unread, not guessed at', () => {
    const src = `#[derive(${'Clone, '.repeat(600)}PageProps)]\nstruct Big { a: u8 }\n#[derive(Clone, PageProps)]\nstruct Small { a: u8 }\n`;
    const scan = scanRustSource(src, FILE);
    expect(scan.structs.map((st) => st.name)).toEqual(['Small']);
    expect(scan.unknown).toEqual([`a #[derive(..)] at ${FILE}:1 is too long for the scan to read`]);
  });

  // The two below hold at this commit and before it: they pin what the limits leave alone.
  it('a field type of 4,096 characters is read; one character more and the struct has fields unknown', () => {
    const type = (extra: number) => `(${'u8, '.repeat(1_023)}u8${' '.repeat(extra)})`;
    expect(type(0).length).toBe(4_096);
    const at = scanRustSource(`#[derive(PageProps)]\nstruct A { a: u8, b:${type(0)}}\n`, FILE);
    expect(at.structs).toEqual([{ name: 'A', file: FILE, line: 2, fields: [{ name: 'a', type: 'u8' }, { name: 'b', type: type(0) }] }]);
    const over = scanRustSource(`#[derive(PageProps)]\nstruct A { a: u8, b:${type(1)}}\n`, FILE);
    expect(over.structs).toEqual([{ name: 'A', file: FILE, line: 2, fields: 'unknown' }]);
  });

  it('a derive list is read as it was: 20000 seeded lists against the split the scan used', () => {
    const next = prng(710);
    const parts = ['PageProps', 'PageProps', 'PageProps', '::', '::', ':', ',', ',', ' ', '\n', '\t', 'Clone', 'forma', 'x', 'PageProps2', 'MyPageProps'];
    let named = 0;
    for (let k = 0; k < 20_000; k++) {
      let list = '';
      const count = 1 + Math.floor(next() * 8);
      for (let j = 0; j < count; j++) list += parts[Math.floor(next() * parts.length)];
      const was = list
        .split(',')
        .map((d) => d.trim().split('::').pop()?.trim())
        .includes('PageProps');
      if (was) named++;
      const now = scanRustSource(`#[derive(${list})] struct A;`, FILE).structs.length === 1;
      expect(now, JSON.stringify(list)).toBe(was);
    }
    // The lists do name it often enough to tell the two readings apart.
    expect(named).toBeGreaterThan(2_000);
  });

  // Added with the fix: the derive list is searched for the word, and the
  // whitespace around a find is told by character code. Every character must
  // count as whitespace exactly when trim() took it for whitespace.
  it('a derive list is read as it was: each character of the Basic Multilingual Plane around the word', () => {
    const differ: string[] = [];
    for (let code = 0; code <= 0xffff; code++) {
      const c = String.fromCharCode(code);
      // These change what the scan sees before the list is read (brackets, strings, comments, the list's own separators).
      if ('()[]{}<>"\'/,:'.includes(c)) continue;
      const list = `Clone,${c}PageProps${c}`;
      const was = list
        .split(',')
        .map((d) => d.trim().split('::').pop()?.trim())
        .includes('PageProps');
      const now = scanRustSource(`#[derive(${list})] struct A;`, FILE).structs.length === 1;
      if (now !== was) differ.push(code.toString(16));
    }
    expect(differ).toEqual([]);
  });

  // Added after the second review (PR #272): two shapes that still grew with
  // the square. Every derive of a run before one struct read that struct's
  // whole body again and kept its own list of the fields: 4.2 s at 2,000
  // derives before 6,000 fields, and a heap abort at 5,952 before 17,857
  // (258 KB). And a field attribute that holds the next struct was searched
  // for a rename quote by quote, once per level: 5.9 s at 15,000 levels.
  it(`a run of #[derive(PageProps)] before one struct with many fields: under ${BOUND_MS} ms, the struct read once`, { timeout: 900_000 }, () => {
    // The smaller size comes first: before the fix it fails on time, and the larger one (a heap abort then) is never reached.
    for (const [derives, fieldCount] of [
      [3_000, 9_000],
      [20_000, 60_000],
    ]) {
      const src = HEAD + '#[derive(PageProps)] '.repeat(derives) + 'struct A { ' + 'a: u8, '.repeat(fieldCount) + '}\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      let structs: ReturnType<typeof scanRustSource>['structs'] = [];
      const ms = fastest(() => {
        structs = scanRustSource(src, FILE).structs;
      });
      expect(ms, `${derives} derives before ${fieldCount} fields`).toBeLessThan(BOUND_MS);
      // The answer is the one the scan gave: one entry for each derive of the run, each with every field.
      expect(structs.length).toBe(derives);
      expect(structs.every((st) => st.name === 'A' && st.line === 3 && Array.isArray(st.fields) && st.fields.length === fieldCount)).toBe(true);
      const fields = structs[derives - 1].fields;
      expect(Array.isArray(fields) && fields[0]).toEqual({ name: 'a', type: 'u8' });
      expect(Array.isArray(fields) && fields[fieldCount - 1]).toEqual({ name: 'a', type: 'u8' });
    }
  });

  const renameNests: Array<[string, string, number]> = [
    ['the next struct', ') ] a: u8 } ', 15_000],
    ['the next struct and then a quote', '"" ) ] a: u8 } ', 15_000],
  ];
  for (const [name, close, count] of renameNests) {
    it(`PageProps structs closed one inside the other under a #[props(rename = r".." attribute that holds ${name}, ${count} levels: under ${BOUND_MS} ms`, { timeout: 900_000 }, () => {
      const src = HEAD + '#[derive(PageProps)] struct A { #[props(rename = r" " '.repeat(count) + close.repeat(count) + '\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      let structs: ReturnType<typeof scanRustSource>['structs'] = [];
      const ms = fastest(() => {
        structs = scanRustSource(src, FILE).structs;
      });
      expect(ms).toBeLessThan(BOUND_MS);
      expect(structs.length).toBe(count);
      expect(structs.every((st) => Array.isArray(st.fields) && st.fields.length === 1 && st.fields[0].name === 'a' && st.fields[0].type === 'u8')).toBe(true);
    });
  }

  // The two below hold at this commit and before it: they pin what a rename is read as.
  it('a rename is read from its attribute alone: a raw string, a plain one, and an attribute that holds more', () => {
    const one = (attr: string) => scanRustSource(`#[derive(PageProps)]\nstruct A { #[${attr}] a: u8 }\n`, FILE).structs;
    const field = (rename?: string) => [{ name: 'A', file: FILE, line: 2, fields: [rename === undefined ? { name: 'a', type: 'u8' } : { name: 'a', type: 'u8', rename }] }];
    expect(one('props(rename = "n")')).toEqual(field('n'));
    expect(one(' props ( rename = "a\\"b\\n" ) ')).toEqual(field('a"b\n'));
    expect(one('props(rename = r"n")')).toEqual(field('n'));
    expect(one('props(rename = r#"a"b"#)')).toEqual(field('a"b'));
    expect(one('props(rename = r" " #[derive(PageProps)] struct B { #[props(rename = r" " ) ] a: u8 } )')[0].fields).toEqual([{ name: 'a', type: 'u8' }]);
    // The ends fit a raw string, so what stands between them is the name, as it was.
    expect(one('props(rename = r"a" x "b")')).toEqual(field('a" x "b'));
    // Not a rename: a hash the raw string did not open with, more after the string, a line break after a backslash, no string.
    expect(one('props(rename = r"n"#)')).toEqual(field());
    expect(one('props(rename = "n" "m")')).toEqual(field());
    expect(one('props(rename = "n") ()')).toEqual(field());
    expect(one('props(rename = "a\\\nb")')).toEqual(field());
    expect(one('props(rename = n)')).toEqual(field());
    expect(one('props(rename = )')).toEqual(field());
    expect(one('serde(rename = "n")')).toEqual(field());
  });

  it('a rename is read as it was: 20000 seeded attributes against the pattern the scan used', () => {
    const was = /^\s*props\s*\(\s*rename\s*=\s*("(?:[^"\\]|\\.)*"|r#*"[\s\S]*?"#*)\s*\)\s*$/;
    const next = prng(711);
    const lead = ['props(rename = ', 'props(rename = ', 'props ( rename = ', ' props(rename=', 'props(rename', 'props(', ''];
    const parts = ['"n"', '"n"', '"a\\"b"', '"a\\nb"', '"a\\qb"', '"a\\\nb"', 'r"n"', 'r"n"', 'r#"n"#', 'r##"n"#', 'r#"n"', 'r', '"', '"', '#', '#', ')', ')', ')', '(', ' ', ' ', '\n', '\\', 'x', '=', 'rename', 'props'];
    let read = 0;
    let renamed = 0;
    for (let k = 0; k < 20_000; k++) {
      let attr = lead[Math.floor(next() * lead.length)];
      const count = 1 + Math.floor(next() * 4);
      for (let j = 0; j < count; j++) attr += parts[Math.floor(next() * parts.length)];
      // Half of them end as a rename does.
      if (next() < 0.5) attr += next() < 0.5 ? ')' : ' ) ';
      const structs = scanRustSource(`#[derive(PageProps)] struct A { #[${attr}] a: u8 }`, FILE).structs;
      const fields = structs.length === 1 ? structs[0].fields : 'unknown';
      // An attribute that leaves a string or a bracket open takes the field with it: nothing to compare.
      if (!Array.isArray(fields) || fields.length !== 1 || fields[0].name !== 'a' || fields[0].type !== 'u8') continue;
      read++;
      const m = was.exec(attr);
      const expected = m ? (stringLiteral(m[1]) ?? undefined) : undefined;
      if (expected !== undefined) renamed++;
      expect(fields[0].rename, JSON.stringify(attr)).toBe(expected);
    }
    // The attributes are read often enough, with and without a rename, to tell the two readings apart.
    expect(read).toBeGreaterThan(5_000);
    expect(renamed).toBeGreaterThan(500);
  });

  it('the scan still reads what it read: closed forms beside the open ones', () => {
    const src = `${HEAD}        .route("/a", get(a))\n        .route("/b", get(b));\n    pages.bind::<Home>("home");\n}\nmod pages;\n#[derive(PageProps)]\nstruct Home { title: String, tags: Vec<Option<String>> }\n${'.route('.repeat(2_000)}\n`;
    const scan = scanRustSource(src, FILE);
    expect(scan.routes.map((r) => r.path)).toEqual(['/a', '/b']);
    expect(scan.binds).toEqual([{ page: 'home', type: 'Home', file: FILE, line: 5 }]);
    expect(scan.mods).toEqual(['pages']);
    expect(scan.structs).toEqual([{ name: 'Home', file: FILE, line: 9, fields: [{ name: 'title', type: 'String' }, { name: 'tags', type: 'Vec<Option<String>>' }] }]);
  });
});

/** A seeded generator (mulberry32): the same soups on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOKENS = [
  '.route(', '.route("/a", ', '.route("/b", get(h))', '.bind::<', '.bind::<A>(', '.bind(', '.bind("home")', '"home"', '"/p"', 'A', 'a::B',
  '#[derive(PageProps)]', '#[derive(Clone, forma::PageProps)]', '#[derive(', '#[', '#', 'struct A', 'struct B<T>', 'struct C;', 'where T: X',
  '{', '}', '(', ')', '[', ']', '<', '>', '->', '=>', ',', ';', ':', ' ', ' ', '\n',
  'mod a;', 'mod b ;', 'pub ', 'pub(crate) ', '#[cfg(test)]', '#[path = "x.rs"]', 'title: String', 'n: Vec<u8>', 'm: HashMap<String, Vec<u8>>',
  '#[props(rename = "n")]', '#[folder = "dist"]', '#[folder = ', '#[folder = "', 'r#"x"#', '// c\n', '/* c */', "'a", "'x'", 'x < y', 'x > y',
  'include!(', '.nest(', 'fn f() ', 'let x = ',
  '#[derive(PageProps)] struct P { a: A<B, C>, #[props(rename = "x")] pub b: u8 }', '{ title: String, n: Vec<u8> }', '{ a: (u8, u8), ', '<T: X<Y>>',
];

function soup(next: () => number): string {
  const count = 3 + Math.floor(next() * 60);
  let out = '';
  for (let k = 0; k < count; k++) out += TOKENS[Math.floor(next() * TOKENS.length)] + (next() < 0.3 ? ' ' : '');
  return out;
}

describe('BB-071: the scan gives the answers it gave', () => {
  it('4000 seeded token soups: scanRustSource and embedFoldersIn, digest pinned before the change', () => {
    const next = prng(71);
    const hash = createHash('sha256');
    let structs = 0;
    let binds = 0;
    let routes = 0;
    let folders = 0;
    let fields = 0;
    for (let k = 0; k < 4_000; k++) {
      const src = soup(next);
      const scan = scanRustSource(src, FILE);
      const embeds = embedFoldersIn(src, FILE);
      structs += scan.structs.length;
      for (const st of scan.structs) if (st.fields !== 'unknown') fields += st.fields.length;
      binds += scan.binds.length;
      routes += scan.routes.length;
      folders += embeds.length;
      hash.update(JSON.stringify([scan, embeds]));
    }
    // The soups do reach every reader: they are not all refused early.
    expect({ structs, fields, binds, routes, folders }).toEqual(PINNED.counts);
    expect(hash.digest('hex')).toBe(PINNED.digest);
  });
});

const PINNED = {
  counts: { structs: 1896, fields: 3422, binds: 1694, routes: 1642, folders: 1639 },
  digest: 'c66a6a59994e39a4c3d00701a7379a0d8841a7fc586f1498d8351c2490e055c8',
};
