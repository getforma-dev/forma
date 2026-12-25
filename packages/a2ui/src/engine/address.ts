// The one rule for an address that an agent gives: docs/design/agent-ui/PROFILE.md, "Addresses" (AS-6).

/** Every browser and every server has it. The engine is compiled without the types of either. */
declare const URL: { canParse(address: string): boolean };

/** What a browser drops or reads as something else, or a person does not see: whitespace, control, format and other invisible characters, half a surrogate pair, a backslash. */
const HIDDEN = /[\s\\\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
/** http or https, "//", and a host with no user name before it. */
const COMPLETE = /^https?:\/\/[^/?#@:][^/?#@]*(?:[/?#]|$)/i;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
/**
 * An e-mail with no field but these five: some mail programs take `attach`, and add a file of the person's computer. An `&` among the recipients is no part of one (RFC 6068), and a program may read a field after it.
 * On Linux a script may hand the address to Thunderbird as a list, `to='…',subject=…`, where a comma or a quote begins a field of its own, and so a file. It decodes the recipients first, and a shell then reads a backslash. So no raw `'`, no raw comma after the `?`, and no encoded `'` or backslash in a recipient.
 * Thunderbird divides that list at character 1, also inside quotes, and the script reads `%1m` as that character and an `m`. So each `%` in a recipient begins two hex digits, and they are no control character.
 * An encoded line break in the subject could begin a header.
 * Or a phone number: digits, and what separates them. A phone network may take `*` and `#` as a command.
 * Nothing in the pattern can be matched in two ways, so a long address takes linear time.
 */
const MAIL_OR_PHONE = /^(mailto:(?![^?]*%(?!(?!27|5c|7f)[2-9a-f][\da-f]))[^?&#']*(\?(((to|b?cc)=(?![^&]*%(?!(?!27|5c|7f)[2-9a-f][\da-f]))|subject=(?![^&]*%0[ad])|body=)[^&#',]*(&(?!$)|$))+)?|tel:\+?[().-]*\d[\d().-]*)$/i;

/**
 * Whether the page may use an address. It is used as it is written or not at all: nothing is trimmed or repaired.
 * It must be a complete http or https address that a browser can read. To navigate it may also be an e-mail or a phone number, and for media a relative path, which stays on the page's host.
 */
export function checkAddress(address: unknown, use: 'navigation' | 'media'): address is string {
  if (typeof address !== 'string' || address === '' || HIDDEN.test(address)) return false;
  return (COMPLETE.test(address) && URL.canParse(address)) || (use === 'media' ? !SCHEME.test(address) && !address.startsWith('//') : MAIL_OR_PHONE.test(address));
}
