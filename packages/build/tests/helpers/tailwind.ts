/**
 * A stand-in for @tailwindcss/cli, which is no dependency of this repository. It does with a relative address what version
 * 4.3.3 does, as it was seen with the real tool: an `@import` of a string is put in place, also out of a package; each
 * address stays as its sheet says it; `--map` writes the sheet and line of each declaration, with the whole path of the
 * sheet; `--minify` makes one rule of two neighbours that say the same. One rule is on one line here. `utilities` stands
 * for `@import "tailwindcss"`, and gives what Tailwind makes of a class in a page, which has no sheet of its own.
 */
import type { application } from './application';

export function tailwind(app: ReturnType<typeof application>, utilities = ''): void {
  app.write('node_modules/tailwindcss/index.css', utilities === '' ? '' : '@tailwind utilities;');
  app.write('node_modules/@tailwindcss/cli/package.json', '{"name":"@tailwindcss/cli","version":"0.0.0-test","bin":{"tailwindcss":"./cli.mjs"}}');
  app.write('node_modules/@tailwindcss/cli/cli.mjs', `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
const args = process.argv.slice(2), after = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
appendFileSync('tailwind.log', args.filter(arg => arg.startsWith('--')).join(' ') + '\\n');
const lines = [], sources = [];
const read = file => {
  const source = sources.push(file) - 1;
  readFileSync(file, 'utf8').split('\\n').forEach((text, line) => {
    const [, name] = /^@import ["']([^"']+)["']/.exec(text) ?? [];
    const beside = name && resolve(dirname(file), name);
    if (name) read(existsSync(beside) ? beside : resolve('node_modules', name === 'tailwindcss' ? 'tailwindcss/index.css' : name));
    else if (text.trim()) lines.push({ text: text === '@tailwind utilities;' ? ${JSON.stringify(utilities)} : text, source, line });
  });
};
read(resolve(after('-i')));
let css = lines.map(({ text }) => text + '\\n').join('');
if (args.includes('--minify')) {
  const rules = [];
  for (const { text } of lines) {
    const [, selector, block] = /^([^{@]+?)\\s*(\\{.*\\})$/.exec(text) ?? [, text, ''];
    if (block && rules.at(-1)?.block === block) rules.at(-1).selector += ',' + selector;
    else rules.push({ selector, block });
  }
  css = rules.map(({ selector, block }) => selector + block).join('');
}
if (after('--map')) {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const number = value => { let rest = value < 0 ? -value * 2 + 1 : value * 2, text = ''; do { const digit = rest % 32; rest = Math.floor(rest / 32); text += digits[digit + (rest ? 32 : 0)]; } while (rest); return text; };
  let before = { source: 0, line: 0 };
  const mappings = lines.map(at => { const text = 'A' + number(at.source - before.source) + number(at.line - before.line) + 'A'; before = at; return text; }).join(';');
  writeFileSync(after('--map'), JSON.stringify({ version: 3, sources, names: [], mappings }));
  css += '/*# sourceMappingURL=' + after('--map').split(/[\\\\/]/).at(-1) + ' */\\n';
}
writeFileSync(after('-o'), css);
`);
}
