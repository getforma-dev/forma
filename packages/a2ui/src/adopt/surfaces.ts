// A page that arrives with its surfaces drawn takes them over: the nodes of the server stay, and the page goes on from
// them. docs/design/agent-ui/SSR.md section 4 is the contract, and the numbers in the comments are its steps.
//
// Nothing here adopts or draws. Core's `hydrateIsland` takes the nodes, for the tree that `mountSurface` mounts, and
// `renderer/mount.ts` does everything around it. A drawing that core refuses is mounted in its place.
import { createEffect, createSignal, h, hydrateIsland, onError } from '@getforma/core';
import { loadCalled } from '../engine/check.js';
import { isObject, nestsDeeper, own } from '../engine/json.js';
import { MAX_NESTING } from '../engine/limits.js';
import { JUDGED } from '../engine/judged.js';
import type { MessageProcessor } from '../engine/processor.js';
import { CONTENT } from '../renderer/dialog.js';
import { select } from '../renderer/focus.js';
import { drawRoot, type Position, type View } from '../renderer/kernel.js';
import { drawSurfaces, type Mounted, type Place, type SurfaceView } from '../renderer/mount.js';
import type { ComponentImplementation, MountOptions } from '../renderer/types.js';
import { why, type Detail } from './why.js';

/** What the server painted, for `SurfaceBridge.served`. */
export interface Paint {
  /** The activity that the paint belongs to. */
  readonly messageId: string;
  readonly messages: readonly unknown[];
}

/** What became of one frame that the server drew. */
export interface Served {
  readonly surfaceId: string;
  /**
   * Why the nodes of the server were not kept. Absent: every one of them was.
   * - `repeated`: an earlier frame has the same surface id. This one is removed.
   * - `block`, `version`: the block beside the HTML cannot be read, or is of another version. The frame stays, and cannot be used.
   * - `messages`: the engine refused the paint. What it holds is drawn in the frame's place. If it holds nothing, as above.
   * - `settings`: the server drew with another language, another time zone or another list of media origins. A time zone
   *   that only one side names is no difference: a page that names none takes the server's.
   * - `html`: the page would have drawn something else.
   *
   * After the last two the page's own drawing stands in the frame's place.
   */
  readonly refusal?: 'repeated' | 'block' | 'version' | 'messages' | 'settings' | 'html';
  /**
   * In a build for development, after a refusal: what happened and what to do about it, in sentences. The console was
   * told the same, in one warning for the frame, and the inspector shows it at the surface. It comes without a
   * `refusal` when the page had kept the nodes and had to draw the surface anew later.
   */
  readonly why?: string;
  /** The run state that the surface was drawn from, if the block names one. Send it as `state` until a run has started. */
  readonly shows?: unknown;
  /** There when the page now shows what the server painted, and the block named an activity. Hand it to the bridge. */
  readonly paint?: Paint;
}

/** 4.1: bytes of the block, which is the size of one event. */
const MAX_BLOCK = 1_048_576;
const FRAME = 'section[data-a2ui-surface]';
/** The standard's Basic Catalog. A server works out some of its functions, and of no other. */
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

