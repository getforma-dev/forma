// What one drawing of a surface may hold at a time, of everything that a row of a template multiplies: SECURITY.md
// section 6. What does not fit is left out whole and tried again when something else has left.
import { A2uiError } from '../engine/errors.js';
import { MAX_NODES, MAX_ROWS, MAX_SUBSCRIPTIONS, MAX_TEXT } from '../engine/limits.js';

/** The most of each thing. */
const MOST = { nodes: MAX_NODES, characters: MAX_TEXT, rows: MAX_ROWS, subscriptions: MAX_SUBSCRIPTIONS };

/** What is counted: components in their places, characters of text, rows of the lists in settings, and data subscriptions. */
export type Counted = keyof typeof MOST;
export type Holds = Record<Counted, number>;

export const noHolds = (): Holds => ({ nodes: 0, characters: 0, rows: 0, subscriptions: 0 });

/** The surface holds as much as it may. It ends a setting as a whole: nothing is drawn in part. */
export class FullError extends A2uiError {}

/** The counts of one view. */
export class Bounds {
  readonly holds = noHolds();
  /** Each tries again what was left out. */
  private readonly waiting = new Set<() => void>();
  /** Those of them whose thing is still left out: a try empties `waiting`, and this only loses what fits or is gone. */
  private readonly short = new Set<() => void>();
  /** What to run after the next try. */
  private later: (() => void)[] = [];
  /** A try is asked for, or under way. */
  private busy = false;
  /** Something left during the try. */
  private more = false;

  /**
   * `commit` runs what writes the lists of the view, so that one try draws each list once. `changed` is called when
   * `isShort` may be another, once the drawing is done.
   */
  constructor(private readonly surfaceId: string, private readonly commit: (write: () => void) => void, private readonly changed: () => void = () => {}) {}

  /** Something is left out, so a person does not see all that the agent sent. */
  get isShort(): boolean {
    return this.short.size > 0;
  }

  /** How many more fit. */
  room(what: Counted): number {
    return MOST[what] - this.holds[what];
  }

  /** Counts `amount` more for `holder`, or fewer. Throws a `FullError`, and counts nothing, when that is more than fit. Every text of every row comes through here. */
  take(what: Counted, amount: number, holder: Holds): void {
    const held = this.holds[what] + amount;
    if (held > MOST[what] && amount > 0) throw this.full(what);
    this.holds[what] = held;
    holder[what] += amount;
  }

  /** Gives back what `holder` has while it follows the data: everything but its own place among the components. */
  release(holder: Holds): void {
    const { holds } = this;
    holds.characters -= holder.characters;
    holds.rows -= holder.rows;
    holds.subscriptions -= holder.subscriptions;
    holder.characters = holder.rows = holder.subscriptions = 0;
  }

  full(what: Counted): FullError {
    return new FullError('RECURSION_LIMIT_EXCEEDED', `Surface "${this.surfaceId}" has more than ${MOST[what]} ${{ nodes: 'components', characters: 'characters of text', rows: 'rows in the lists of its components', subscriptions: 'places in the data to read' }[what]}. What does not fit is left out.`);
  }

  /** Notes that something was left out. `again` is called once, when there may be room for it. For what is gone by then it must do nothing. */
  wait(again: () => void): void {
    this.waiting.add(again);
    if (this.short.size === 0) this.after(this.changed);
    this.short.add(again);
  }

  /** What `again` tries is left out no more: it is drawn, or gone. */
  fits(again: () => void): void {
    this.waiting.delete(again);
    if (this.short.delete(again) && this.short.size === 0) this.after(this.changed);
  }

  /**
   * Say it when the surface holds less than before, and not for what a component took before it failed. Whatever waits
   * is tried once the drawing is done, all in one go. What a try gives back is what it took a moment before, so that
   * asks for no other try: the next one comes when something else has left. With `isGone` a component or a setting has
   * ended. That may be because of what the try brought back, and then there is room that was not there for those tried
   * before it, so another try follows.
   */
  freed(isGone = false): void {
    if (this.busy) this.more ||= isGone;
    if (this.busy || this.waiting.size === 0) return;
    this.busy = true;
    queueMicrotask(() => {
      const all = [...this.waiting];
      this.waiting.clear();
      this.more = false;
      try {
        this.commit(() => { for (const again of all) again(); });
      } finally {
        this.busy = false;
        if (this.more) this.freed();
        if (!this.busy) {
          const { later } = this;
          this.later = [];
          for (const run of later) run();
        }
      }
    });
  }

  /**
   * Runs `say` once the drawing is done, and after what waits was tried where something has left. So what found no room
   * only because it was drawn before that left is not reported.
   */
  after(say: () => void): void {
    queueMicrotask(() => {
      if (this.busy) this.later.push(say);
      else say();
    });
  }
}
