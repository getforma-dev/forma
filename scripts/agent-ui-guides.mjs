// The guides of docs/agent-ui as their tests read them: the fenced blocks, the headings and the links of each.
//
// A writer adds a guide as a file, and no machinery. Who runs a block is decided by its language:
//
// | Fence | Held by |
// |---|---|
// | `ts`, `tsx` | `scripts/agent-ui-guides.test.mjs` compiles it against the built packages, with the settings of the starter. The first line names its file, as in `// assistant.ts`, and blocks of one name are one file, in their order |
// | `rust` | A module of `crates/forma-a2ui/tests/guides/` has it word for word, where it is compiled and run. `main.rs` there lists each guide with its module, and with a test of `forma-ag-ui` beside it where a guide shows that crate alone |
// | `bash`, `diff` | `e2e/agent-ui/guides.test.mjs` runs the commands in a folder outside of the repository, and makes the change |
// | `css` | `e2e/agent-ui/guides.test.mjs` has a browser draw with it. The first line names its file, as in `/* app.css */`, and blocks of one name are one file |
// | `text` | No code: a picture in words, or what a program printed |
//
// A block that no test can run says why in its fence, as in ```` ```bash not-run="why" ````, and the test counts those.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url)).replaceAll('\\', '/');
export const FOLDER = 'docs/agent-ui';

/** The languages a guide may fence, each with what holds its blocks. */
export const HELD_BY = {
  ts: 'scripts/agent-ui-guides.test.mjs',
  tsx: 'scripts/agent-ui-guides.test.mjs',
  rust: 'crates/forma-a2ui/tests/guides/main.rs',
  bash: 'e2e/agent-ui/guides.test.mjs',
  diff: 'e2e/agent-ui/guides.test.mjs',
  css: 'e2e/agent-ui/guides.test.mjs',
  text: null,
};

/** Every guide: its file name and its text. */
export function guides() {
  const names = readdirSync(join(ROOT, FOLDER)).filter(name => name.endsWith('.md')).sort();
  return new Map(names.map(name => [name, guide(name)]));
}

/** The text of one guide. */
export const guide = name => readFileSync(join(ROOT, FOLDER, name), 'utf8').replaceAll('\r\n', '\n');

/**
 * The fenced blocks of a text, in their order. `attributes` is what stands after the language, `line` is where the
 * fence opens, counted from 1, and `before` is the paragraph above it.
 * @returns {{ language: string, attributes: Record<string, string>, code: string, line: number, before: string }[]}
 */
