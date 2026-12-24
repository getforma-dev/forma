/** The object without its undefined members: as JSON has it, those are absent. */
export const present = <const T extends object>(members: T): T =>
  Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined)) as T;
