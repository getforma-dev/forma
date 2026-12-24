// What a person who cannot see hears of what an agent does in the meantime: that something new is there, and what stands
// in the regions that the agent calls live. Both are held back while more is coming, so fifty small updates in a row are
// one or two announcements.
import { ID } from './element.js';

/** Nothing is said before it has been quiet for this long. */
const QUIET = 1_000;
/** And not again for this long. */
const GAP = 5_000;
/** But then it is said, also when it never gets quiet. */
const LONGEST = 30_000;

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

export interface News {
  /** Something new is in this frame. */
  in(frame: Element): void;
  stop(): void;
}

/** One voice for all the surfaces that belong together: ten that arrive at once are one sentence, in the last of them. */
export function createNews(label: string): News {
  let line: HTMLElement | undefined;
  let at: Element | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = paced(() => {
    if (line === undefined) {
      line = document.createElement('p');
      line.className = 'a2ui-surface-news';
      line.setAttribute('role', 'status');
      // It is only heard. Set here and not in a stylesheet, which a page can leave out.
      Object.assign(line.style, { position: 'absolute', width: '1px', height: '1px', margin: '-1px', overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' });
    }
    line.textContent = '';
    if (line.parentNode !== at) at?.prepend(line);
    // A reader hears what changes in a line that is there already.
    timer = setTimeout(() => { if (line !== undefined) line.textContent = `${label}: new content`; }, 100);
  });
  return {
    in(frame) {
      at = frame;
      say();
    },
    stop() {
      say.stop();
      clearTimeout(timer);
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
 * Keeps live regions from being read out at every small change. The first one is heard at once. From then on they are
 * `aria-busy`, which tells a reader to wait and then to take all of it as one change.
 */
export function calm(regions: ReadonlySet<Element>): { seen(changes: readonly MutationRecord[]): void; stop(): void } {
  let busy = false;
  const mark = (): void => { for (const region of regions) if (busy) region.setAttribute('aria-busy', 'true'); else region.removeAttribute('aria-busy'); };
  const release = paced(() => {
    busy = false;
    mark();
  });
  return {
    seen(changes) {
      if (regions.size === 0 || !changes.some(({ target, type }) => type !== 'attributes' && [...around(target)].some(each => regions.has(each)))) return;
      busy = true;
      mark();
      release();
    },
    stop: release.stop,
  };
}

function* around(node: Node): Generator<Element> {
  for (let at: Node | null = node; at !== null; at = at.parentNode) if (at instanceof Element) yield at;
}
