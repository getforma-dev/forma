// What a person who cannot see hears of what an agent does in the meantime: that something new is there, and what stands
// in the regions that are live. Both are held back while more is coming, so fifty small updates in a row are
// one or two announcements.
import { sameStart } from '../engine/coerce.js';
import { nameOf, wordsIn } from './accessibility.js';
import { CONTENT } from './dialog.js';
import { ID, isIn } from './element.js';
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
/** How much of what came is read for that, where a node is one and a character is one. Text can stand in fifty boxes, and `wordsIn` reads it once more for each. */
const READ = 10 * LENGTH;
/** Of a text that begins as before for longer than this, only the rest is said when it changes. A shorter one is said as a whole: "step 1" may have become "step 10". */
const SHORT = 100;

/** What ends a sentence. */
const ENDS = /[\p{STerm}\u2026]$/u;
/** The same sentence is said once: three fields that are still empty have one error. What is no sentence, such as a number in two places, is said for each. */
const once = (said: readonly string[]): string[] => said.filter((words, at) => !ENDS.test(words) || said.indexOf(words) === at);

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
  /** This frame has left the page. Nothing here holds on to it. */
  leave(frame: Element): void;
}
export type Live = 'polite' | 'assertive';

export function createVoice(messages?: Messages): Voice {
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
      line.textContent = once(said.map(({ text }) => text)).join(' ').slice(0, LENGTH);
      // Beside words of the agent it has no mark: nobody knows their language.
      line.lang = said.length === 1 ? said[0]!.lang ?? '' : '';
      if (line.lang === '') line.removeAttribute('lang');
    }, SOON);
  };
  // By the name of its frame, which another surface may not share.
  const news = paced(() => { if (changed?.isConnected) put(changed, wordsFor('news', messages, { label: changed.getAttribute('aria-label') ?? '' }), 'polite', true); });
  return {
    say: (frame, text, ...how) => put(frame, { text }, ...how),
    news(frame) {
      changed = frame;
      news();
    },
    leave(frame) {
      if (changed === frame) changed = undefined;
      if (line?.parentNode === frame) line.remove();
    },
  };
}

/** The components in a list of nodes. */
const componentsIn = (nodes: Iterable<Node>): Element[] => [...nodes].flatMap(node => (node instanceof Element ? [...(node.hasAttribute(ID) ? [node] : []), ...node.querySelectorAll(`[${ID}]`)] : []));

/** An element whose changes a browser reads out: a region that an agent calls live, or a line of a view, such as the error of a field. */
const LIVE = '[aria-live=polite], [aria-live=assertive]';
const isLive = (view: View, region: Element): boolean => view.silent?.has(region) || region.matches(LIVE);
/** What nobody is told of, and what a person enters. */
const UNHEARD = '[aria-hidden=true], [inert], [hidden], input, select, textarea';
/** The same, but for what is only behind an open dialog. */
const HIDDEN = UNHEARD.replace('[inert]', `[inert]:not(.${CONTENT} > *)`);

/** The nodes that came. One that only moved had left before it came. */
function newIn(changes: readonly MutationRecord[]): ReadonlySet<Node> {
  const [left, came] = [new Set<Node>(), new Set<Node>()];
  for (const { addedNodes, removedNodes } of changes) {
    for (const node of removedNodes) if (!came.has(node)) left.add(node);
    for (const node of addedNodes) if (!left.has(node)) came.add(node);
  }
  return came;
}

/** Whether a component is there that was not there before. One that only moved is not new, and neither is one that a live region tells of. */
export function hasNew(view: View, changes: readonly MutationRecord[]): boolean {
  const before = new Set(changes.flatMap(({ removedNodes }) => componentsIn(removedNodes)));
  const came = newIn(changes);
  const isTold = (element: Element): boolean => {
    const region = element.parentElement?.closest('[aria-live]');
    if (region == null || !isLive(view, region)) return false;
    const says = (name?: typeof nameOf): boolean => wordsIn({ childNodes: [element] }, undefined, name, { more: LENGTH }) !== '';
    if (says() && !element.closest(UNHEARD)) return true;
    // It cannot tell of a picture, of a button without words or of a field that only the agent names, and of nothing while
    // a dialog is open. What has no name either, such as a line or a box that is still empty, is nothing to miss.
    const isNamed = says(nameOf) || [element, ...element.querySelectorAll('input, select, textarea')].some(field => nameOf(field) !== undefined && !field.closest('[aria-hidden=true], [hidden]'));
    return !isNamed || element.closest('[aria-hidden=true]') !== null;
  };
  // A picture that came with a text is told of by the text.
  return [...came].some(node => node instanceof Element && node.isConnected && !isIn(came, node.parentElement) && componentsIn([node]).some(element => !before.has(element)) && !isTold(node));
}

/** What came into a region: each text that changed with what it said before, each new node with nothing, and with null one that only moved. A browser reads that again too, so it counts as a change, but the page never says it. */
type Came = Map<Node, string | null>;

