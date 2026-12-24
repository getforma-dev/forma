/** The object without its undefined members: as JSON has it, those are absent. */
export const present = <const T extends object>(members: T): T =>
  Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined)) as T;

/** Whether `value` is an object or a list. */
export const isContainer = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Whether objects and arrays nest more than `levels` deep in `value`. It looks no deeper than that. */
export const nestsDeeper = (value: unknown, levels: number): boolean =>
  isContainer(value) && (levels < 1 || Object.values(value).some(item => nestsDeeper(item, levels - 1)));

/** The keys of a JSON Pointer. The empty key, for the whole value, comes first. */
export const keysOf = (pointer: string): string[] => pointer.split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