/** An address of media as a server reads one: the host, where it has one, and the path. What stands there is what every browser reads there. */
const PLAIN = /^(?:https?:\/\/([a-z\d.-]+)(?::\d{0,5})?(?![^/?#])|(?!\/\/|[^/?#]*:))([\w\-./~!$&'()*+,;=:@%]*)(?:[?#][!-[\]-~]*)?$/i;

/**
 * Whether a server writes an address that the page allows: `read` and `continued` of `crates/forma-a2ui/src/ssr/address.rs`.
 * A server has no browser to ask where `/shop/../a.png` leads, so it leaves such an address out.
 */
function isPlain(address: string): boolean {
  const [found, host, path = ''] = PLAIN.exec(address) ?? [];
  return found !== undefined && !/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path) && (host === undefined || new URL(address).hostname === host.toLowerCase());
}

/** Section 3: until the page has taken over, it leaves out what the server could not know or did not work out. `computed` is that member of the block. */
export function leaveOut(kernel: View, computed: unknown): void {
  const { media } = kernel;
  kernel.computed = new Set(Array.isArray(computed) ? computed.filter(each => typeof each === 'string').map(each => `${BASIC} ${each}`) : []);
  kernel.box = () => h('div', { hidden: true });
  kernel.media = address => {
    const allowed = media(address);
    // Whoever reads such an address looks again when the page has taken over.
    return allowed !== undefined && !isPlain(allowed) && kernel.adopting() ? undefined : allowed;
  };
}

/**
 * A server leaves the place of an empty text empty, so that it takes no room and a stylesheet finds the element
 * `:empty` (D50). Core takes over a text node alone, and knows an empty one by a space of no width. So each such place
 * gets an empty text, which says that to core until core writes to it (FORMA-571).
 */
function holdEmpty(content: Element): void {
  const marks = document.createTreeWalker(content, NodeFilter.SHOW_COMMENT);
  while (marks.nextNode()) {
    const start = marks.currentNode as Comment;
    if (!start.data.startsWith('f:t') || !(start.nextSibling instanceof Comment)) continue;
    const text = new Text();
    Object.defineProperty(text, 'data', {
      configurable: true, get: () => '\u200b',
      set(data: string) { delete (text as Partial<Text>).data; text.data = data; },
    });
    start.after(text);
  }
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * 4.4: takes out what a person entered before the page ran, and gives the function that enters it again. Core refuses
 * a tree in which a field says something else than its binding. Every field is read before any is set back: to check
 * the radio button that the server checked unchecks the one that the person chose.
 */
function takeOut(content: Element): () => void {
  const edits: { readonly field: Field; back(): void; again?(): void }[] = [];
  const fields = content.querySelectorAll<Field>('input, textarea, select');
  /** The radio button of each group that a browser checks: the last one that the server did. One without a name is a group of its own. */
  const last = new Map<unknown, Field>();
  for (const field of fields) if (field.type === 'radio' && (field as HTMLInputElement).defaultChecked) last.set(field.name || field, field);
  for (const field of fields) {
    if (field instanceof HTMLSelectElement) {
      const options = [...field.options];
      const chosen = options.map(({ selected }) => selected);
      // A copy is as the server wrote it: what a person chose is not copied.
      const written = [...(field.cloneNode(true) as HTMLSelectElement).options].map(({ selected }) => selected);
      const choose = (all: readonly boolean[]) => (): void => options.forEach((option, index) => { option.selected = all[index] === true; });
      if (chosen.some((selected, index) => selected !== written[index])) edits.push({ field, back: choose(written), again: choose(chosen) });
    } else if (field.type === 'checkbox' || field.type === 'radio') {
      const { checked, defaultChecked } = field as HTMLInputElement;
      const written = defaultChecked && (field.type === 'checkbox' || last.get(field.name || field) === field);
      const check = (to: boolean) => (): void => { (field as HTMLInputElement).checked = to; };
      // Of a group of radio buttons only the chosen one is chosen again.
      if (checked !== written) edits.push({ field, back: check(written), ...((checked || field.type === 'checkbox') && { again: check(checked) }) });
    } else if (field.type !== 'file') {
      const { value, selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = field;
      // What the browser makes of the server's value is nobody's edit: a slider always stands somewhere, and inside its range.
      const written = field.cloneNode() as HTMLInputElement | HTMLTextAreaElement;
      written.value = field.defaultValue;
      if (value !== written.value) edits.push({
        field,
        back: () => { field.value = field.defaultValue; },
        again() {
          field.value = value;
          select(field, { selectionStart, selectionEnd, selectionDirection });
          // The shorter text of the server has no place that far down.
          Object.assign(field, { scrollTop, scrollLeft });
        },
      });
    }
  }
  for (const { back } of edits) back();
  return () => {
    // Where the server marked several of one group, the page has worked out by now which it is.
    for (const field of fields) if (field.type === 'radio' && (field as HTMLInputElement).defaultChecked) (field as HTMLInputElement).checked = true;
    for (const { field, again } of edits) if (again) {
      again();
      // As a person's own entry is heard, so that the component writes the data.
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
    }
  };
}

/**
 * Tells `renderer/focus.ts` where the person is already. It goes by events, and those were before the page ran: without
 * this, a full paint would take the field from a person who has typed in it all the time.
 */
function tellWhere(content: Element): void {
  const { activeElement } = document;
  if (content.contains(activeElement)) activeElement?.dispatchEvent(new Event('focus'));
  for (const each of content.querySelectorAll('*')) if (each.scrollTop || each.scrollLeft) each.dispatchEvent(new Event('scroll'));
}

/** 4.1: the block of a frame, or which refusal it is. With another `v` nothing else is read. */
function read(frame: Element): Record<string, unknown> & { messages: unknown[] } | 'block' | 'version' {
  const { textContent: text = '' } = [...frame.children].find(child => child.localName === 'script' && child.getAttribute('type') === 'application/json') ?? {};
  // No text has more characters than bytes.
  if (text === null || text === '' || text.length > MAX_BLOCK || new TextEncoder().encode(text).length > MAX_BLOCK) return 'block';
  let block: unknown;
  try {
    block = JSON.parse(text);
  } catch {
    return 'block';
  }
  if (!isObject(block)) return 'block';
  if (own(block, 'v') !== 1) return 'version';
  const messages = own(block, 'messages');
  return Array.isArray(messages) ? { ...block, messages } : 'block';
}

type Host = Element | ((surfaceId: string) => Element | undefined);
const idOf = (frame: Element): string => frame.getAttribute('data-a2ui-surface') ?? '';

/** The frames that a server drew. Nothing that an agent draws is a child of the element that the application gave: its components are in the content box. */
const framesOf = (host: Host): HTMLElement[] => {
  const [root, parentOf] = typeof host === 'function' ? [document, host] : [host, () => host];
  return [...root.querySelectorAll<HTMLElement>(FRAME)].filter(frame => frame.parentElement === parentOf(idOf(frame)));
};

/**
 * `hydrateSurfaces`, as soon as the page can work out what the server did. A function may load its code with its first
 * use (`FunctionEntry.load`), as `regex` does. Taken over before that is there, a surface says something else than the
 * server wrote, and is refused. So this asks for what the surfaces in the document name, in calls and in templates, and
 * waits for it. Where they name none it asks for nothing. Until it settles the page is the server's: what a person
 * types is kept.
 */
export async function hydrateWhenReady(processor: MessageProcessor<ComponentImplementation>, host: Host, options?: Omit<MountOptions, 'idPrefix'>): Promise<ReturnType<typeof hydrateSurfaces>> {
  // Written anew, so that it reads the same whatever the server puts between two members. What the engine will refuse
  // for its depth is left out: it needs no file, and in Firefox and WebKit `JSON.stringify` throws on a deep value.
  const messages = framesOf(host).flatMap(frame => (read(frame) as { messages?: unknown[] }).messages ?? []).filter(message => !nestsDeeper(message, MAX_NESTING));
  await Promise.all(loadCalled(JSON.stringify(messages), processor.catalogs));
  return hydrateSurfaces(processor, host, options);
}

/**
 * `renderSurfaces` for a page that arrives drawn, at once. A page whose surfaces may have a pattern calls
 * `hydrateWhenReady`: here such a surface is refused (`html`) while what reads a pattern is not loaded.
 *
 * Call it once for a processor, in place of `renderSurfaces`, before the page opens its first run: from the page's
 * entry, or from a `ref` or an effect, and never in the body of a component. `host` is the element that holds the
 * frames, or gives that element for a surface id.
 *
 * Each frame that the server drew for a surface is taken over with every node in it: what a person entered meanwhile
 * is entered again, and the focus stays. `served` says what became of each frame, in their order. Where a frame was
 * refused and `view` gives nothing for its surface, the surface has to be asked for: nothing else brings it.
 */
export function hydrateSurfaces(
  processor: MessageProcessor<ComponentImplementation>,
  host: Host,
  options: Omit<MountOptions, 'idPrefix'> = {},
): { view(surfaceId: string): SurfaceView | undefined; readonly served: readonly Served[]; dispose(): void } {
  const served: { surfaceId: string; refusal?: Served['refusal']; why?: string; shows?: unknown; paint?: Paint }[] = [];
  const places = new Map<string, Place>();
  for (const frame of framesOf(host)) {
    const surfaceId = idOf(frame);
    const entry: (typeof served)[number] = { surfaceId };
    served.push(entry);
    /** `detail` is what a build for development has to say beyond the kind: every other build passes `false`, and has no word of `why.ts`. */
    const refuse = (refusal: NonNullable<Served['refusal']>, detail?: Detail | false): void => {
      entry.refusal = refusal;
      if (process.env.NODE_ENV !== 'production') console.warn(`[forma] ${entry.why = why(surfaceId, refusal, detail || {})}`);
    };
    // 1. The first frame of an id wins, whatever became of it: `view(id)` and the DOM ids can stand for one only.
    if (places.has(surfaceId)) {
      refuse('repeated');
      frame.remove();
      continue;
    }
    // Until told otherwise, the page's own drawing takes the frame's place: now, or when the surface arrives.
    places.set(surfaceId, { place: frame });
    const block = read(frame);
    if (typeof block === 'string') {
      refuse(block);
      frame.inert = true;
      continue;
    }
    // 2. With every check and cap of a stream.
    let isRefused = false;
    const stop = processor.onReport(({ level }) => { isRefused ||= level === 'error'; });
    processor.processMessages(block.messages);
    stop();
    const surface = processor.surface(surfaceId);
    const shows = own(block, 'shows');
    if (shows !== undefined) entry.shows = shows;
    if (isRefused || surface === undefined) {
      refuse('messages');
      frame.inert = surface === undefined;
      continue;
    }
    processor[JUDGED](surfaceId);
    const { messageId, locale, timeZone, mediaOrigins, computed } = block;
    if (typeof messageId === 'string') entry.paint = { messageId, messages: block.messages };
    // 3. As texts, and the list as a set of texts. The list is a matter of trust, so both sides say it.
    const origins = new Set(options.mediaOrigins ?? [location.origin]);
    const { environment } = surface;
    // A page that names no time zone takes the server's, for this surface and for those that come later: it is the
    // environment of every surface of the processor. One that only the page names is no difference either.
    if (typeof timeZone === 'string') environment.timeZone ??= timeZone;
    if (locale !== environment.locale || (timeZone ?? environment.timeZone) !== environment.timeZone || !Array.isArray(mediaOrigins) || new Set(mediaOrigins).size !== origins.size || !mediaOrigins.every(origin => origins.has(origin as string))) {
      refuse('settings', process.env.NODE_ENV !== 'production' && { server: { locale, timeZone, mediaOrigins }, page: { ...environment, mediaOrigins: [...origins] } });
      continue;
    }
    const [name, content] = frame.children as unknown as readonly (HTMLElement | undefined)[];
    // The three elements of a frame, as `mount.ts` makes them.
    if (!frame.matches('.a2ui-surface') || !name?.matches('p.a2ui-surface-label') || !content?.matches(`div.${CONTENT}`)) {
      refuse('html', process.env.NODE_ENV !== 'production' && { found: 'the frame is not a section with its label and its box, as a server writes one' });
      continue;
    }

    places.set(surfaceId, {
      draw(make) {
        const [adopting, setAdopting] = createSignal(true);
        /** Whether core holds the nodes for the tree. */
        let isLive = false;
        /** What core said of the nodes, if it refused them. */
        let found: unknown;
        let view: Mounted;
        /** The page's own drawing, in the place of what is there. */
        const mountOver = (): void => {
          const place = document.createComment('');
          view.element.before(place);
          view.dispose();
          view = make();
          place.replaceWith(view.element);
        };
        view = make({
          element: frame, content, adopting,
          take(kernel) {
            // 4.
            const enterAgain = takeOut(content);
            leaveOut(kernel, computed);
            holdEmpty(content);
            /** What the tree holds. Its nodes are on the page already, so there is nothing to put there. */
            const drawn: { node: Node; instances: Position } = { node: new DocumentFragment(), instances: () => [] };
            // Core tells whoever listens what it found where it expected something else. Only a build for development asks.
            const stop = process.env.NODE_ENV !== 'production' && onError(error => { found = error; });
            try {
              hydrateIsland(() => {
                // Core does not tell its caller of a refusal (FORMA-571). An effect starts only when the nodes are taken,
                // and ends when core lets go of them: with the view, or because something in the tree failed later.
                createEffect(() => {
                  isLive = true;
                  return () => {
                    isLive = false;
                    queueMicrotask(() => {
                      if (!frame.isConnected) return;
                      if (process.env.NODE_ENV !== 'production') console.warn(`[forma] ${entry.why = why(surfaceId, 'later')}`);
                      mountOver();
                    });
                  };
                });
                const { node, instances } = drawRoot(kernel);
                drawn.instances = instances;
                return node;
              }, content);
            } catch {
              // A refusal like any other. The page's own drawing meets the same fault, and reports it.
            }
            if (stop) stop();
            kernel.computed = undefined;
            if (!isLive) return drawn;
            // The label is the application's, and the server may have another.
            if (name.textContent !== kernel.label) name.textContent = kernel.label;
            if (frame.getAttribute('aria-label') !== kernel.label) frame.setAttribute('aria-label', kernel.label);
            // 5.
            setAdopting(false);
            const { late = [] } = kernel;
            kernel.late = undefined;
            kernel.commit(() => { for (const look of late) look(); });
            enterAgain();
            // Now that each field has its text again, and before a person or an agent can do anything.
            tellWhere(content);
            return drawn;
          },
        });
        if (isLive) return { get element() { return view.element; }, instances: () => view.instances(), dispose: () => view.dispose(), leave: () => view.leave() };
        refuse('html', process.env.NODE_ENV !== 'production' && { found });
        mountOver();
        return view;
      },
    });
  }
  // 6.
  return { ...drawSurfaces(processor, host, options, places), served };
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };
