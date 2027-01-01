/** The protocol version this package implements, and declares on every request. */
export const AG_UI_PROTOCOL_VERSION = '1.0';

/**
 * The warning for a version the producer declares, when it is newer than ours or cannot be read. The run goes on:
 * what a newer version added is unknown to enforcement, which removes it. No declaration means a current producer.
 */
export function versionWarning(declared: string = AG_UI_PROTOCOL_VERSION): string | undefined {
  if (!/^\d+\.\d+$/.test(declared)) return `unreadable-version:${declared}`;
  // Number by number, because 1.10 is newer than 1.9.
  return declared.localeCompare(AG_UI_PROTOCOL_VERSION, 'en', { numeric: true }) > 0 ? `newer-version:${declared}` : undefined;
}
