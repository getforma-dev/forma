// Anchors: each edit site in src/main.rs and admin/build.ts is the one line
// that matches a pattern taken from the 3.2.0 templates (plan §5:
// main.rs:19-30, 62-94, 108-114). A pattern that matches no line or more than
// one is a miss; the generator then writes nothing and refuses with CLI-004,
// printing all that is to be placed by hand (page.ts). A line of a comment is no match.

export interface Anchor {
  /** Root-relative file. */
  file: string;
  /** The text shown for the anchor in a refusal. */
  shown: string;
  test(line: string): boolean;
}

export interface AnchorMiss {
  file: string;
  anchor: string;
  /** How many lines matched (0, or more than 1). */
  found: number;
  /** Where the line's code goes, for a person placing it by hand. */
  where: string;
}

export function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

/** A file's lines, and the same lines with the comments (in Rust, the strings too) turned to spaces. */
export interface Source {
  lines: readonly string[];
  code: readonly string[];
}

/** The indexes of the lines that match the anchor; one in a comment or a string is none. */
export function matches(source: Source, anchor: Anchor): number[] {
  const out: number[] = [];
  source.lines.forEach((line, i) => {
    const at = indentOf(line).length;
    if (anchor.test(line) && source.code[i]![at] === line[at]) out.push(i);
  });
  return out;
}

/**
 * The line that closes the block an anchor line opens: the first later line at
 * the anchor's indentation that starts with `}`, `]` or `)`. -1 when none.
 */
export function blockEnd(source: Source, start: number): number {
  const indent = indentOf(source.lines[start]!);
  for (let i = start + 1; i < source.lines.length; i++) {
    const line = source.code[i]!;
    if (line.trim() === '') continue;
    if (indentOf(line) === indent && /^[}\])]/.test(line.slice(indent.length))) return i;
    if (indentOf(line).length < indent.length) return -1;
  }
  return -1;
}

/** A Rust file, and for each of its lines whether it starts inside a comment or a string. */
export interface RustSource extends Source {
  inside: readonly boolean[];
}

/** The first line of the item that stands at a line: the attributes and comments right above it are its own, and a blank line inside one is no end of it. */
export function itemStart(source: RustSource, line: number): number {
  const blank = (i: number) => source.lines[i]!.trim() === '' && !source.inside[i];
  let at = line;
  while (at > 0 && !blank(at - 1) && !/[};]$/.test(source.code[at - 1]!.trim())) at--;
  // A comment that starts after the code above it ends first.
  while (source.inside[at]) at++;
  return at;
}

/** A block: the line that opens it and the line that closes it. */
export interface Block {
  start: number;
  end: number;
}

/**
 * The line before which a new entry of a block goes: the block's end. Where
 * the last entry has no comma after it, it goes first instead, since the new
 * entry ends with one.
 */
export function entryPlace(source: Source, block: Block): number {
  for (let i = block.end - 1; i > block.start; i--) {
    const line = source.code[i]!.trim();
    if (line !== '') return line.endsWith(',') ? block.end : block.start + 1;
  }
  return block.end;
}

/** The indentation of a block's entries: its last entry's, else the closing line's plus two spaces. */
export function entryIndent(source: Source, block: Block): string {
  for (let i = block.end - 1; i > block.start; i--) if (source.code[i]!.trim() !== '') return indentOf(source.lines[i]!);
  return `${indentOf(source.lines[block.end]!)}  `;
}

/** The anchors, by site. */
export const ANCHORS = Object.freeze({
  appState: { file: 'src/main.rs', shown: 'struct AppState {', test: (l: string) => l.trim() === 'struct AppState {' },
  finalize: { file: 'src/main.rs', shown: 'pages.finalize()', test: (l: string) => /^\s*pages\.finalize\(\)/.test(l) },
  stateLiteral: { file: 'src/main.rs', shown: 'Arc::new(AppState {', test: (l: string) => /Arc::new\(AppState \{\s*$/.test(l) },
  favicon: { file: 'src/main.rs', shown: '.route("/favicon.ico", get(favicon))', test: (l: string) => l.includes('.route("/favicon.ico", get(favicon))') },
  faviconFn: { file: 'src/main.rs', shown: 'async fn favicon(', test: (l: string) => /^async fn favicon\(/.test(l) },
  entryPoints: { file: 'admin/build.ts', shown: 'entryPoints: [', test: (l: string) => /(^|[^A-Za-z])entryPoints: \[\s*$/.test(l) },
  routes: { file: 'admin/build.ts', shown: 'routes: {', test: (l: string) => /(^|[^A-Za-z])routes: \{\s*$/.test(l) },
  ssrEntryPoints: { file: 'admin/build.ts', shown: 'ssrEntryPoints: {', test: (l: string) => /(^|[^A-Za-z])ssrEntryPoints: \{\s*$/.test(l) },
} satisfies Record<string, Anchor>);
