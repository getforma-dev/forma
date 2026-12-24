// What a person who cannot see hears of what an agent does in the meantime: that something new is there, and what stands
// in the regions that are live. Both are held back while more is coming, so fifty small updates in a row are
// one or two announcements.
import { wordsIn } from './accessibility.js';
import { ID } from './element.js';
import type { View } from './kernel.js';
import { wordsFor, type Messages, type Words } from './messages.js';

/** Nothing is said before it has been quiet for this long. */
const QUIET = 1_000;
/** And not again for this long. */
const GAP = 5_000;
/** But then it is said, also when it never gets quiet. */
const LONGEST = 30_000;
/** How long a browser may need to tell a reader of a change. */
const SOON = 150;
/** How much is said at once, for all of it together. */
const LENGTH = 1_000;
/** A text up to this long is said as a whole when it changes, also when it only went on: "step 1" may have become "step 10". */
const SHORT = 100;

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
  /** `isFirst` puts the words before others that wait: those are the ones that are left out when it is too much. */
  say(frame: Element, words: string, how: Live, isFirst?: boolean): void;
}
export type Live = 'polite' | 'assertive';

export function createVoice(label: string, messages?: Messages): Voice {
  let line: HTMLElement | undefined;
  let changed: Element | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waiting: Words[] = [];

  const put = (frame: Element, words: Words, how: Live, isFirst = false): void => {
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
    waiting[isFirst ? 'unshift' : 'push'](words);
    // A reader hears what comes into a line that is there already.
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (line === undefined) return;
      const said = waiting.splice(0);
      line.textContent = said.map(({ text }) => text).join(' ').slice(0, LENGTH);
      // Beside words of the agent it has no mark: nobody knows their language.
      line.lang = said.length === 1 ? said[0]!.lang ?? '' : '';
      if (line.lang === '') line.removeAttribute('lang');
    }, SOON);
  };
  const news = paced(() => { if (changed?.isConnected) put(changed, wordsFor('news', messages, { label }), 'polite', true); });
  return {
    say: (frame, text, ...how) => put(frame, { text }, ...how),
    news(frame) {
      changed = frame;
      news();
    },
  };
}

/** The components in a list of nodes. */
const componentsIn = (nodes: NodeList): Element[] => [...nodes].flatMap(node => (node instanceof Element ? [...(node.hasAttribute(ID) ? [node] : []), ...node.querySelectorAll(`[${ID}]`)] : []));

/** An element whose changes a browser reads out: a region that an agent calls live, or a line of a view, such as the error of a field. */
const LIVE = '[aria-live=polite], [aria-live=assertive]';
const isLive = (view: View, region: Element): boolean => view.silent?.has(region) || region.matches(LIVE);
/** What nobody is told of, and what a person enters. */
const UNHEARD = '[aria-hidden=true], [inert], [hidden], input, select, textarea';

/** Whether a component is there that was not there before. One that only moved is not new, and one in a live region is told of there. */
export function hasNew(view: View, changes: readonly MutationRecord[]): boolean {
  const before = new Set(changes.flatMap(({ removedNodes }) => componentsIn(removedNodes)));
  const isTold = (element: Element): boolean => {
    const region = element.parentElement?.closest('[aria-live]');
    return region != null && isLive(view, region);
  };
  return changes.some(({ addedNodes }) => componentsIn(addedNodes).some(element => element.isConnected && !before.has(element) && !isTold(element)));
}

/** What came into a region: each new node, and each text that changed, with what it said before. */
type Came = ReadonlyMap<Node, string>;

/** Of a long text that went on only what was added. A word that it stopped in is said as a whole. */
function goneOn(text: string, before: string): string {
  if (before.length <= SHORT || !text.startsWith(before)) return text;
  const from = before.length - 20;
  return text.slice(from + text.slice(from, before.length + 1).search(/\S*$/));
}
const wordsOf = (came: Came, isWhole = false): string => wordsIn({ childNodes: Array.from(came, ([node, before]) => (node instanceof Text && !isWhole ? new Text(goneOn(node.data, before)) : node)) });

