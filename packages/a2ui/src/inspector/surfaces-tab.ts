// The live surfaces: the components of one as a tree, and its data.
import { untrack } from '@getforma/core';
import type { SurfaceModel } from '../engine/surface.js';
import { select, split, type Desk, type Tab } from './desk.js';
import { counted, cut, el, List, preview, rowsOf, Side, table, Tree } from './parts.js';
import { aboutState, readersOf, readingsOf, shownIn } from './surfaces.js';

function surfaceSelect(desk: Desk, changed: () => void): { readonly element: HTMLElement; now(): SurfaceModel | undefined } {
  const field = select('Surface', changed);
  return {
    element: field.element,
    now() {
      const ids = desk.processor.surfaceIds();
      field.options(ids.map(id => [id, cut(id, 60)]));
      return desk.processor.surface(field.value);
    },
  };
}

export function surfacesTab(desk: Desk): Tab {
  const side = new Side('The component');
  const tree = new Tree('The component as it was sent');
  let shown: ReturnType<typeof shownIn> = [];
  const list = new List({ label: 'Components', isTree: true, choose: () => about() });
  const surfaces = surfaceSelect(desk, () => { list.chosen = undefined; refresh(); });
  const note = el('span');
  const about = (): void => {
    const surface = surfaces.now();
    const at = shown[Number(list.chosen ?? -1)];
    if (surface === undefined || at === undefined) return side.none('Choose a component.');
    const definition = untrack(() => surface.component(at.id).definition());
    const readings = readingsOf(surface, at.id, at.scope).map(({ path, value, hint }) => [`Reads ${cut(path, 80)}`, hint ?? preview(value)] as const);
    side.show([surface.id, at, readings, definition], () => [
      el('h2', {}, `${at.type ?? '(no type)'} ${cut(at.id)}`), el('p', {}, aboutState(at.state)),
      table([['Row', at.index === undefined ? undefined : `${at.index} of a list, at ${at.scope}`], ...readings]),
      definition && tree.show(definition, `${surface.id} ${at.id}`).list.element,
    ]);
  };
  const refresh = (): void => {
    const surface = surfaces.now();
    shown = surface ? shownIn(surface, desk.view(surface.id)?.instances) : [];
    const absent = shown.filter(({ state }) => state !== 'resolved').length;
    // What a server drew and the page did not keep, at once or later, was built anew, all of it: the page says why, in a build for development.
    const notKept = surface && desk.notKept(surface.id);
    note.textContent = surface ? `${counted(shown.length, 'component')}, ${absent} not on the page. Catalog: ${cut(surface.catalogId ?? 'none', 120)}${notKept === undefined ? '' : `. Not kept from the server: ${shown.length - absent} built anew. ${cut(notKept, 2_000)}`}` : '';
    list.show(rowsOf(shown.map((each, index) => ({ ...each, key: String(index) })), ({ key }) => key, ({ id, type = '?', state, index, level, scope }) => {
      // Asked for the rows in sight only: a value that never arrives is no error, and is what most often goes wrong.
      const nothing = surface && state === 'resolved' ? readingsOf(surface, id, scope).filter(({ hint }) => hint !== undefined).map(({ path }) => path) : [];
      return {
        level, cells: [`${type} ${cut(id, 80)}${index === undefined ? '' : ` [${index}]`}`, nothing.length > 0 ? `nothing at ${cut(nothing.join(', '), 100)}` : state === 'resolved' ? '' : state],
        ...((nothing.length > 0 || state !== 'resolved') && { mark: nothing.length > 0 || state === 'pending' ? 'quiet' : 'bad' }),
      };
    }), 'No surface.');
    about();
  };
  return {
    element: split([surfaces.element, note], list, side), refresh,
    leave() {
      shown = [];
      list.show(rowsOf([], String, () => ({ cells: [] })));
      side.none('');
      tree.show(undefined, undefined);
    },
  };
}

export function dataTab(desk: Desk): Tab {
  const side = new Side('The place in the data');
  const surfaces = surfaceSelect(desk, () => refresh());
  const tree = new Tree('Data', path => {
    const surface = surfaces.now();
    if (surface === undefined) return;
    const at = path.split('/…')[0] || '/';
    const readers = readersOf(surface, desk.view(surface.id)?.instances, at);
    side.show([surface.id, at, readers], () => [el('h2', {}, cut(at)), el('p', {}, readers.length === 0
      ? 'No component reads it. Compare the path with the "@path" of the component that was meant to show it.'
      : `Read by ${readers.slice(0, 50).map(id => cut(id, 60)).join(', ')}${readers.length > 50 ? ` and ${readers.length - 50} more` : ''}.`)]);
  });
  side.none('Choose a place in the data to see who reads it.');
  const refresh = (): void => {
    const surface = surfaces.now();
    tree.show(surface?.dataModel.get('/'), surface?.id);
  };
  return { element: split([surfaces.element], tree.list, side), refresh, leave: () => void tree.show(undefined, surfaces.now()?.id) };
}