/** What is new in a text. Of a long one that is as before at the beginning that is the rest, with the whole of a word that it stopped in. */
function newOf(text: string, before: string): string {
  const same = sameStart(text, before);
  if (same <= SHORT) return text;
  // None is there if the text only lost its end.
  const word = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text.slice(same - SHORT, same + SHORT)).containing(SHORT);
  return text.slice(same - SHORT + (word?.index ?? SHORT));
}
/** The words of what came, in this order, and no more of them than there is `room` for. Between two that do not stand side by side is a space. */
function wordsOf(came: Iterable<readonly [Node, string | null]>, room: { more: number }, isWhole = false): string {
  const space = new Text(' ');
  let last: Node | undefined;
  return wordsIn({ childNodes: Array.from(came).flatMap(([node, before]) => {
    const isBeside = last !== undefined && node.previousSibling === last;
    last = node;
    const words = node instanceof Text && !isWhole ? new Text(newOf(node.data, before ?? '')) : node;
    return isBeside ? [words] : [space, words];
  }) }, undefined, undefined, room);
}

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
  const unheard = new Map<Element, Came>();
  /** What of it came while a reader could reach it. A dialog that opens since then is no reason to say nothing of it. */
  let reached = new WeakSet<Node>();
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
    const told = [...regions].filter(([region]) => region.isConnected && region.matches(LIVE)).map(([region, came]) => [region, [...came].filter(([, before]) => before !== null)] as const);
    const all = new Set<Node>(told.flatMap(([, came]) => came.map(([node]) => node)));
    // One that came with something around it is in the words of that.
    const isTold = (region: Element, node: Node): boolean => region.contains(node) && !(node instanceof Element ? node : node.parentElement)?.closest(reached.has(node) ? HIDDEN : UNHEARD) && !isIn(all, node.parentElement);
    // In the order of the page: core makes the rows of a list from the last to the first. One walk, because to compare two
    // rows of a long list a browser goes through the list.
    const places = new Map<Node, number>();
    const walk = document.createTreeWalker(content);
    while (walk.nextNode()) places.set(walk.currentNode, places.size);
    const inOrder = ([a]: readonly [Node, unknown], [b]: readonly [Node, unknown]): number => (places.get(a) ?? 0) - (places.get(b) ?? 0);
    const room = { more: READ };
    const said = told.sort(inOrder).map(([region, came]) => ({ region, words: wordsOf(came.filter(([node]) => isTold(region, node)).sort(inOrder), room) })).filter(({ words }) => words !== '');
    // One that says nothing, because it is hidden for example, does not make the others interrupt a person.
    if (said.length > 0) say(once(said.map(({ words }) => words)).reduce((all, words) => `${all}${ENDS.test(all) ? '' : '.'} ${words}`).slice(0, LENGTH), said.some(({ region }) => region.matches('[aria-live=assertive]')) ? 'assertive' : 'polite');
  };
  const release = paced(() => {
    clearTimeout(timer);
    timer = undefined;
    for (const [region, how] of view.silent ?? []) region.setAttribute('aria-live', how);
    view.silent = undefined;
    tell(unheard);
    unheard.clear();
    reached = new WeakSet();
  });
  return {
    seen(changes, used) {
      // What has left the page again is never said, and is not kept for it: an agent can bring other rows a thousand times before it is quiet.
      if (changes.some(({ removedNodes }) => removedNodes.length > 0)) {
        for (const [region, came] of unheard) {
          for (const node of came.keys()) if (!node.isConnected) came.delete(node);
          if (came.size === 0) unheard.delete(region);
        }
      }
      const changed = new Map<Element, Came>();
      const add = (to: typeof changed, region: Element, came: Iterable<readonly [Node, string | null]>): void => {
        const had = to.get(region) ?? new Map<Node, string | null>();
        to.set(region, had);
        // What a text said before the first change is what was heard of it.
        for (const [node, before] of came) if (!had.has(node)) had.set(node, before);
      };
      // As a browser does it, the nearest one tells of a change. That something left is not told.
      const isNew = newIn(changes);
      for (const { target, type, addedNodes, oldValue } of changes) {
        const came = type === 'characterData' ? [target] : [...addedNodes];
        const region = came.length === 0 ? null : (target instanceof Element ? target : target.parentElement)?.closest('[aria-live]');
        if (!region || !content.contains(region) || !isLive(view, region)) continue;
        if (region.closest('[inert]') === null) for (const node of came) reached.add(node);
        add(changed, region, came.map(node => [node, type === 'characterData' ? oldValue : isNew.has(node) ? '' : null]));
      }
      const isFirst = timer === undefined && !view.silent;
      const theirs = [...changed.keys()].filter(region => used && region !== used && region.closest(`[${ID}]`) === used);
      const room = { more: READ };
      const isLong = !view.silent && [...changed.values()].some(came => wordsOf(came, room, true).length > LENGTH);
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
          const words = wordsIn(region, undefined, undefined, { more: READ }).slice(0, LENGTH);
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
