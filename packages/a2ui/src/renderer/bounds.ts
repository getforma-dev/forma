// What may be drawn at a time, of everything that a row of a template multiplies, for all the surfaces that are drawn
// together: SECURITY.md section 6. What does not fit is left out whole and tried again when something else has left.
import { newBudget, type Budget } from '../engine/dynamic.js';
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

/**
 * What the drawings hold that share it, together, and what waits for room in any of them. All surfaces of one
 * `renderSurfaces` do: one message may bring as many surfaces as an engine takes.
 */
export class Room {
  readonly holds = noHolds();
  /** How many drawings share it. */
  drawings = 0;
  /** Each tries again what was left out, in the queue of its view. */
  readonly waiting = new Map<() => void, (write: () => void) => void>();
  /** What to run after the next try. */
  private later: (() => void)[] = [];
  /** A try is asked for, or under way. */
  private busy = false;
  /** Something left during the try. */
  private more = false;
  private work: Budget | undefined;

  /** What the bindings may still read and look at, until the page has its next turn. */
  get budget(): Budget {
    if (this.work === undefined) {
      this.work = newBudget();
      queueMicrotask(() => { this.work = undefined; });
    }
    return this.work;
  }

  /** See `Bounds.freed`. One try for all: what one drawing gives back during it would else ask another to try, and that one the first. */
  freed(isGone: boolean): void {
    if (this.busy) this.more ||= isGone;
    if (this.busy || this.waiting.size === 0) return;
    this.busy = true;
    queueMicrotask(() => {
      const all = new Map<(write: () => void) => void, (() => void)[]>();
      for (const [again, commit] of this.waiting) all.set(commit, [...all.get(commit) ?? [], again]);
      this.waiting.clear();
      this.more = false;
      try {
        for (const [commit, tries] of all) commit(() => { for (const again of tries) again(); });
      } finally {
        this.busy = false;
        if (this.more) this.freed(false);
        if (!this.busy) {
          const { later } = this;
          this.later = [];
          for (const run of later) run();
        }
      }
    });
  }

  /** See `Bounds.after`. */
  after(say: () => void): void {
    queueMicrotask(() => {
      if (this.busy) this.later.push(say);
      else say();
    });
  }
}

/** The counts of one view. */
export class Bounds {
  readonly holds: Holds;
  /** What is still left out here, by what tries it again: a try empties `Room.waiting`, and this only loses what fits or is gone. */
  private readonly short = new Set<() => void>();

  /**
   * `commit` runs what writes the lists of the view, so that one try draws each list once. `changed` is called when
   * `isShort` may be another, once the drawing is done.
   */
  constructor(private readonly surfaceId: string, private readonly commit: (write: () => void) => void, private readonly changed: () => void = () => {}, private readonly shared = new Room()) {
    this.holds = shared.holds;
    shared.drawings += 1;
  }

  /** The drawing is over. What it held was given back by then. */
  end(): void {
    this.shared.drawings -= 1;
    for (const again of this.short) this.shared.waiting.delete(again);
    this.short.clear();
  }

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
    return new FullError('RECURSION_LIMIT_EXCEEDED', `Surface "${this.surfaceId}" ${this.shared.drawings > 1 ? 'and those beside it have' : 'has'} more than ${MOST[what]} ${{ nodes: 'components', characters: 'characters of text', rows: 'rows in the lists of its components', subscriptions: 'places in the data to read' }[what]}. What does not fit is left out.`);
  }

  /** Notes that something was left out. `again` is called once, when there may be room for it. For what is gone by then it must do nothing. */
  wait(again: () => void): void {
    this.shared.waiting.set(again, this.commit);
    if (this.short.size === 0) this.after(this.changed);
    this.short.add(again);
  }

  /** What `again` tries is left out no more: it is drawn, or gone. */
  fits(again: () => void): void {
    this.shared.waiting.delete(again);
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
    this.shared.freed(isGone);
  }

  /**
   * Runs `say` once the drawing is done, and after what waits was tried where something has left. So what found no room
   * only because it was drawn before that left is not reported.
   */
  after(say: () => void): void {
    this.shared.after(say);
  }
}
