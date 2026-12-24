/** The protocol version this package implements, and declares on every request. */
export const AG_UI_PROTOCOL_VERSION = '1.0';

/** `MAJOR.MINOR` as two numbers, because 1.10 is newer than 1.9. */
const read = (version: string): number[] | undefined => /^(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);

/**
 * The warning for a version the producer declares, when it is newer than ours or cannot be read. The run goes on:
 * what a newer version added is unknown to enforcement, which removes it. No declaration means a current producer.
 */
export function versionWarning(declared: string = AG_UI_PROTOCOL_VERSION): string | undefined {
  const theirs = read(declared);
  if (!theirs) return `unreadable-version:${declared}`;
  const [major = 0, minor = 0] = theirs;
  const [ourMajor = 0, ourMinor = 0] = read(AG_UI_PROTOCOL_VERSION) ?? [];
  return major > ourMajor || (major === ourMajor && minor > ourMinor) ? `newer-version:${declared}` : undefined;
}
