// The one rule for an address that an agent gives: docs/design/agent-ui/PROFILE.md, "Addresses" (AS-6).

/** Every browser and every server has it. The engine is compiled without the types of either. */
declare const URL: { canParse(address: string): boolean };

/** What a browser drops or reads as something else, or a person does not see: whitespace, control, format and other invisible characters, half a surrogate pair, a backslash. */
const HIDDEN = /[\s\\\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
/** http or https, "//", and a host with no user name before it. */
const COMPLETE = /^https?:\/\/[^/?#@:][^/?#@]*(?:[/?#]|$)/i;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/**
 * Whether the page may use an address. It is used as it is written or not at all: nothing is trimmed or repaired.
 * To navigate it must be a complete http or https address that a browser can read. Media may also be a relative path, which stays on the page's host.
 */
export function checkAddress(address: unknown, use: 'navigation' | 'media'): address is string {
  if (typeof address !== 'string' || address === '' || HIDDEN.test(address)) return false;
  return (COMPLETE.test(address) && URL.canParse(address)) || (use === 'media' && !SCHEME.test(address) && !address.startsWith('//'));
}