/**
 * Keeps what is live in a surface from being read out at every small change. The browser tells of the first one, if it
 * brings a short text into one region. More than that it would read one by one and in full, so the page says it instead.
 * Then all is silent until it is quiet, and what came is said once, not what stood there before: in a long conversation
 * a person hears the new messages. What a person changes in a component that they use is said at once, and holds nothing
 * back: they wait for it.
 *
 * `aria-busy` is meant for this, but some readers never say what changed meanwhile, and others hide the region.
 */
export function calm(view: View, content: Element, say: (words: string, how: Live, isFirst?: boolean) => void): { seen(changes: readonly MutationRecord[], used: Element | null): void; stop(): void } {
  /** What came while they were silent, or so shortly before that a reader may not have come to it. */
  const unheard = new Map<Element, Map<Node, string>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** One that came since is silent too. */
  const hush = (): void => {
    clearTimeout(timer);
    view.silent ??= new Map();
    for (const region of content.querySelectorAll(LIVE)) {
      view.silent.set(region, String(region.getAttribute('aria-live')));
      region.setAttribute('aria-live', 'off');
    }
  };
  const tell = (regions: ReadonlyMap<Element, Came>): void => {
    const told = [...regions].filter(([region]) => region.isConnected && region.matches(LIVE));
    const all = new Set(told.flatMap(([, came]) => [...came.keys()]));
    const isTold = (region: Element, node: Node): boolean => {
      if (!region.contains(node) || (node instanceof Element ? node : node.parentElement)?.closest(UNHEARD)) return false;
      // One that came with something around it is in the words of that.
      for (let at = node.parentNode; at !== null; at = at.parentNode) if (all.has(at)) return false;
      return true;
    };
    const said = told.map(([region, came]) => ({ region, words: wordsOf(new Map([...came].filter(([node]) => isTold(region, node)))) })).filter(({ words }) => words !== '');
    // One that says nothing, because it is hidden for example, does not make the others interrupt a person.
    if (said.length > 0) say(said.map(({ words }) => words).join('. ').slice(0, LENGTH), said.some(({ region }) => region.matches('[aria-live=assertive]')) ? 'assertive' : 'polite');
  };
  const release = paced(() => {
    clearTimeout(timer);
    timer = undefined;
    for (const [region, how] of view.silent ?? []) region.setAttribute('aria-live', how);
    view.silent = undefined;
    tell(unheard);
    unheard.clear();
  });
  return {
    seen(changes, used) {
      const changed = new Map<Element, Map<Node, string>>();
      const add = (to: typeof changed, region: Element, came: Iterable<readonly [Node, string]>): void => {
        const had = to.get(region) ?? new Map<Node, string>();
        to.set(region, had);
        // What a text said before the first change is what was heard of it.
        for (const [node, before] of came) if (!had.has(node)) had.set(node, before);
      };
      // As a browser does it, the nearest one tells of a change. That something left is not told.
      for (const { target, type, addedNodes, oldValue } of changes) {
        const came = type === 'characterData' ? [target] : [...addedNodes];
        const region = came.length === 0 ? null : (target instanceof Element ? target : target.parentElement)?.closest('[aria-live]');
        if (region && content.contains(region) && isLive(view, region)) add(changed, region, came.map(node => [node, oldValue ?? '']));
      }
      const isFirst = timer === undefined && !view.silent;
      const theirs = [...changed.keys()].filter(region => used && region !== used && region.closest(`[${ID}]`) === used);
      const isLong = !view.silent && [...changed.values()].some(came => wordsOf(came, true).length > LENGTH);
      for (const region of theirs) {
        changed.delete(region);
        unheard.delete(region);
      }
      if (!view.silent && (isLong || changed.size > (isFirst ? 1 : 0))) {
        if (isFirst) {
          tell(changed);
          changed.clear();
        }
        hush();
        release();
      }
      if (view.silent) {
        for (const region of theirs) {
          const words = wordsIn(region).slice(0, LENGTH);
          if (words !== '') say(words, 'polite', true);
        }
        hush();
      }
      if (changed.size === 0) return;
      for (const [region, came] of changed) add(unheard, region, came);
      // Not in this very turn, or the first change is one that nobody hears.
      if (isFirst) timer = setTimeout(() => {
        unheard.clear();
        hush();
      }, SOON);
      release();
    },
    stop() {
      release.stop();
      clearTimeout(timer);
    },
  };
}
