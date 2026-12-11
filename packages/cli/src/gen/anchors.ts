// Anchors: each edit site in src/main.rs and admin/build.ts is the one line
// that matches a pattern taken from the 3.2.0 templates (plan §5:
// main.rs:19-30, 62-94, 108-114). A pattern that matches no line or more than
// one is a miss; the generator then writes nothing and refuses with CLI-004,
// printing what to place by hand (page.ts).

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
  /** Where the snippet goes, for a person placing it by hand. */
  where: string;
  snippet: string;
}

export function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

/** The indexes of the lines that match the anchor. */
export function matches(lines: readonly string[], anchor: Anchor): number[] {
  const out: number[] = [];
  lines.forEach((line, i) => {
    if (anchor.test(line)) out.push(i);
  });
  return out;
}

/**
 * The line that closes the block an anchor line opens: the first later line at
 * the anchor's indentation that starts with `}`, `]` or `)`. -1 when none.
 */
export function blockEnd(lines: readonly string[], start: number): number {
  const indent = indentOf(lines[start]!);
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === '') continue;
    if (indentOf(line) === indent && /^[}\])]/.test(line.slice(indent.length))) return i;
    if (indentOf(line).length < indent.length) return -1;
  }
  return -1;
}

/** The indentation of a block's entries: its last entry's, else the closing line's plus two spaces. */
export function entryIndent(lines: readonly string[], start: number, end: number): string {
  for (let i = end - 1; i > start; i--) if (lines[i]!.trim() !== '') return indentOf(lines[i]!);
  return `${indentOf(lines[end]!)}  `;
}

/** The anchors, by site. */
export const ANCHORS = Object.freeze({
  appState: { file: 'src/main.rs', shown: 'struct AppState {', test: (l: string) => l.trim() === 'struct AppState {' },
  propsImport: { file: 'src/main.rs', shown: 'use forma_ir::PageProps;', test: (l: string) => l.trim() === 'use forma_ir::PageProps;' },
  finalize: { file: 'src/main.rs', shown: 'pages.finalize()', test: (l: string) => /^\s*pages\.finalize\(\)/.test(l) },
  stateLiteral: { file: 'src/main.rs', shown: 'Arc::new(AppState {', test: (l: string) => /Arc::new\(AppState \{\s*$/.test(l) },
  favicon: { file: 'src/main.rs', shown: '.route("/favicon.ico", get(favicon))', test: (l: string) => l.includes('.route("/favicon.ico", get(favicon))') },
  faviconFn: { file: 'src/main.rs', shown: 'async fn favicon(', test: (l: string) => /^async fn favicon\(/.test(l) },
  entryPoints: { file: 'admin/build.ts', shown: 'entryPoints: [', test: (l: string) => /(^|[^A-Za-z])entryPoints: \[\s*$/.test(l) },
  routes: { file: 'admin/build.ts', shown: 'routes: {', test: (l: string) => /(^|[^A-Za-z])routes: \{\s*$/.test(l) },
  ssrEntryPoints: { file: 'admin/build.ts', shown: 'ssrEntryPoints: {', test: (l: string) => /(^|[^A-Za-z])ssrEntryPoints: \{\s*$/.test(l) },
} satisfies Record<string, Anchor>);
