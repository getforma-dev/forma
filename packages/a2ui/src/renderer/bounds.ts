// What one drawing of a surface may hold at a time, of everything that a row of a template multiplies: SECURITY.md
// section 6. What does not fit is left out whole and tried again when something else has left.
import { A2uiError } from '../engine/errors.js';
import { MAX_NODES, MAX_ROWS, MAX_SUBSCRIPTIONS, MAX_TEXT } from '../engine/limits.js';

/** The most of each thing, and what a report calls it. */
const CAPS = {
  nodes: [MAX_NODES, 'draws more than', 'components. The others are left out.'],
  characters: [MAX_TEXT, 'draws more than', 'characters of text. The rest is left out.'],
  rows: [MAX_ROWS, 'holds more than', 'rows in the lists of its components. A list that does not fit is left out.'],
  subscriptions: [MAX_SUBSCRIPTIONS, 'reads more than', 'places in the data. A setting that does not fit is left out.'],
} as const;

/** What is counted: components in their places, characters of text, rows of the lists in settings, and data subscriptions. */
export type Counted = keyof typeof CAPS;
export type Holds = Record<Counted, number>;

export const noHolds = (): Holds => ({ nodes: 0, characters: 0, rows: 0, subscriptions: 0 });

/** The surface holds as much as it may. It ends a setting or a component as a whole: nothing is drawn in part. */
export class Full extends A2uiError {}

/** The counts of one view. */
export class Bounds {
  readonly holds = noHolds();
  /** Each tries again what was left out. */
  private readonly waiting = new Set<() => void>();
  /** A try is asked for, or under way. */
  private busy = false;

  /** `commit` runs what writes the lists of the view, so that one try draws each list once. */
  constructor(private readonly surfaceId: string, private readonly commit: (write: () => void) => void) {}

  /** How many more fit. */
  room(what: Counted): number {
    return CAPS[what][0] - this.holds[what];
  }

  /** Counts `amount` more for `holder`, or fewer. Throws `Full`, and counts nothing, when that is more than fit. */
  take(what: Counted, amount: number, holder: Holds): void {
    if (amount > this.room(what)) throw this.full(what);
    this.holds[what] += amount;
    holder[what] += amount;
  }

  /** Gives back what `holder` has while it follows the data: everything but its own place among the components. */
  release(holder: Holds): void {
    for (const what of ['characters', 'rows', 'subscriptions'] as const) this.take(what, -holder[what], holder);
  }

  full(what: Counted): Full {
    const [most, verb, rest] = CAPS[what];
    return new Full('RECURSION_LIMIT_EXCEEDED', `Surface "${this.surfaceId}" ${verb} ${most} ${rest}`);
  }

  /** Notes that something was left out. `again` is called once, when there may be room for it. */
  wait(again: () => void): void {
    this.waiting.add(again);
  }

  /** `again` has been tried, or what it stands for is gone. */
  settled(again: () => void): void {
    this.waiting.delete(again);
  }

  /**
   * Say it when the surface holds less than before, and not for what a component took before it failed. Whatever waits
   * is tried once the drawing is done, all in one go. What a try gives back is what it took a moment before, so that
   * asks for no other try: the next one comes when something else has left.
   */
  freed(): void {
    if (this.busy || this.waiting.size === 0) return;
    this.busy = true;
    queueMicrotask(() => {
      const all = [...this.waiting];
      this.waiting.clear();
      try {
        this.commit(() => { for (const again of all) again(); });
      } finally {
        this.busy = false;
      }
    });
  }
}
