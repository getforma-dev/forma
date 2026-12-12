// One cursor rule for the paged commands (BB-021, D62a): info, check and docs.
// - On the command line a number flag is a plain decimal; anything else is a
//   usage refusal (src/core/number-flag.ts).
// - info and check page over lists: a cursor past the end answers an empty
//   page, with an info line that says so and names the total (pastTheEnd),
//   never a reversed range.
// - docs' cursor is a line position in one document, so a line outside the
//   document or section keeps its refusal (tests/docs-bundle.test.ts pins it).
// - A line that sends the caller to another page (a truncated answer's next
//   line, pastTheEnd's "first page") carries every flag of the run that
//   printed it, or says so in a constant sentence: run as printed, it must
//   page the same list (BB-039; check's --log and --no-types, render.ts
//   checkAgain). info has no other flag, and docs' line carries its slug.
// This module imports nothing: render.ts uses it.

/**
 * The info line for a cursor at or past the end of `total` items (`unit`,
 * singular), or null when the cursor is inside the list (or 0). `firstPage`
 * is how to get the first page, for a command whose run has other flags to
 * carry; the default is the bare command.
 */
export function pastTheEnd(cursor: number, total: number, unit: string, command: string, firstPage = `run forma ${command} for the first page`): string | null {
  if (!(cursor > 0 && cursor >= total)) return null;
  return `cursor ${cursor} is past the end: ${total} ${unit}${total === 1 ? '' : 's'} in all; ${firstPage}`;
}
