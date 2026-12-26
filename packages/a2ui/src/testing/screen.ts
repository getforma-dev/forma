// The surfaces that an agent's messages come to, on the page of a test.
import { onError } from '@getforma/core';
import type { Catalog } from '../engine/catalog.js';
import type { A2uiReport } from '../engine/errors.js';
import { MessageProcessor, type ProcessorOptions } from '../engine/processor.js';
import type { AgentToRendererMessage, CreateSurface, UserAction } from '../generated/types.js';
import { describeView, type ViewNode } from '../renderer/describe.js';
import { ID } from '../renderer/element.js';
import { renderSurfaces } from '../renderer/mount.js';
import type { ComponentImplementation, SurfacesOptions } from '../renderer/types.js';

/** What the page gives its `MessageProcessor` and `renderSurfaces`, and the place to draw in. */
export interface ScreenOptions extends Omit<ProcessorOptions, 'catalogs'>, SurfacesOptions {
  /** Without it, a new element at the end of the page. */
  readonly host?: HTMLElement;
}

/** Which one is meant, where the id alone does not say it. */
export interface Which {
  readonly surfaceId?: string;
  /** For a component in a template: 0 is the first on the page with this id. */
  readonly index?: number;
}

/**
 * What a person would see, and what the agent would hear. An error that the page reports fails the test: whichever
 * function is called next throws it, `dispose` too, so call that after each test. A test that expects one reads `reports()`
 * first.
 */
export interface TestScreen {
  readonly processor: MessageProcessor<ComponentImplementation>;
  /** The element that the surfaces are drawn in. */
  readonly host: HTMLElement;
  /** The agent sends these, in one call. What a function loads later, such as what reads a pattern, is there before they are drawn. */
  send(...messages: AgentToRendererMessage[]): Promise<void>;
  /** The agent changes the data at a path. */
  write(path: string, value: unknown, surfaceId?: string): Promise<void>;
  /** The element of a component. */
  element(id: string, which?: Which): HTMLElement;
  /** The data at a path, with what a person typed. */
  data(path?: string, surfaceId?: string): unknown;
  /** The components as they are on the page, also those that wait or failed. */
  tree(surfaceId?: string): ViewNode;
  /** What the page would tell the agent that a person did, the oldest first. */
  actions(): UserAction[];
  /** Everything that the page reported, warnings too, and what reached `onError` of `@getforma/core`, such as what a component throws when its data changes. That one names no surface. */
  reports(): A2uiReport[];
  /** Takes the screen off the page. */
  dispose(): void;
}

type Catalogs = Catalog<ComponentImplementation> | readonly Catalog<ComponentImplementation>[];

/** What goes wrong while the page draws is reported a moment after it. */
export const drawn = (): Promise<void> => new Promise(resolve => queueMicrotask(resolve));

/**
 * What the functions of a page's catalogs load later, such as what reads a pattern: asked for now, and nothing when
 * all of it is there. A page draws first and judges such a rule a moment later. A test waits for the file instead, so
 * that what it reads after a message is what a person finds when the page is ready.
 */
export function loading(processor: MessageProcessor<ComponentImplementation>): Promise<unknown> | undefined {
  const coming = processor.catalogs.flatMap(({ functions }) => Object.values(functions).flatMap(({ load }) => load?.() ?? []));
  return coming.length > 0 ? Promise.all(coming) : undefined;
}

/** The one error of these helpers for what the page reported. */
const failure = (reports: readonly A2uiReport[]): Error => new Error(`${reports.map(({ code, message, surfaceId, path, componentId, detail }) =>
  [`The page reported ${code}: ${message}`, surfaceId !== '' && `surface "${surfaceId}"`, componentId !== undefined && `component "${componentId}"`, path !== undefined && `at ${path}`, detail !== undefined && `thrown: ${String(detail)}`]
    .filter(Boolean).join('\n  ')).join('\n')}\nCall reports() first if the test expects this.`);

