/**
 * @getforma/build: the application's own sheets, `cssEntries` (the files that they name: FORMA-655).
 *
 * An address or an `@import` that no file answers stops no build, because 3.2 left every one alone: it stays as it is
 * written, and is in `left`, for one warning.
 *
 * Verified by: packages/build/tests/sheet-files.test.ts > "what built with 3.2 builds: what no file answers stays as it is written, and one warning says so"
 */
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, SourceMap, type SourceMapPayload } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { type Address, addressesIn, withAddresses } from './css-read.js';
import { cssString, fileOf, isRelative, ITS_OWN, shownPath, strayReason, withUrls, type SheetFiles, type Unanswered } from './sheet-files.js';
import type { BuildConfig } from './types.js';

/** Each sheet by its `outfile`. An address that no file answers is added to `left`. */
export async function readCssEntries(config: BuildConfig, files: SheetFiles, left: Unanswered[]): Promise<Map<string, string>> {
  const sheets = new Map<string, string>();
  for (const entry of config.cssEntries ?? []) {
    const inputs = Array.isArray(entry.input) ? entry.input : [entry.input];
    // One input: validateConfig refuses more, which Tailwind would not read.
    sheets.set(entry.outfile, entry.tailwind && inputs.length > 0 ? fromTailwind(inputs[0]!, files, left) : await joined(inputs, files, left));
  }
  return sheets;
}

/**
 * The inputs, one behind the other and as they are. Only where a file answers an address in them, a picture or another
 * sheet, are they bundled, as a sheet is that a page imports: then each address counts from the file that it stands in.
 */
async function joined(inputs: readonly string[], files: SheetFiles, left: Unanswered[]): Promise<string> {
  const texts = inputs.map(input => readFileSync(input, 'utf8')), plain = texts.join('\n');
  if (!texts.some(css => addressesIn(css).some(({ value }) => isRelative(value)))) return plain;
  const endings = new Set(['.css', ...inputs.map(input => extname(input)).filter(Boolean)]);
  let isAnswered = false;
  const { outputFiles, warnings } = await esbuild.build({
    stdin: { contents: inputs.map((_, i) => `@import "forma-input:${i}";`).join('\n'), loader: 'css', resolveDir: process.cwd() },
    bundle: true, write: false, target: 'es2022', minifyWhitespace: true, logLevel: 'silent',
    plugins: [{
      name: 'forma-css-inputs',
      setup(builder) {
        /** The sheet that an `@import` names, beside the one that says it or in a package. */
        const sheetOf = async (address: string, sheet: string): Promise<string | Unanswered> => {
          const { errors, path } = await builder.resolve(address, { kind: 'import-rule', importer: sheet, namespace: 'file', resolveDir: dirname(sheet), pluginData: ITS_OWN });
          const beside = shownPath(fileOf(address, sheet).file);
          if (errors.length > 0) return { sheet, address, reason: `there is no file ${beside}${address.startsWith('.') ? '' : ', and no installed package has it'}` };
          // What is imported is published. So no other file is, whatever a sheet names.
          if (!endings.has(extname(path))) return { sheet, address, reason: `${shownPath(path)} is no style sheet (${[...endings].join(', ')})` };
          try { accessSync(path, constants.R_OK); } catch { return { sheet, address, reason: `${shownPath(path)} cannot be read` }; }
          const reason = strayReason(path, sheet, address);
          return reason === undefined ? path : { sheet, address, reason };
        };
        builder.onResolve({ filter: /^forma-input:\d+$/ }, ({ path }) => ({ path: resolve(inputs[Number(path.split(':')[1])]!) }));
        builder.onResolve({ filter: /^/, namespace: 'file' }, async ({ kind, path, importer, pluginData }) => {
          if (pluginData === ITS_OWN) return undefined;
          if (!isRelative(path)) return { path, external: true };
          const isSheet = kind === 'import-rule', found = isSheet ? await sheetOf(path, importer) : files.addressOf(path, importer);
          if (typeof found !== 'string') { left.push(found); return { path, external: true }; }
          // The same address is that of a font which `fontDir` copies.
          if (found !== path) isAnswered = true;
          return { path: found, external: !isSheet };
        });
        // Whatever its name: only a sheet gets here.
        builder.onLoad({ filter: /^/, namespace: 'file' }, ({ path }) => ({ contents: withUrls(readFileSync(path, 'utf8')), loader: 'css' }));
      },
    }],
  });
  if (!isAnswered) return plain;
  // What the bundler has to say of the sheets is only of use where its output is what gets written.
  for (const text of await esbuild.formatMessages(warnings, { kind: 'warning', color: process.stderr.isTTY })) console.warn(text.trimEnd());
  return outputFiles[0]!.text;
}

/**
 * Locate the consuming project's installed @tailwindcss/cli entry script,
 * resolving from the current working directory. Returns null if the package
 * is not installed locally.
 */