export function blocksOf(text) {
  const blocks = [];
  const lines = text.split('\n');
  let open;
  for (const [at, line] of lines.entries()) {
    if (!/^\s*(```|~~~)/.test(line)) continue;
    if (open) {
      if (line !== '```') throw new Error(`line ${at + 1}: a block ends with a fence of three backticks at the start of its line`);
      blocks.push({ ...open, code: lines.slice(open.line, at).map(line => `${line}\n`).join('') });
      open = undefined;
      continue;
    }
    const [, language, rest = ''] = /^```(\S*)(?: (.*))?$/.exec(line) ?? [];
    if (language === undefined) throw new Error(`line ${at + 1}: a fence is three backticks at the start of its line`);
    const attributes = Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
    if (rest.replaceAll(/[\w-]+="[^"]*"/g, '').trim()) throw new Error(`line ${at + 1}: after the language a fence has attributes, as in not-run="why"`);
    const above = lines.slice(0, at).join('\n').trimEnd().split('\n\n').at(-1) ?? '';
    open = { language, attributes, line: at + 1, before: above };
  }
  if (open) throw new Error(`line ${open.line}: this block never ends`);
  return blocks;
}

/** The text without its blocks and without what stands in backticks: what is read as Markdown. */
export function proseOf(text) {
  const lines = text.split('\n');
  for (const { line, code } of blocksOf(text)) {
    for (let at = line - 1; at <= line + code.split('\n').length - 1; at += 1) lines[at] = '';
  }
  return lines.join('\n').replaceAll(/`[^`\n]*`/g, match => ' '.repeat(match.length));
}

/** A heading as an address: the rule of the site that imports the guides, which is GitHub's for these headings. */
export const slugOf = heading => heading.toLowerCase().normalize('NFC').replaceAll(/[^\p{L}\p{N}_\-\s]/gu, '').replaceAll(/\s/g, '-');

/**
 * The headings of a text, each with its address. A second heading of the same words has `-1` after it.
 * @returns {{ depth: number, words: string, slug: string, line: number }[]}
 */
export function headingsOf(text) {
  const blank = proseOf(text).split('\n');
  const seen = new Map();
  return text.split('\n').flatMap((line, at) => {
    const [, marks, raw] = (blank[at] === '' ? null : /^(#{1,6}) (.+)$/.exec(line)) ?? [];
    if (!marks) return [];
    // What a reader sees of it: the words of a link, and code and emphasis without their marks.
    const words = raw.replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1').replaceAll(/[`*]/g, '').trim();
    const base = slugOf(words);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return [{ depth: marks.length, words, slug: count ? `${base}-${count}` : base, line: at + 1 }];
  });
}

/** What stands under the heading with this address, with the headings below it. Without an address it is the whole text. */
export function sectionOf(text, slug) {
  if (slug === undefined) return text;
  const headings = headingsOf(text);
  const at = headings.findIndex(heading => heading.slug === slug);
  if (at < 0) throw new Error(`there is no heading #${slug}`);
  const next = headings.slice(at + 1).find(({ depth }) => depth <= headings[at].depth);
  return text.split('\n').slice(headings[at].line - 1, next && next.line - 1).join('\n');
}

/** The links of a text, outside of its blocks and its code. @returns {{ words: string, href: string, line: number }[]} */
export function linksOf(text) {
  return proseOf(text).split('\n').flatMap((line, at) => [...line.matchAll(/\[([^\]]*)\]\(([^)\s]*)\)/g)].map(([, words, href]) => ({ words, href, line: at + 1 })));
}

/**
 * Why a link of the file `from` (a path from the root of the repository) leads nowhere, or nothing when it leads to a
 * file of the repository, and to a heading of it when it names one. A link to another site is not followed.
 */
export function brokenLink(from, href) {
  if (/^(https?:|mailto:)/.test(href)) return undefined;
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith('/')) return 'a link inside of the repository is relative to its file';
  const [file, anchor] = href.split('#');
  const target = file ? join(dirname(from), decodeURIComponent(file)).replaceAll('\\', '/') : from;
  if (target.startsWith('..')) return 'it leaves the repository';
  if (!existsSync(join(ROOT, target))) return `there is no ${target}`;
  if (anchor === undefined || !target.endsWith('.md')) return undefined;
  const slugs = headingsOf(readFileSync(join(ROOT, target), 'utf8').replaceAll('\r\n', '\n')).map(({ slug }) => slug);
  return slugs.includes(anchor) ? undefined : `${target} has no heading #${anchor}`;
}

/**
 * The TypeScript of a guide as the files of an application: the first line of a block names its file, and blocks of
 * one name are one file, in their order.
 * @returns {Map<string, string>}
 */
export function scriptsOf(text) {
  const files = new Map();
  for (const { language, code, line } of blocksOf(text)) {
    if (language !== 'ts' && language !== 'tsx') continue;
    const [, name] = /^\/\/ ([\w./-]+\.tsx?)\n/.exec(code) ?? [];
    if (!name) throw new Error(`line ${line}: the first line of a ${language} block names its file, as in // assistant.ts`);
    if (name.endsWith('.tsx') !== (language === 'tsx')) throw new Error(`line ${line}: ${name} is fenced as ${language}`);
    files.set(name, `${files.get(name) ?? ''}${code}`);
  }
  return files;
}

/**
 * The changes of a `diff` block, one for each place: the lines that stand there before, and after. A line that begins
 * with a space stays as it is, and a line of `@@` parts two places of one file.
 * @returns {{ from: string, to: string }[]}
 */
export function changesOf({ code, line }) {
  return code.split(/^@@.*\n/m).filter(part => part.trim() !== '').map(part => {
    const lines = part.split('\n').slice(0, -1);
    for (const one of lines) if (one !== '' && !'-+ '.includes(one[0])) throw new Error(`line ${line}: a line of a diff begins with -, + or a space`);
    const take = signs => lines.filter(one => one === '' || signs.includes(one[0])).map(one => `${one.slice(1)}\n`).join('');
    return { from: take('- '), to: take('+ ') };
  });
}

/** A text after the changes of a `diff` block. Each change has its place in the text once. */
export function changed(text, block) {
  for (const { from, to } of changesOf(block)) {
    if (from === '' || text.split(from).length !== 2) throw new Error(`line ${block.line}: the lines that go or stay stand in the file once, as one piece:\n${from}`);
    text = text.replace(from, () => to);
  }
  return text;
}

/** The file that the paragraph before a block names last, in backticks: where a change is made. */
export const fileOf = ({ before }) => [...before.matchAll(/`([\w./-]+\.\w+)`/g)].at(-1)?.[1];