/** A page without a surface, for a test that sends the messages itself. The first catalog is the page's preferred one. */
export function openScreen(catalogs: Catalogs, { host = document.body.appendChild(document.createElement('main')), ...options }: ScreenOptions = {}): TestScreen {
  const processor = new MessageProcessor<ComponentImplementation>({ ...options, catalogs: [catalogs].flat() });
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  let read = 0;
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  // What a component throws in an effect, or in a later run of a binding, reaches nobody but core's handler.
  const stop = onError((detail, { source } = {}) => {
    // A value that is worked out from the data is told of once, and again by each binding that reads it.
    if (reports.slice(read).some(report => report.detail === detail)) return;
    reports.push({ code: 'EXECUTION_ERROR', level: 'error', origin: 'renderer', message: `An error reached onError of @getforma/core${source === undefined ? '' : ` (${source})`}.`, surfaceId: '', detail });
  });
  const views = renderSurfaces(processor, host, options);

  /** Throws what nobody has read yet. */
  const settled = (): void => {
    const errors = reports.slice(read).filter(({ level }) => level === 'error');
    read = reports.length;
    if (errors.length > 0) throw failure(errors);
  };
  const idOf = (surfaceId: string | undefined): string => {
    const ids = processor.surfaceIds();
    const names = ids.map(id => `"${id}"`).join(', ') || 'none';
    if (surfaceId === undefined && ids.length !== 1) throw new Error(`Say which surface is meant. The page has ${names}.`);
    const id = surfaceId ?? ids[0] as string;
    if (!ids.includes(id)) throw new Error(`There is no surface "${id}". The page has ${names}.`);
    return id;
  };
  const treeOf = (surfaceId: string): ViewNode => {
    const view = views.view(surfaceId);
    const root = view && describeView(view);
    if (root === undefined) throw new Error(`The surface "${surfaceId}" is not drawn.`);
    return root;
  };
  const send = async (...messages: AgentToRendererMessage[]): Promise<void> => {
    settled();
    // Only when something is on its way: `drawSurface` ends the run right after this call.
    const coming = loading(processor);
    if (coming) await coming;
    processor.processMessages(messages);
    await drawn();
    settled();
  };
  return {
    processor, host, send,
    async write(path, value, surfaceId) {
      settled();
      await send({ version: '1.0', updateDataModel: { surfaceId: idOf(surfaceId), path, value } });
    },
    element(id, { surfaceId, index } = {}) {
      settled();
      const surfaces = surfaceId === undefined ? processor.surfaceIds() : [idOf(surfaceId)];
      const found = surfaces.flatMap(each => [...views.view(each)?.element.querySelectorAll<HTMLElement>(`[${ID}]`) ?? []]).filter(element => element.getAttribute(ID) === id);
      const element = found[index ?? 0];
      if (element !== undefined && (index !== undefined || found.length === 1)) return element;
      if (found.length > 1 && index === undefined) throw new Error(`"${id}" is on the page ${found.length} times. Say which one is meant: { index: 0 }${surfaces.length > 1 ? ', or { surfaceId }' : ''}.`);
      throw new Error(`${index === undefined ? `"${id}"` : `Number ${index} of "${id}"`} is not on the page. It shows:\n${surfaces.map(each => outline(treeOf(each))).join('\n') || '  no surface'}`);
    },
    data(path = '/', surfaceId) {
      settled();
      return processor.surface(idOf(surfaceId))?.dataModel.get(path);
    },
    tree(surfaceId) {
      settled();
      return treeOf(idOf(surfaceId));
    },
    actions() {
      settled();
      return [...actions];
    },
    reports() {
      read = reports.length;
      return [...reports];
    },
    dispose() {
      views.dispose();
      processor.dispose();
      stop();
      host.remove();
      settled();
    },
  };
}

/** The components of a tree, one on a line, with what became of those that are not drawn. */
const outline = ({ id, type, state, children = [] }: ViewNode, depth = 1): string =>
  [`${'  '.repeat(depth)}${id}: ${type ?? 'not sent'}${state === 'resolved' ? '' : ` (${state})`}`, ...children.map(child => outline(child, depth + 1))].join('\n');

/**
 * Draws one surface as an agent would send it: its components, the first with the id "root", and its data. It is whole,
 * so a component that is named and not there is an error.
 */
export async function drawSurface(catalogs: Catalogs, surface: Omit<CreateSurface, 'surfaceId' | 'catalogId'>, options?: ScreenOptions): Promise<TestScreen> {
  const screen = openScreen(catalogs, options);
  const [preferred] = screen.processor.catalogs;
  await loading(screen.processor);
  const sent = screen.send({ version: '1.0', createSurface: { surfaceId: 'surface', ...(preferred && { catalogId: preferred.id }), ...surface } });
  screen.processor.complete();
  try {
    await sent;
  } catch (error) {
    // Nobody gets this screen, so nobody could take it off the page.
    screen.dispose();
    throw error;
  }
  return screen;
}
