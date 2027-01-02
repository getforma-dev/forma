/**
 * @getforma/build: the pictures and fonts that a style sheet names (FORMA-655).
 *
 * `url(./images/layers.png)` in a sheet is the file beside that sheet, also where the sheet is a library's and was
 * reached by `@import`. The build writes the file to the output with the hash of its content in its name, and the sheet
 * names it there. That holds for a sheet that a page imports and for `cssEntries` alike. An address that is not relative,
 * `data:`, `https:`, `//host`, `/static/pin.png` or `#name`, stays word for word, and nothing is ever fetched.
 *
 * Without a file, an address in a sheet that a page imports stops the build. In `cssEntries` it stays as it is written, with
 * one warning for all: before 3.3 the build left every address there alone, and a server may answer it.
 *
 * What a sheet names is published, and most sheets come with a package that nobody reads. So only pictures and fonts are
 * taken, and the sheet of a package gets files of installed packages alone, whatever path or link leads out of them. The
 * same holds for the sheets that it imports (`strayReason`).
 *
 * Verified by: packages/build/tests/sheet-files.test.ts
 */
import type { ImportKind, OnResolveResult, Plugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { addressesIn, lineAt, withAddresses } from './css-read.js';

const KINDS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico', 'cur', 'apng', 'bmp', 'woff2', 'woff', 'ttf', 'otf', 'eot'];
/** The name of a file that a sheet can bring, in the output. */
export const SHEET_FILE = new RegExp(`\\.(?:${KINDS.join('|')})$`);

/** Where forma-server serves the output. */
const SERVED = '/_assets/';

/** An address that leads to a file beside its sheet: no scheme, no host, no first slash, and more than `?a` or `#b`. */
export const isRelative = (address: string): boolean => !/^(?:[/?#]|[a-z][a-z\d+.-]*:|$)/i.test(address);

/** `address` as a string of CSS. */
export const cssString = (address: string): string => `"${address.replace(/["\\\n\r\f]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}"`;

/** An address that no file answers. */
export interface Unanswered {
  sheet: string;
  address: string;
  /** What is wrong, with the path that was looked at. */
  reason: string;
}

/** A path as messages show it: from the folder of the build, with slashes. */
export const shownPath = (path: string): string => (relative(process.cwd(), path) || path).split(sep).join('/');

/** Whether `file` is in `folder`. Both are real paths, as `realpathSync.native` gives them: with the letters that the disk has. */
export const isInside = (file: string, folder: string): boolean => file.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** The folder that has the `node_modules` with `path`, with its links followed, or nothing for what is the application's. */
const homeOf = (path: string): string | undefined => /^(.*?[\\/])node_modules[\\/]/.exec(realpathSync.native(path))?.[1];

/**
 * Why `sheet` cannot bring `file`, its `address`: the sheet of a package brings files of installed packages and no other.
 * Those are in the `node_modules` of a folder above it, or in a package that is linked there from another `node_modules`,
 * as pnpm does, where the address begins with its name. A package that is linked from the application's own folders, as in a
 * workspace, is the application's own, and so may the application itself be: it brings what it likes, and no package brings it.
 */
export function strayReason(file: string, sheet: string, address: string): string | undefined {
  const real = realpathSync.native(file), [named] = /^(?:@[\w.~-]+\/)?[\w~-][\w.~-]*(?=\/)/.exec(address) ?? [];
  let above = homeOf(sheet);
  for (let folder; above !== undefined && above !== folder; above = dirname(folder)) {
    folder = above;
    const installed = join(folder, 'node_modules'), linked = named && join(installed, named);
    if (isInside(real, installed) || (linked && existsSync(linked) && homeOf(linked) !== undefined && isInside(real, realpathSync.native(linked)))) return undefined;
  }
  return above && `${shownPath(real)} is no file of an installed package, and the sheet of a package can name no other`;
}

/** Marks the question of a plugin for the bundler's own answer. */
export const ITS_OWN = Symbol();

export class SheetFiles {
  /** The files by their names in the output. */
  readonly files = new Map<string, Uint8Array>();
  /** By the path of a file, its name in the output. A production build bundles more than once, and each time reads the same. */
  private readonly read = new Map<string, string>();

  /** `fontDir` is the folder whose `.woff2` files the build copies under their own names. */
  constructor(private readonly fontDir: string | undefined, private readonly watch = false) {}

  /** What `sheet` has to say for its relative `address`, or why no file answers it. */
  addressOf(address: string, sheet: string): string | Unanswered {
    const { file, rest } = fileOf(address, sheet);
    const unanswered = (reason: string): Unanswered => ({ sheet, address, reason });
    try {
      const real = realpathSync(file);
      if (!statSync(real).isFile()) return unanswered(`${shownPath(file)} is not a file`);
      if (!SHEET_FILE.test(file.toLowerCase())) return unanswered(`${shownPath(file)} is neither a picture nor a font (${KINDS.join(', ')})`);
      const stray = strayReason(real, sheet, address);
      if (stray !== undefined) return unanswered(stray);
      // A page preloads the copy. Under a second name the browser would load the same font twice. `native` spells the name
      // as the folder does, where a file system ignores case and the address has another.
      if (this.copies(real)) return SERVED + encodeURIComponent(basename(realpathSync.native(real))) + rest;
      return SERVED + this.nameOf(real, file) + rest;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? String(error);
      if (!['ENOENT', 'ENOTDIR'].includes(code)) return unanswered(`${shownPath(file)} cannot be read (${code})`);
    }
    // The output is one folder, so the name of a font that `fontDir` copies there has always led to it.
    const [, name] = /^(?:\.\/)?([^/?#]+)/.exec(address) ?? [];
    const copy = this.fontDir !== undefined && name !== undefined && basename(file) === decoded(name) ? join(this.fontDir, decoded(name)) : undefined;
    return copy !== undefined && existsSync(copy) && readdirSync(this.fontDir!).includes(basename(copy)) && this.copies(realpathSync(copy)) ? address : unanswered(`there is no file ${shownPath(file)}`);
  }

  /** Whether the build copies this font from `fontDir` under its own name. */
  private copies(real: string): boolean {
    return this.fontDir !== undefined && real.endsWith('.woff2') && existsSync(this.fontDir) && dirname(real) === realpathSync(this.fontDir);
  }

  /**
   * The name in the output: that of the file in plain letters, so that it is the same in an address, and the hash. In small
   * ones, because two names that differ in nothing else are one file on many systems, and a server compares them exactly.
   */
  private nameOf(real: string, file: string): string {
    const known = this.watch ? undefined : this.read.get(file);
    if (known !== undefined) return known;
    const bytes = readFileSync(real);
    const ending = extname(file);
    const plain = basename(file, ending).replace(/[^\w-]+/g, '-').slice(0, 100).toLowerCase();
    const name = `${plain}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}${ending.toLowerCase()}`;
    this.files.set(name, bytes);
    this.read.set(file, name);
    return name;
  }

  /** Those of the files that `css` names, as the build wrote it. */
  namedIn(css: string): string[] {
    return [...this.files.keys()].filter(name => css.includes(SERVED + name));
  }

  writeTo(folder: string): void {
    for (const [name, bytes] of this.files) writeFileSync(join(folder, name), bytes);
  }

  /**
   * For the bundler. An address without a file is added to `unanswered` and the bundling goes on, so that all of them
   * are known at its end. Without that list, as on a save in watch mode, it is an error of the bundler at its place.
   */
  plugin(unanswered?: Unanswered[]): Plugin {
    return {
      name: 'forma-sheet-files',
      setup: builder => {
        /** What a package's sheet imports, or has a class from (`composes`), when it is not the package's to bring. */
        const refusal = async (path: string, sheet: string, kind: ImportKind): Promise<OnResolveResult | undefined> => {
          const found = await builder.resolve(path, { kind, importer: sheet, namespace: 'file', resolveDir: dirname(sheet), pluginData: ITS_OWN });
          // What is not found has the bundler's own message.
          const reason = found.errors.length > 0 || found.external || found.namespace !== 'file' ? undefined : strayReason(found.path, sheet, path);
          if (reason === undefined) return undefined;
          if (!unanswered) return { errors: [{ text: `${path}: ${reason}` }] };
          unanswered.push({ sheet, address: path, reason });
          return { path, external: true };
        };
        builder.onResolve({ filter: /^/, namespace: 'file' }, ({ kind, path, importer, pluginData }) => {
          if (pluginData === ITS_OWN) return undefined;
          if (kind === 'import-rule' && path.startsWith('/')) return { path, external: true };
          if (kind === 'import-rule' || kind === 'composes-from') return homeOf(importer) === undefined ? undefined : refusal(path, importer, kind);
          if (kind !== 'url-token') return undefined;
          if (!isRelative(path)) return { path, external: true };
          const found = this.addressOf(path, importer), watchFiles = [fileOf(path, importer).file];
          if (typeof found === 'string') return { path: found, external: true, watchFiles };
          if (!unanswered) return { errors: [{ text: `url(${path}): ${found.reason}` }], watchFiles };
          unanswered.push(found);
          return { path, external: true };
        });
        builder.onLoad({ filter: /\.css$/, namespace: 'file' }, ({ path }) => {
          const css = readFileSync(path, 'utf8');
          if (!/image-set\(/i.test(css)) return undefined;
          return { contents: withUrls(css), loader: path.endsWith('.module.css') ? 'local-css' : 'css' };
        });
      },
    };
  }
}

/** The bundler takes `image-set("a.png" 1x)` as it is written. It means `image-set(url("a.png") 1x)`, which it reads. */
export const withUrls = (css: string): string => withAddresses(css, ({ kind, value }) => (kind === 'image' ? `url(${cssString(value)})` : undefined));

/** The file that a relative address leads to. `?v=4.7.0` and `#iefix` are no part of its name, and stay behind the new one. */
export function fileOf(address: string, sheet: string): { file: string; rest: string } {
  const [, path = '', rest = ''] = /^([^?#]*)([^]*)$/.exec(address) ?? [];
  return { file: resolve(dirname(realpathSync(sheet)), decoded(path)), rest };
}

/** An address is written with `%20`, and the name of its file is not. */
function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** One line for each address, with its sheet and the lines on which it stands there. */
function linesOf(unanswered: readonly Unanswered[], more: (address: string) => string = () => ''): string {
  const found = unanswered.map(({ sheet, address, reason }) => {
    const css = readFileSync(sheet, 'utf8'), path = shownPath(realpathSync(sheet));
    const at = [...new Set(addressesIn(css).filter(({ value }) => value === address).map(({ start }) => lineAt(css, start)))];
    const text = `${path}${at.length > 0 ? `:${at.join(', ')}` : ''}  ${address}: ${reason}${more(address)}`.replace(/[\u0000-\u001f\u007f]/g, '?'); // A package's sheet can say anything.
    return { path, line: at[0] ?? 0, text };
  });
  // The bundler reads sheets side by side, so they come in any order.
  found.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
  return [...new Set(found.map(({ text }) => text))].join('\n  - ');
}

/** The refusal for the sheets that pages import. */
export const unansweredError = (unanswered: readonly Unanswered[]): Error => new Error(`@getforma/build: a style sheet names a file that the build cannot take
  - ${linesOf(unanswered)}
  A relative address is a file beside the sheet that says it. Correct the address, or put the file there. An address that your server answers itself begins with a slash, as in url(/static/pin.png).`);

/** What a browser asks for when a sheet of the output says `address`. */
function askedFor(address: string): string {
  const server = 'http://localhost';
  return URL.canParse(address, server + SERVED) ? new URL(address, server + SERVED).href.replace(server, '') : address;
}

/** The one warning for the addresses in `cssEntries` that stay as they are. */
export const leftWarning = (left: readonly Unanswered[]): string => `cssEntries: the build has no file for these addresses, and leaves them as they are written
  - ${linesOf(left, address => `. A browser will ask for ${askedFor(address)}`)}
  Where your server answers what the browser asks for, write that in the sheet, with its slash in front, and the build says nothing of it. Where it does not, correct the address, or put the file there.`;
