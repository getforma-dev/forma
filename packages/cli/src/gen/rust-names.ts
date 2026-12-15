// The names a Rust source already gives a meaning, read from its code (a
// source whose comments and strings are blanked): what its `use` declarations
// bring in, the items it declares, and any other name that stands for a value.

/** The surrounding Rust block, from its opening brace through its closing brace. */
interface Scope {
  start: number;
  end: number;
}

/** One leaf of a `use` declaration. */
interface UseLeaf {
  /** The name it brings into scope; `*` for a glob. */
  name: string;
  /** The path it names, without a leading `::`; a glob's is what it opens. */
  path: string;
  /** The declaration, as one line. */
  statement: string;
  /** Absent for a module-level import. */
  scope?: Scope;
}

/** A `use` declaration: where an item may start, at a line's start or after another item or an attribute. */
const USE = /(?<=^|[;{}\]])[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?use\s+[^;]*;/gm;

/** The leaves of the `use` declarations: an `as` alias instead of its path's name, a `self` leaf as the module it names. */
function useLeaves(source: string): UseLeaf[] {
  const leaves: UseLeaf[] = [];
  const blocks: Scope[] = [];
  let offset = 0;
  function advance(to: number): void {
    for (; offset < to; offset++) {
      if (source[offset] === '{') blocks.push({ start: offset, end: source.length });
      if (source[offset] === '}') {
        const block = blocks.pop();
        if (block) block.end = offset;
      }
    }
  }
  for (const m of source.matchAll(USE)) {
    advance(m.index);
    const scope = blocks.at(-1);
    // Braces in this declaration group leaves of the use tree.
    offset = m.index + m[0].length;
    const statement = m[0].trim().replace(/\s+/g, ' ');
    const body = m[0].replace(/\/\/[^\n]*/g, '').replace(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+/, '');
    const tokens = (body.match(/(?:r#)?[A-Za-z_][A-Za-z0-9_]*|::|[{},*]/g) ?? []).map((t) => t.replace(/^r#/, ''));
    // The path of each brace that is open, and of the leaf being read.
    const open: string[][] = [];
    let path: string[] = [];
    let pending = false;
    const leaf = (name: string | undefined) => {
      if (name !== undefined) leaves.push({ name, path: path.join('::'), statement, scope });
      pending = false;
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t === '::') pending = false;
      else if (t === '*') leaf('*');
      else if (t === '{') {
        open.push(path);
        path = [...path];
        pending = false;
      } else if (t === ',' || t === '}') {
        if (pending) leaf(path.at(-1));
        if (t === '}') open.pop();
        path = [...(open.at(-1) ?? [])];
      } else if (t === 'as') leaf(tokens[++i]);
      else {
        // `self` in a tree is the module the tree opens.
        if (t !== 'self' || path.length === 0) path.push(t);
        pending = true;
      }
    }
    if (pending) leaf(path.at(-1));
  }
  advance(source.length);
  return leaves;
}

/** A module-level import is always visible. A block import can only shadow an edit in its own block. */
function visibleAt(scope: Scope | undefined, sites: readonly number[]): boolean {
  return !scope || sites.some((at) => scope.start < at && at <= scope.end);
}

/** Imports visible at the edit sites. An alias gives its own name. Globs and `as _` give none. */
export function useNames(source: string, sites: readonly number[] = []): Map<string, string> {
  const names = new Map<string, string>();
  for (const { name, statement, scope } of useLeaves(source)) {
    if (visibleAt(scope, sites) && name !== '_' && name !== '*' && !names.has(name)) names.set(name, statement);
  }
  return names;
}

/** Those of `paths` (`axum::extract::State`) that no `use` declaration of the file's own level imports, by its own name. */
export function notImported(source: string, paths: readonly string[]): string[] {
  const top = useLeaves(source).filter((leaf) => !leaf.scope);
  const brings = (leaf: UseLeaf, path: string): boolean => {
    const cut = path.lastIndexOf('::');
    const [parent, name] = [path.slice(0, cut), path.slice(cut + 2)];
    // axum's http is the http crate.
    const from = leaf.path.replace(/^http(?=::|$)/, 'axum::http');
    if (leaf.name === '*') return from === parent;
    if (leaf.name !== name) return false;
    // Forma's crates give some names from more than one module, and one from both crates.
    return from === path || (/^forma_/.test(path) && /^forma_(?:server|ir)::/.test(from) && from.endsWith(`::${name}`));
  };
  return paths.filter((path) => !top.some((leaf) => brings(leaf, path)));
}

/** The items a Rust source declares at any depth (fn, const, static, struct, enum, type, mod, trait, union, macro), by name. */
export function itemNames(source: string): Map<string, string> {
  const names = new Map<string, string>();
  const items = /\b(fn|const|static|struct|enum|type|mod|trait|union)\s+(?:mut\s+)?((?:r#)?[A-Za-z_][A-Za-z0-9_]*)|\bmacro_rules!\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const m of source.matchAll(items)) {
    const name = (m[2] ?? m[3]!).replace(/^r#/, '');
    if (!names.has(name)) names.set(name, m[3] !== undefined ? `macro_rules! ${name}` : `${m[1]} ${name}`);
  }
  return names;
}

/** References inside a block with its own import of the name still resolve to that import after the page is added. */
export function outsideLocalImports(source: string, name: string, sites: readonly number[]): string {
  const blocks = useLeaves(source)
    .filter((leaf) => leaf.name === name && !visibleAt(leaf.scope, sites))
    .map((leaf) => leaf.scope!)
    .sort((a, b) => a.start - b.start);
  if (!blocks.length) return source;
  const kept: string[] = [];
  let start = 0;
  for (const block of blocks) {
    if (block.start < start) continue; // Already covered by an enclosing block.
    kept.push(source.slice(start, block.start), '{}');
    start = block.end + 1;
  }
  return kept.join('') + source.slice(start);
}

/**
 * Whether a name stands for a value in Rust code: where a pattern of any kind
 * binds it, or where what was bound is used. A handler of that name would be
 * shadowed by it. Where it names a field, a part of a path, a macro, an
 * argument by name, or stands in an attribute or a `use`, it is no value's.
 */
export function usedAsValue(source: string, name: string): boolean {
  const code = source.replace(USE, '');
  const open: string[] = [];
  let attributes = 0;
  const next = /\s*(?:(:)(?!:)|(=)(?![=>]))/y;
  // One pass: the brackets as they open and close, and the name.
  for (const m of code.matchAll(new RegExp(`#!?\\[|[([{}\\])]|(?<![\\w.$']|::)${name}(?!\\w|::|!(?!=))`, 'g'))) {
    const token = m[0];
    if (token !== name) {
      if (token.startsWith('#')) attributes++;
      if (/[([{]$/.test(token)) open.push(token);
      else if (open.pop()?.startsWith('#')) attributes--;
      continue;
    }
    if (attributes > 0) continue;
    next.lastIndex = m.index + name.length;
    const [, colon, equals] = next.exec(code) ?? [];
    const before = code.slice(Math.max(0, m.index - 12), m.index);
    const bound = /\b(?:let|mut|ref)\s+$|\|\s*$/.test(before);
    const inner = open.at(-1);
    if (!bound && ((colon && inner === '{') || (equals && (inner === '(' || inner === '[')))) continue;
    return true;
  }
  return false;
}
