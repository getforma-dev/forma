// The list of a tab, while the log behind it goes on.
import { afterEach, describe, expect, it } from 'vitest';
import { numbered } from '../../src/inspector/desk.js';
import { Kept } from '../../src/inspector/log.js';
import { List } from '../../src/inspector/parts.js';

afterEach(() => { document.body.replaceChildren(); });

describe('a list whose log lets go of its oldest entries', () => {
  // The panel looks five times a second. A scroll and a press come when they come.
  it('stays what it was until it is shown again: a scroll finds its rows, and a press takes the row that it is on', () => {
    const log = new Kept<{ readonly seq: number }>(100);
    for (let seq = 1; seq <= 110; seq += 1) log.add({ seq });
    const chosen: string[] = [];
    const list = new List({ label: 'Events', choose: id => { chosen.push(id); } });
    document.body.append(list.element);
    const show = (): void => list.show(numbered(log.items, ({ seq }) => ({ cells: [`event ${seq}`] })));
    const scroll = (row: number): (string | null)[] => {
      list.element.scrollTop = row * 24;
      list.element.dispatchEvent(new Event('scroll'));
      return [...list.element.querySelectorAll('.row')].map(each => each.textContent);
    };
    show();
    expect(scroll(0)[0]).toBe('event 1');

    log.add({ seq: 111 });
    expect(log.items.map(({ seq }) => seq).slice(0, 2)).toEqual([12, 13]);
    expect(scroll(110).at(-1)).toBe('event 110');
    expect(scroll(50)).toContain('event 51');
    [...list.element.querySelectorAll<HTMLElement>('.row')].find(row => row.textContent === 'event 51')!.click();
    expect(chosen).toEqual(['51']);

    show();
    expect(scroll(100).at(-1)).toBe('event 111');
    expect(scroll(0)[0]).toBe('event 12');
  });
});