function resolveTailwindCli(): string | null {
  try {
    const projectRequire = createRequire(join(process.cwd(), 'package.json'));
    const pkgPath = projectRequire.resolve('@tailwindcss/cli/package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      bin?: string | Record<string, string>;
    };
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.tailwindcss;
    if (!bin) return null;
    const cliPath = join(dirname(pkgPath), bin);
    return existsSync(cliPath) ? cliPath : null;
  } catch {
    return null;
  }
}

/**
 * Run @tailwindcss/cli. Requires the locally installed CLI script executed
 * with the current Node binary: no shell on any platform, so paths with spaces
 * survive and nothing is exposed to shell injection. Missing tools fail
 * locally; a build never downloads an executable (N11).
 */
function runTailwind(args: readonly string[], stdio: 'inherit' | 'pipe'): void {
  const cli = resolveTailwindCli();
  if (!cli) throw new Error('Install @tailwindcss/cli locally as a development dependency before building CSS. Forma never fetches build tools.');
  execFileSync(process.execPath, [cli, ...args], { stdio });
}

/** Whether an address that Tailwind left in its output is one of a file. It has answered an `@import` of a package itself. */
const isOwn = ({ kind, value }: Pick<Address, 'kind' | 'value'>): boolean => isRelative(value) && (kind !== 'import' || /\.css(?:[?#]|$)/i.test(value));

/**
 * Tailwind puts the sheets that its input imports into one, leaves each address as its sheet says it, and does not say
 * whose it was. Minified, it also makes one rule of two that say the same address from two folders. So where there is a
 * relative address, it runs again for the whole sheet with a source map, which has the sheet of each declaration, and
 * then once more to minify the sheet with the new addresses. Only options of its command line are used.
 *
 * Verified by: packages/build/tests/sheet-files.test.ts > "Tailwind's own tool leaves a relative address as the sheet says it, and its map names that sheet"
 */
function fromTailwind(input: string, files: SheetFiles, left: Unanswered[]): string {
  const scratch = mkdtempSync(join(tmpdir(), 'forma-css-'));
  const at = (name: string): string => join(scratch, name);
  const read = (name: string): string => readFileSync(at(name), 'utf8');
  try {
    runTailwind(['-i', input, '-o', at('plain.css'), '--minify'], 'inherit');
    const own = addressesIn(read('plain.css')).filter(isOwn);
    if (own.length === 0) return read('plain.css');

    // An older one passes over the option, or refuses it.
    try { runTailwind(['-i', input, '-o', at('whole.css'), '--map', at('whole.map')], 'pipe'); } catch { /* It has just made the sheet without it. */ }
    if (!existsSync(at('whole.map'))) {
      left.push(...own.map(({ value }) => ({ sheet: resolve(input), address: value, reason: 'the installed @tailwindcss/cli does not say which sheet has it. Install one that has the option --map' })));
      return read('plain.css');
    }
    const map = JSON.parse(read('whole.map')) as SourceMapPayload;
    const entries = new SourceMap(map);
    const texts = new Map(map.sources.map(source => resolve(scratch, source)).filter(existsSync).map(sheet => [sheet, readFileSync(sheet, 'utf8')]));
    const whole = read('whole.css').replace(/\/\*# sourceMappingURL=[^*]*\*\/\s*$/, '');
    const lines = [0, ...[...whole.matchAll(/\n/g)].map(({ index }) => index + 1)];
    let line = 0;
    const named = withAddresses(whole, ({ kind, value, start }) => {
      if (!isOwn({ kind, value })) return undefined;
      while ((lines[line + 1] ?? Infinity) <= start) line++;
      const entry = entries.findEntry(line, start - lines[line]!);
      const mapped = 'originalSource' in entry ? resolve(scratch, entry.originalSource) : undefined;
      // What Tailwind makes of a class has the place of `@tailwind utilities`. Then the sheet is the one with the
      // address in it, such as a value of `@theme`, or else a page has it in the class, and it counts from the input.
      const says = (sheet: string): boolean => { const css = texts.get(sheet) ?? ''; return css.includes(value) || addressesIn(css).some(each => each.value === value); };
      const said = [...(mapped === undefined ? [] : [mapped]), ...texts.keys()].find(says), sheet = said ?? resolve(input);
      const found = kind === 'import' ? { sheet, address: value, reason: 'Tailwind leaves an @import with url() as it is. Write it as a string, @import "./other.css"' } : files.addressOf(value, sheet);
      if (typeof found === 'string') return kind === 'url' && whole[start] !== '"' && whole[start] !== "'" ? `url(${cssString(found)})` : cssString(found);
      left.push(said === undefined ? { ...found, reason: `${found.reason}, and no sheet has this address. Tailwind made it of a class, such as bg-[url(${value})], in one of the files that it reads, a text too: search them for the address` } : found);
      return undefined;
    });
    if (named === whole) return read('plain.css');
    writeFileSync(at('named.css'), named);
    runTailwind(['-i', at('named.css'), '-o', at('short.css'), '--minify'], 'pipe');
    return read('short.css');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
