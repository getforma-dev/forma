// One cursor rule for the paged commands (BB-021, D62a): info, check and docs.
// - On the command line a number flag is a plain decimal; anything else is a
//   usage refusal (src/core/number-flag.ts).
// - info and check page over lists: a cursor past the end answers an empty
//   page, with an info line that says so and names the total (pastTheEnd),
//   never a reversed range.
// - docs' cursor is a line position in one document, so a line outside the
//   document or section keeps its refusal (tests/docs-bundle.test.ts pins it).
// This module imports nothing: render.ts uses it.

/**
 * The info line for a cursor at or past the end of `total` items (`unit`,
 * singular), or null when the cursor is inside the list (or 0).
 */
export function pastTheEnd(cursor: number, total: number, unit: string, command: string): string | null {
  if (!(cursor > 0 && cursor >= total)) return null;
  return `cursor ${cursor} is past the end: ${total} ${unit}${total === 1 ? '' : 's'} in all; run forma ${command} for the first page`;
}
