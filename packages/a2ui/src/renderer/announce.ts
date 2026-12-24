// What a person who cannot see hears of what an agent does in the meantime: that something new is there, and what stands
// in the regions that are live. Both are held back while more is coming, so fifty small updates in a row are
// one or two announcements.
import { wordsIn } from './accessibility.js';
import { ID } from './element.js';
import type { View } from './kernel.js';

/** Nothing is said before it has been quiet for this long. */
const QUIET = 1_000;
/** And not again for this long. */
const GAP = 5_000;
/** But then it is said, also when it never gets quiet. */
const LONGEST = 30_000;
/** How long a browser may need to tell a reader of a change. */
const SOON = 150;
/** How much of what changed is said, for all of it together. */
const LENGTH = 1_000;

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

/** An element whose changes a browser reads out: a region that an agent calls live, or a line of a view, such as the error of a field. */
const LIVE = '[aria-live=polite], [aria-live=assertive]';

/**
 * Keeps what is live in a surface from being read out at every small change. A reader hears the first one by itself.
 * Then all is silent until it is quiet, and what changed is said once. What a person changes in a component that they use
 * is said at once, and holds nothing back: they wait for it.
 *
 * `aria-busy` is meant for this, but some readers never say what changed meanwhile, and others hide the region.
 */
export function calm(view: View, content: Element, say: (words: string, how: Live) => void): { seen(changes: readonly MutationRecord[], used: Element | null): void; stop(): void } {
  /** Those that changed while they were silent. */
  const unheard = new Set<Element>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** One that came since is silent too. */
  const hush = (): void => {
    view.held ??= new Map();
    for (const region of content.querySelectorAll(LIVE)) {
      view.held.set(region, String(region.getAttribute('aria-live')));
      region.setAttribute('aria-live', 'off');
    }
  };
  const release = paced(() => {
    clearTimeout(timer);
    timer = undefined;
    for (const [region, how] of view.held ?? []) region.setAttribute('aria-live', how);
    view.held = undefined;
    const told = [...unheard].filter(region => {
      if (!region.isConnected || !region.matches(LIVE) || region.closest('[aria-hidden=true], [inert]')) return false;
      // One that is told too has its words.
      for (let at = region.parentElement; at !== null; at = at.parentElement) if (unheard.has(at) && at.matches(LIVE)) return false;
      return true;
    });
    unheard.clear();
    const words = told.map(region => wordsIn(region)).filter(Boolean).join('. ').slice(0, LENGTH);
    if (words !== '') say(words, told.some(region => region.matches('[aria-live=assertive]')) ? 'assertive' : 'polite');
  });
  return {
    seen(changes, used) {
      const changed = new Set<Element>();
      // As a browser does it, the nearest one tells of a change.
      for (const { target, type } of changes) {
        const region = type === 'attributes' ? null : (target instanceof Element ? target : target.parentElement)?.closest('[aria-live]');
        if (region && content.contains(region) && (view.held?.has(region) || region.matches(LIVE))) changed.add(region);
      }
      if (used) for (const region of changed) if (region !== used && region.closest(`[${ID}]`) === used) {
        changed.delete(region);
        unheard.delete(region);
        const words = view.held && wordsIn(region).slice(0, LENGTH);
        if (words) say(words, 'polite');
      }
      if (view.held) {
        for (const region of changed) unheard.add(region);
        hush();
      }
      if (changed.size === 0) return;
      // Not in this very turn, or the first change is one that nobody hears.
      timer ??= setTimeout(hush, SOON);
      release();
    },
    stop() {
      release.stop();
      clearTimeout(timer);
    },
  };
}
