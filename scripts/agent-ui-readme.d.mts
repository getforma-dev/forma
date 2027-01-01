export function namedExamples(text: string): Map<string, string>;
export function readmeExamples(readme: URL): {
  name: string;
  enforce: 'pre';
  resolveId(source: string, importer?: string): string | undefined;
  load(id: string): string | undefined;
};
