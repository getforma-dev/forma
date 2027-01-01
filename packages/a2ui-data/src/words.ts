// Everything that this catalog itself says to a person. What an agent or an application says is not here.
// Verified by: packages/a2ui-data/tests/catalog.test.ts > "no view and no function has a word for a person of its own"

export const ENGLISH = {
  /** Under the headings of a table that has columns and no row. */
  none: 'No rows.',
  /** Under a table that shows the first rows of more. */
  count: '{shown} of {total} rows',
  /** The button that asks for more of them. */
  more: 'Show more rows',
  /** What a screen reader says for an empty cell, where the eye sees a dash. */
  empty: 'no value',
  /** In the caption of a table whose headings sort. Only a screen reader says it: the eye sees the buttons. */
  sortable: 'A press on a column heading sorts by it.',
  /** How a figure changed. `{amount}` is a percentage, or nothing when there is none: the number before was 0. */
  up: 'up {amount}',
  down: 'down {amount}',
  same: 'no change',
  /** The amount when both numbers are percentages themselves. */
  points: '{amount} points',
  /** The change with what it is measured from: the period before and its number, or one of the two alone. */
  since: '{change} from {period} ({previous})',
  before: '{change} from {previous}',
};

/**
 * The words of an application, in place of the catalog's English ones. A sentence keeps its braces: `{shown}` is filled
 * in. Give all of them, or the page mixes two languages.
 */
export interface Words extends Partial<Readonly<Record<keyof typeof ENGLISH, string>>> {
  /** The language of these words, such as "de", if it is not the one that the page writes its numbers in. A screen reader needs it. */
  readonly lang?: string;
}

/** A part of a sentence with what stands in its braces, without the second of two blanks that an empty part leaves. */
export const fill = (part: string, values: Readonly<Record<string, string>> = {}): string =>
  part.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? values[name] ?? '' : whole)).replace(/ {2,}/g, ' ');
/** A whole sentence, without the blanks at its ends too. */
export const filled = (sentence: string, values?: Readonly<Record<string, string>>): string => fill(sentence, values).trim();
