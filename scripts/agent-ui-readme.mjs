// The examples of a page of documentation by their names, so that a test runs them as they stand there and nobody
// keeps a copy. An example that has a file name in its first line, as in `// chat.ts`, is that file.
const NAMED = /^```tsx?\n(\/\/ (\S+\.tsx?)\b[^\n]*\n.*?)^```$/gms;

/** The named examples of a README or a guide, by their file name. */
export function namedExamples(text) {
  const examples = new Map();
  for (const [, code, name] of text.replaceAll('\r\n', '\n').matchAll(NAMED)) {
    if (examples.has(name)) throw new Error(`two examples are called ${name}`);
    examples.set(name, code);
  }
  return examples;
}
