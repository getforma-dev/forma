// The counts of one drawing of a surface, apart from any page: SECURITY.md section 6.
import { describe, expect, it } from 'vitest';
import { MAX_NODES, MAX_ROWS, MAX_SUBSCRIPTIONS, MAX_TEXT } from '../../src/engine/limits.js';
import { Bounds, FullError, noHolds, Room, type Counted } from '../../src/renderer/bounds.js';

const CAPS: [Counted, number][] = [['nodes', MAX_NODES], ['characters', MAX_TEXT], ['rows', MAX_ROWS], ['subscriptions', MAX_SUBSCRIPTIONS]];
/** Counts that run a try at once, as a view does that is not drawing. */
const bounds = (): Bounds => new Bounds('s', write => write());
const turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve));

describe('what one drawing of a surface holds', () => {
  it.each(CAPS)('of %s is at most %i, and one more is refused and counted nowhere', (what, most) => {
    const [counts, one, other] = [bounds(), noHolds(), noHolds()];
    counts.take(what, most - 1, one);
    counts.take(what, 1, other);
    expect([counts.room(what), one[what], other[what]]).toEqual([0, most - 1, 1]);
    const refused = (() => { try { counts.take(what, 1, other); } catch (error) { return error; } })();
    expect(refused).toBeInstanceOf(FullError);
    expect([(refused as FullError).code, (refused as FullError).message]).toEqual(['RECURSION_LIMIT_EXCEEDED', expect.stringMatching(new RegExp(`^Surface "s" has more than ${most} \\w.* What does not fit is left out\\.$`))]);
    expect([counts.holds[what], other[what]]).toEqual([most, 1]);
    // What one holder gives back is there for another.
    counts.take(what, -1, other);
    counts.take(what, 1, one);
    expect([counts.room(what), one[what], other[what]]).toEqual([0, most, 0]);
  });

  it('gives back what a holder has while it follows the data, and keeps its place', () => {
    const [counts, holder] = [bounds(), noHolds()];
    for (const [what] of CAPS) counts.take(what, 3, holder);
    counts.release(holder);
    expect([holder, counts.holds]).toEqual([{ nodes: 3, characters: 0, rows: 0, subscriptions: 0 }, { nodes: 3, characters: 0, rows: 0, subscriptions: 0 }]);
  });
});

describe('what several drawings hold together', () => {
  const both = (): [Bounds, Bounds] => {
    const room = new Room();
    return [new Bounds('a', write => write(), () => {}, room), new Bounds('b', write => write(), () => {}, room)];
  };

  it.each(CAPS)('of %s is three times the %i of one, and the one that is refused says so', (what, most) => {
    const room = new Room();
    const [a, b, c, d] = Array.from('abcd', name => new Bounds(name, write => write(), () => {}, room)) as [Bounds, Bounds, Bounds, Bounds];
    const held = noHolds();
    a.take(what, most, held);
    expect(() => a.take(what, 1, noHolds())).toThrow(`Surface "a" has more than ${most} `);
    b.take(what, most, noHolds());
    c.take(what, most - 1, noHolds());
    expect([a, b, c, d].map(each => each.room(what))).toEqual([0, 0, 1, 1]);
    expect(() => d.take(what, 2, noHolds())).toThrow(`Surface "d" and those beside it have more than ${3 * most} `);
    expect([d.holds[what], room.holds[what]]).toEqual([0, 3 * most - 1]);
    // What one gives back is there for another.
    a.take(what, -5, held);
    d.take(what, 6, noHolds());
    expect([a, b, c, d].map(each => each.room(what))).toEqual([0, 0, 0, 0]);
  });

  it('is tried when something leaves another one, in one go for all, and not for what a try gives back', async () => {
    const [a, b] = both();
    const tried: string[] = [];
    const again = (counts: Bounds, name: string) => (): void => {
      tried.push(name);
      if (tried.length > 10) return;
      counts.wait(again(counts, name));
      counts.freed();
    };
    a.wait(again(a, 'a'));
    b.wait(again(b, 'b'));
    b.freed(true);
    await turn();
    await turn();
    expect([tried, a.isShort, b.isShort]).toEqual([['a', 'b'], true, true]);
  });

  it('is not tried any more for a drawing that has ended', async () => {
    const [a, b] = both();
    const tried: string[] = [];
    a.wait(() => tried.push('a'));
    b.wait(() => tried.push('b'));
    a.end();
    b.freed(true);
    await turn();
    expect(tried).toEqual(['b']);
  });
});

describe('what was left out', () => {
  it('is tried once when something has left, after the drawing, and not again until something else leaves', async () => {
    const counts = bounds();
    const tried: string[] = [];
    counts.wait(() => tried.push('a'));
    counts.wait(() => tried.push('b'));
    await turn();
    // Nothing has left.
    expect(tried).toEqual([]);
    counts.freed();
    counts.freed();
    expect(tried).toEqual([]);
    await turn();
    expect(tried).toEqual(['a', 'b']);
    counts.freed();
    await turn();
    expect(tried).toEqual(['a', 'b']);
  });

  it('asks for no other try by what a try gives back', async () => {
    const counts = bounds();
    let tries = 0;
    const again = (): void => {
      tries += 1;
      // It did not fit again, and gave back what it had taken. Without an end, a fault here would hold the test for good.
      if (tries > 10) return;
      counts.wait(again);
      counts.freed();
    };
    counts.wait(again);
    counts.freed();
    await turn();
    await turn();
    expect(tries).toBe(1);
    counts.freed();
    await turn();
    expect(tries).toBe(2);
  });

  it('is tried once more when something has gone during the try, and is reported after the last one', async () => {
    const counts = bounds();
    const order: string[] = [];
    let isFirst = true;
    const early = (): void => {
      order.push('early');
      if (!isFirst) return;
      isFirst = false;
      // No room yet. What is tried next makes some.
      counts.wait(early);
      counts.after(() => order.push('said'));
    };
    counts.wait(early);
    counts.wait(() => { order.push('late'); counts.freed(true); });
    counts.after(() => order.push('said first'));
    // What goes before the try is no reason for a second one.
    counts.freed(true);
    counts.freed(true);
    await turn();
    expect(order.splice(0)).toEqual(['early', 'late', 'early', 'said first', 'said']);
    counts.wait(() => order.push('again'));
    counts.freed(true);
    counts.freed(true);
    counts.wait(() => order.push('and again'));
    await turn();
    expect(order).toEqual(['again', 'and again']);
  });

  it('is reported after the try, and at once when nothing has left', async () => {
    const counts = bounds();
    const order: string[] = [];
    counts.after(() => order.push('nothing left'));
    await null;
    expect(order).toEqual(['nothing left']);
    // What asks comes before what leaves here, and after it in the second round.
    for (const ask of [true, false]) {
      counts.wait(() => order.push('tried'));
      if (ask) counts.after(() => order.push('said'));
      counts.freed();
      if (!ask) counts.after(() => order.push('said'));
      await null;
      expect(order.splice(0).slice(-2)).toEqual(['tried', 'said']);
    }
    await turn();
    expect(order).toEqual([]);
  });

  it('is tried inside the one queue of the view, so that a list is written once for all its rows', async () => {
    const order: string[] = [];
    const counts = new Bounds('s', write => { order.push('queue opens'); write(); order.push('queue ends'); });
    counts.wait(() => order.push('row 1'));
    counts.wait(() => order.push('row 2'));
    counts.freed();
    await turn();
    expect(order).toEqual(['queue opens', 'row 1', 'row 2', 'queue ends']);
  });
});
