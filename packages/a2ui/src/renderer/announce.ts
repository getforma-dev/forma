// What a person who cannot see hears of what an agent does in the meantime: that something new is there, and what stands
// in the regions that the agent calls live. Both are held back while more is coming, so fifty small updates in a row are
// one or two announcements.
import { wordsIn } from './accessibility.js';
import { ID } from './element.js';

/** Nothing is said before it has been quiet for this long. */
const QUIET = 1_000;
/** And not again for this long. */
const GAP = 5_000;
/** But then it is said, also when it never gets quiet. */
const LONGEST = 30_000;
/** How long a browser may need to tell a reader of a change. */
const SOON = 150;

export interface Paced {
  (): void;
  stop(): void;
}

/** Runs `then` once for all calls that come soon after each other. */
export function paced(then: () => void): Paced {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -GAP;
  let since: number | undefined;
  const stop = (): void => clearTimeout(timer);
  return Object.assign((): void => {
    const now = performance.now();
    since ??= now;
    stop();
    timer = setTimeout(() => {
      last = performance.now();
      since = undefined;
      then();
    }, Math.max(0, Math.min(Math.max(QUIET, last + GAP - now), since + LONGEST - now)));
  }, { stop });
}

/** The one line in which the page itself speaks to a person who does not see it, for all the surfaces that belong together. */
export interface Voice {
  /** Something new is in this frame. Ten surfaces that arrive at once are one sentence, in the last of them. */
  news(frame: Element): void;
  say(frame: Element, words: string, how: Live): void;
}
export type Live = 'polite' | 'assertive';

export function createVoice(label: string): Voice {
  let line: HTMLElement | undefined;
  let changed: Element | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: string[] = [];

  const say = (frame: Element, words: string, how: Live): void => {
    if (line === undefined) {
      line = document.createElement('p');
      line.className = 'a2ui-surface-news';
      line.setAttribute('role', 'status');
      // It is only heard. Set here and not in a stylesheet, which a page can leave out.
      Object.assign(line.style, { position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' });
    }
    line.setAttribute('aria-live', how);
    line.textContent = '';
    if (line.parentNode !== frame) frame.prepend(line);
    waiting.push(words);
    // A reader hears what comes into a line that is there already.
    clearTimeout(timer);
    timer = setTimeout(() => { if (line !== undefined) line.textContent = waiting.splice(0).join(' '); }, SOON);
  };
  const news = paced(() => { if (changed?.isConnected) say(changed, `${label}: new content`, 'polite'); });
  return {
    say,
    news(frame) {
      changed = frame;
      news();
    },
  };
}

/** The components in a list of nodes. */
const componentsIn = (nodes: NodeList): Element[] => [...nodes].flatMap(node => (node instanceof Element ? [...(node.hasAttribute(ID) ? [node] : []), ...node.querySelectorAll(`[${ID}]`)] : []));

/** Whether a component is there that was not there before. One that only moved is not new. */
export function hasNew(changes: readonly MutationRecord[]): boolean {
  const before = new Set(changes.flatMap(({ removedNodes }) => componentsIn(removedNodes)));
  return changes.some(({ addedNodes }) => componentsIn(addedNodes).some(element => element.isConnected && !before.has(element)));
}

/**
 * Keeps the regions that an agent calls live from being read out at every small change. A reader hears the first one by
 * itself. Then all of them are silent until it is quiet, and what they say by then is said once.
 *
 * `aria-busy` is meant for this, but some readers never say what changed meanwhile, and others hide the region.
 */
export function calm(regions: ReadonlyMap<Element, Live>, say: (words: string, how: Live) => void): { seen(changes: readonly MutationRecord[]): void; stop(): void } {
  /** Those that changed while they were silent. */
  const unheard = new Set<Element>();
  let isSilent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mark = (): void => { for (const [region, how] of regions) region.setAttribute('aria-live', isSilent ? 'off' : how); };
  const release = paced(() => {
    clearTimeout(timer);
    timer = undefined;
    isSilent = false;
    mark();
    const told = [...unheard].filter(region => regions.has(region) && region.isConnected && region.closest('[aria-hidden=true], [inert]') === null);
    unheard.clear();
    const words = told.map(region => wordsIn(region).slice(0, 1_000)).filter(Boolean).join('. ');
    if (words !== '') say(words, told.some(region => regions.get(region) === 'assertive') ? 'assertive' : 'polite');
  });
  return {
    seen(changes) {
      if (regions.size === 0) return;
      const changed = new Set<Element>();
      for (const { target, type } of changes) if (type !== 'attributes') for (let at: Node | null = target; at !== null; at = at.parentNode) if (regions.has(at as Element)) changed.add(at as Element);
      if (changed.size === 0) return;
      if (isSilent) {
        for (const region of changed) unheard.add(region);
        // One that came since is silent too.
        mark();
      }
      // Not in this very turn, or the first change is one that nobody hears.
      timer ??= setTimeout(() => {
        isSilent = true;
        mark();
      }, SOON);
      release();
    },
    stop() {
      release.stop();
      clearTimeout(timer);
    },
  };
}
