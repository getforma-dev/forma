// The examples of a README as modules, so that a test runs them as they stand there and nobody keeps a copy.
//
// An example that has a file name in its first line, as in `// chat.test.ts`, is that file. A test imports it as
// `readme:chat.test.ts`, and one example finds another by its relative name.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const NAMED = /^```tsx?\n(\/\/ (\S+\.tsx?)\b[^\n]*\n.*?)^```$/gms;

/** The named examples of a README, by their file name. */
export function namedExamples(text) {
  const examples = new Map();
  for (const [, code, name] of text.replaceAll('\r\n', '\n').matchAll(NAMED)) {
    if (examples.has(name)) throw new Error(`two examples are called ${name}`);
    examples.set(name, code);
  }
  return examples;
}

/** A plugin for Vite. `readme` is the URL of the file. */
export function readmeExamples(readme) {
  const examples = namedExamples(readFileSync(readme, 'utf8'));
  // Beside the README, so that an example finds the packages that the README's own does.
  const folder = `${fileURLToPath(new URL('readme-examples', readme)).replaceAll('\\', '/')}/`;
  return {
    name: 'readme-examples',
    enforce: 'pre',
    resolveId(source, importer = '') {
      const name = source.startsWith('readme:') ? source.slice('readme:'.length)
        : importer.replaceAll('\\', '/').startsWith(folder) && source.startsWith('./') ? source.slice(2).replace(/\.js$/, '.ts') : undefined;
      if (name === undefined) return undefined;
      if (!examples.has(name)) throw new Error(`the README has no example that begins with "// ${name}"`);
      return folder + name;
    },
    load: id => (id.startsWith(folder) ? examples.get(id.slice(folder.length)) : undefined),
  };
}
