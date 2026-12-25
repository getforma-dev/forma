// Types for what the type-checked tests take from a2ui-corpus.mjs.
/** The raw schemas, judged by ajv: the first error in a value, or undefined. */
export function rawSchemas(options?: { whole?: boolean }): (definition: string) => (value: unknown) => object | undefined;
/** The Basic Catalog's own examples. */
export function readExamples(): { file: string; messages: unknown[] }[];
