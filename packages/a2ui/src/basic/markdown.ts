// A small part of Markdown, read into a tree of elements and texts. No HTML, no picture, no link: what they say is
// text. The time is in proportion to the length of the text, whatever is in it.

export interface MarkdownElement {
  readonly tag: 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'ul' | 'ol' | 'li' | 'pre' | 'code' | 'em' | 'strong';
  readonly nodes: (MarkdownElement | string)[];
  /** The first number of an ordered list, where it is not 1. */
  start?: number;
}
type Tag = MarkdownElement['tag'];
type Nodes = MarkdownElement['nodes'];

/** Marks inside marks, and lists inside lists. What is deeper is text, or stands on the last level. */
export const MAX_NESTING = 8;

const HEADING = /^ {0,3}(#{1,6})[ \t]+(?=\S)/;
const ITEM = /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])[ \t]+(?=\S)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Reads a text. `made` hears of each element before it is made, and may throw to stop. */
export function readMarkdown(text: string, made: () => void): Nodes {
  const element = (tag: Tag, nodes: Nodes = []): MarkdownElement => {
    made();
    return { tag, nodes };
  };
  const blocks: Nodes = [];
  /** The lines of the paragraph, the heading or the item that is being read, and where its nodes go. */
  let lines: string[] = [];
  let into: Nodes | undefined;
  /** The lists that are open, from the outside in. */
  let lists: { indent: number; list: MarkdownElement }[] = [];

  const end = (): void => {
    if (into !== undefined) append(into, readInline(lines.join('\n'), element));
    [lines, into] = [[], undefined];
  };
  const endLists = (): void => {
    end();
    lists = [];
  };
  const all = text.split(/\r\n?|\n/);
  for (let at = 0; at < all.length; at++) {
    const line = all[at]!;
    const fence = FENCE.exec(line)?.[1];
    // The name of a language has no backtick. With one, it is code in a line of text.
    if (fence !== undefined && !(fence.startsWith('`') && line.trimStart().slice(fence.length).includes('`'))) {
      endLists();
      const code: string[] = [];
      while (++at < all.length && !(FENCE.exec(all[at]!)?.[1]?.startsWith(fence) && /^[`~]+$/.test(all[at]!.trim()))) code.push(all[at]!);
      // A block without a line holds no text, so that a page and a server have the same nodes in it.
      blocks.push(element('pre', [element('code', [code.join('\n')].filter(Boolean))]));
      continue;
    }
    if (line.trim() === '') {
      // A list goes on after an empty line, a paragraph does not.
      end();
      continue;
    }
    const [marks, level] = HEADING.exec(line) ?? [];
    if (marks !== undefined && level !== undefined) {
      endLists();
      const heading = element(`h${level.length}` as Tag);
      blocks.push(heading);
      append(heading.nodes, readInline(withoutClosing(line.slice(marks.length).trimEnd()), element));
      continue;
    }
    const item = ITEM.exec(line);
    if (item !== null) {
      end();
      const [mark, space = '', number] = item;
      const indent = space.replaceAll('\t', '    ').length;
      const tag = number === undefined ? 'ul' : 'ol';
      while (lists.length > 1 && lists.at(-1)!.indent > indent) lists.pop();
      let open = lists.at(-1);
      // Two more than the list it is in begin one inside it.
      const isInside = open !== undefined && indent > open.indent + 1 && lists.length < MAX_NESTING;
      if (open === undefined || isInside || open.list.tag !== tag) {
        const list = element(tag);
        if (number !== undefined && Number(number) !== 1) list.start = Number(number);
        if (open !== undefined && !isInside) lists.pop();
        const around = lists.at(-1)?.list.nodes.at(-1);
        (typeof around === 'object' ? around.nodes : blocks).push(list);
        open = { indent, list };
        lists.push(open);
      }
      const entry = element('li');
      open.list.nodes.push(entry);
      [lines, into] = [[line.slice(mark.length)], entry.nodes];
      continue;
    }
    if (into === undefined) {
      // After an empty line, text at the margin is no longer part of the list.
      const last = /^[ \t]/.test(line) ? lists.at(-1)?.list.nodes.at(-1) : undefined;
      if (typeof last !== 'object') lists = [];
      const paragraph = element('p');
      (typeof last === 'object' ? last.nodes : blocks).push(paragraph);
      into = paragraph.nodes;
    }
    lines.push(line.trim());
  }
  end();
  return blocks;
}

/** A heading may be closed with the marks it was opened with. */
function withoutClosing(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end -= 1;
  return end < text.length && (end === 0 || /\s/.test(text[end - 1]!)) ? text.slice(0, end).trimEnd() : text;
}

/** Marks that may turn out to open something. `size` is 1 for emphasis and 2 for strong. */
interface Open {
  readonly mark: '*' | '_' | '[';
  size: number;
  /** What the marks are when nothing closes them. */
  readonly text: string;
  readonly nodes: Nodes;
}

/** The address of a link or of a picture, right after its text. It is not used. */
const TARGET = /\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"]*")?\)/y;
/** A letter or a digit, by the property that the standard library of Rust has too: a server reads the same. */
const WORD = /[\p{Alpha}\p{N}]/u;
const SPACE = /\s/;

function readInline(text: string, element: (tag: Tag, nodes: Nodes) => MarkdownElement): Nodes {
  const root: Nodes = [];
  const open: Open[] = [];
  /** For each length of a run of backticks, where the runs are that are still ahead. The next one is last. */
  const ticks = new Map<number, number[]>();
  for (const { 0: { length }, index } of [...text.matchAll(/`+/g)].reverse()) {
    if (!ticks.has(length)) ticks.set(length, []);
    ticks.get(length)!.push(index);
  }
  let plain = '';

  const nodes = (): Nodes => open.at(-1)?.nodes ?? root;
  const flush = (): void => {
    if (plain !== '') append(nodes(), [plain]);
    plain = '';
  };
  /** Closes what is open down to `depth`: it was only text. */
  const giveUp = (depth: number): void => {
    flush();
    while (open.length > depth) {
      const { mark, size, text, nodes: inner } = open.pop()!;
      append(nodes(), [mark === '[' ? text : mark.repeat(size), ...inner]);
    }
  };
  /** The innermost mark of a kind that is open, or -1. */
  const lastOpen = (mark: string): number => {
    let at = open.length - 1;
    while (at >= 0 && open[at]!.mark !== mark) at -= 1;
    return at;
  };
  const push = (mark: Open['mark'], size: number, text = ''): void => {
    flush();
    open.push({ mark, size, text, nodes: [] });
  };

  /** Closes emphasis with some of the `length` marks that are there, as CommonMark does. Gives how many it took. */
  const close = (mark: string, length: number): number => {
    const at = lastOpen(mark);
    if (at < 0) return 0;
    const found = open[at]!;
    const around = open[at - 1];
    const size = Math.min(2, length);
    // `***a** b*`: the three were opened as two and one, and are closed as one and two.
    if (found.size !== size && around?.mark === mark && around.size === size && around.nodes.length === 0) [found.size, around.size] = [size, found.size];
    giveUp(at + 1);
    open.pop();
    const taken = Math.min(size, found.size);
    const inner = element(taken === 2 ? 'strong' : 'em', found.nodes);
    // `**a* b*`: one of the two is still open.
    if (taken < found.size) open.push({ ...found, size: found.size - taken, nodes: [inner] });
    else append(nodes(), [inner]);
    return taken;
  };

  for (let at = 0; at < text.length;) {
    const char = text[at]!;
    if (char === '\\' && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? '')) {
      plain += text[at + 1];
      at += 2;
      continue;
    }
    if (char === '`') {
      const length = runAt(text, at);
      const from = at + length;
      const ahead = ticks.get(length) ?? [];
      while (ahead.length > 0 && ahead.at(-1)! < from) ahead.pop();
      const to = ahead.at(-1);
      if (to === undefined) {
        plain += text.slice(at, from);
        at = from;
      } else {
        const code = text.slice(from, to);
        flush();
        // One space on each side leaves room for a backtick, and is no part of the code.
        nodes().push(element('code', [code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '' ? code.slice(1, -1) : code]));
        at = to + length;
      }
      continue;
    }
    if (char === '*' || char === '_') {
      const length = runAt(text, at);
      const [before, after] = [text[at - 1] ?? ' ', text[at + length] ?? ' '];
      // A line under a word, as in `snake_case`, is no mark.
      const inWord = char === '_' && WORD.test(before) && WORD.test(after);
      let left = length;
      if (!SPACE.test(before) && !inWord) for (let taken = 1; left > 0 && taken > 0; left -= taken) taken = close(char, left);
      const opens = !SPACE.test(after) && !inWord;
      const room = opens ? MAX_NESTING - open.length : 0;
      // The ones that find no room come first, so that the others stand at the word.
      const spare = Math.max(0, left - room * 2);
      plain += char.repeat(opens ? spare : left);
      if (opens) for (left -= spare; left > 0; left -= 2) push(char, Math.min(2, left));
      at += length;
      continue;
    }
    if ((char === '[' || (char === '!' && text[at + 1] === '[')) && open.length < MAX_NESTING) {
      const mark = char === '[' ? '[' : '![';
      push('[', 1, mark);
      at += mark.length;
      continue;
    }
    if (char === ']') {
      const depth = lastOpen('[');
      TARGET.lastIndex = at;
      const target = depth < 0 ? undefined : TARGET.exec(text)?.[0];
      if (target !== undefined) {
        giveUp(depth + 1);
        const { nodes: inner } = open.pop()!;
        append(nodes(), inner);
        at += target.length;
        continue;
      }
      // Brackets around a word are only that.
      if (depth >= 0) giveUp(depth);
    }
    plain += char;
    at += 1;
  }
  giveUp(0);
  return root;
}

/** Adds nodes, with one text where two meet. */
export function append(nodes: Nodes, more: Nodes): void {
  for (const node of more) {
    const last = nodes.at(-1);
    if (typeof node === 'string' && typeof last === 'string') nodes[nodes.length - 1] = last + node;
    else if (node !== '') nodes.push(node);
  }
}

/** How often the character at `at` stands there in a row. */
function runAt(text: string, at: number): number {
  let end = at + 1;
  while (text[end] === text[at]) end += 1;
  return end - at;
}
