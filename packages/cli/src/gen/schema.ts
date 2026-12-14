// The compiler's normalized declared-props schema types
// (packages/compiler/src/fmir-payload.ts), copied for the vendored emitter in
// props-rust.ts. tests/scaffold-page.test.ts holds both copies to the compiler's
// source, so a change there fails here until it is copied again.

export type SchemaType =
  | { kind: 'boolean' | 'string' | 'number' | 'date' }
  | { kind: 'enum'; variants: readonly string[] }
  | { kind: 'array'; element: SchemaType }
  | { kind: 'optional'; inner: SchemaType }
  | { kind: 'object'; object: number };
export interface SchemaField { name: string; file: string; line: number; column: number; type: SchemaType }
export type PropsSchema = readonly (readonly SchemaField[])[];
