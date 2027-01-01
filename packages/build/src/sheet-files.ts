/**
 * @getforma/build: the pictures and fonts that a style sheet names (FORMA-655).
 *
 * `url(./images/layers.png)` in a sheet is the file beside that sheet, also where the sheet is a library's and was
 * reached by `@import`. The build writes the file to the output with the hash of its content in its name, and the sheet
 * names it there. That holds for a sheet that a page imports and for `cssEntries` alike. An address that is not relative,
 * `data:`, `https:`, `//host`, `/static/pin.png` or `#name`, stays word for word, and nothing is ever fetched.
 *
 * What a sheet names is published, and most sheets come with a package that nobody reads. So only pictures and fonts are
 * taken, and the sheet of a package gets files of installed packages alone, whatever path or link leads out of them.
 *
 * Verified by: packages/build/tests/sheet-files.test.ts
 */
import type { Plugin } from 'esbuild';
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
      const [installed] = /^.*?[\\/]node_modules[\\/]/.exec(realpathSync(sheet)) ?? [];
      if (installed !== undefined && !real.startsWith(installed)) return unanswered(`${shownPath(real)} is no file of an installed package, and the sheet of a package can name no other`);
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
        builder.onResolve({ filter: /^/, namespace: 'file' }, ({ kind, path, importer }) => {
          if (kind === 'import-rule') return path.startsWith('/') ? { path, external: true } : undefined;
          if (kind !== 'url-token') return undefined;
          if (!isRelative(path)) return { path, external: true };
          const found = this.addressOf(path, importer), watchFiles = [fileOf(path, importer).file];
          if (typeof found === 'string') return { path: found, external: true, watchFiles };
          if (!unanswered) return { errors: [{ text: `url(${path}): ${found.reason}` }], watchFiles };
          unanswered.push(found);
          return { path, external: true };
        });
        // The bundler takes `image-set("a.png" 1x)` as it is written. It means `image-set(url("a.png") 1x)`, which it reads.
        builder.onLoad({ filter: /\.css$/, namespace: 'file' }, ({ path }) => {
          const css = readFileSync(path, 'utf8');
          if (!/image-set\(/i.test(css)) return undefined;
          const contents = withAddresses(css, ({ kind, value }) => (kind === 'image' ? `url(${cssString(value)})` : undefined));
          // The class names of a module are the bundler's to change only where the one who bundles lets it.
          return { contents, loader: path.endsWith('.module.css') ? builder.initialOptions.loader?.['.module.css'] ?? 'local-css' : 'css' };
        });
      },
    };
  }
}

/** The file that a relative address leads to. `?v=4.7.0` and `#iefix` are no part of its name, and stay behind the new one. */
function fileOf(address: string, sheet: string): { file: string; rest: string } {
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

/** The refusal for all of a build's addresses without a file, each with its sheet and line. */
export function unansweredError(unanswered: readonly Unanswered[]): Error {
  const lines = unanswered.map(({ sheet, address, reason }) => {
    const css = readFileSync(sheet, 'utf8');
    const at = [...new Set(addressesIn(css).filter(({ value }) => value === address).map(({ start }) => lineAt(css, start)))];
    return `${shownPath(realpathSync(sheet))}${at.length > 0 ? `:${at.join(', ')}` : ''}  ${address}: ${reason}`.replace(/[\u0000-\u001f\u007f]/g, '?'); // A package's sheet can say anything.
  });
  return new Error(`@getforma/build: a style sheet names a file that the build cannot take
  - ${[...new Set(lines)].join('\n  - ')}
  A relative address is a file beside the sheet that says it. Correct the address, or put the file there. An address that your server answers itself begins with a slash, as in url(/static/pin.png).`);
}
