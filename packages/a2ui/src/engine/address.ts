// The one rule for an address that an agent gives: docs/design/agent-ui/PROFILE.md, "Addresses" (AS-6).

/** Every browser and every server has them. The engine is compiled without the types of either. */
declare const URL: { canParse(address: string): boolean };
declare const URLSearchParams: new (fields: string) => object;

/** What a browser drops or reads as something else, or a person does not see: whitespace, control, format and other invisible (`DI`) characters, half a surrogate pair, a backslash. */
const HIDDEN = /[\s\\\p{Cc}\p{Cf}\p{Cs}\p{DI}]/u;
/** http or https, "//", and a host with no user name before it. */
const COMPLETE = /^https?:\/\/[^/?#@:][^/?#@]*(?:[/?#]|$)/i;
/** No scheme, and no "//" for a host. */
const RELATIVE = /^(?!\/\/|[a-z][a-z\d+.-]*:)./i;
/**
 * A phone number: digits, and what separates them. A phone network may take `*` and `#` as a command.
 * Or an e-mail with the fields that `addressToOpen` wrote: no recipient, or some with a comma between them, each of letters and digits of any script and four signs, and a host. Then a subject and a body, each once at the most. A line break in a subject could begin a header.
 * Nothing in the pattern can be matched in two ways, so a long address takes linear time.
 */
const PHONE_OR_MAIL = /^(?:tel:\+?[().-]*\d[\d().-]*|mailto:(?:[\p{L}\p{M}\p{Nd}._+-]+@[\p{L}\p{M}\p{Nd}.-]+(?:,[\p{L}\p{M}\p{Nd}._+-]+@[\p{L}\p{M}\p{Nd}.-]+)*)?(?:\?(?:&?(body|subject(?!=[^&]*%0))=(?!.*&\1)[^&]*)+)?)$/iu;
const isUsable = (address: string, other: RegExp): boolean => !HIDDEN.test(address) && (COMPLETE.test(address) ? URL.canParse(address) : other.test(address));

/** Whether a picture, a sound or a film may have this address: a complete http or https address that a browser can read, or a relative path, which stays on the page's host. */
export function isMediaAddress(address: unknown): address is string {
  return typeof address === 'string' && isUsable(address, RELATIVE);
}

/**
 * What a press opens for an address, or undefined. A complete http or https address and a phone number are opened as they are written or not at all: nothing is trimmed or repaired.
 * The fields of an e-mail are read, and written anew. More than a browser reads them: on its way to a mail program the address may pass a script, a shell and a list with separators of its own, and each of them has read a quote, a comma or a control character as the start of another field, such as a file to add. So nothing stands in a text as it is but letters, digits, `*`, `-`, `.` and `_`.
 */
export function addressToOpen(address: unknown): string | undefined {
  if (typeof address !== 'string') return undefined;
  try {
    const opened = address.replace(/^(mailto:[^?]*\?)(.*)/is, (_, start: string, fields: string) =>
      // More fields than a subject and a body: refused before `URLSearchParams`, which takes quadratic time on many without a `=`.
      fields.split('&').filter(Boolean).length > 2
        // A control character that is no line break, or half of a character. `decodeURIComponent` throws where `URLSearchParams` would repair.
        || /[^\P{Cc}\r\n]|\p{Cs}/u.test(decodeURIComponent(fields)) ? ''
        // `URLSearchParams` reads a `+` as a blank and writes a blank as `+`, and in an e-mail a `+` is a plus sign. The names are matched from their start: a search for one inside a long text takes quadratic time.
        : start + String(new URLSearchParams(fields.replaceAll('+', '%2B'))).replaceAll('+', '%20').replace(/(?:^|&)\w+=/g, name => name.toLowerCase()));
    if (isUsable(opened, PHONE_OR_MAIL)) return opened;
  } catch { /* An escape that is none. */ }
  return undefined;
}
