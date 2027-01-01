// Reads what a surface shows and what its components take from the data. It gives plain data, so that nothing here
// holds on to a surface that is gone. Call it from no effect of the page: the panel calls it from a timer.
import { untrack } from '@getforma/core';
import { readAt } from '../engine/data-model.js';
import { parseTemplate } from '../engine/expression.js';
import { isObject } from '../engine/json.js';
import { formatPointer, parsePointer, resolvePath } from '../engine/pointer.js';
import type { SurfaceModel } from '../engine/surface.js';
import type { InstanceState, Position } from '../renderer/kernel.js';

/** One place of a surface where a component stands, or was to stand. */
export interface Shown {
  readonly id: string;
  readonly type: string | undefined;
  /** `unused` has arrived, and nothing that is drawn names it. */
  readonly state: InstanceState | 'unused' | 'not drawn';
  /** Where its relative paths start. */
  readonly scope: string;
  readonly index?: number;
  readonly level: number;
}

const ABOUT: Readonly<Record<Shown['state'], string>> = {
  resolved: 'It is drawn.',
  pending: 'A component names it, and it has not arrived. It may still come while the run is open.',
  'unresolved-reference': 'A component names it, and the run ended without it. Look for the id in the messages: the agent never sent it, or sent it under another id.',
  'unknown-type': 'The catalog of the page has no component of this type.',
  cyclic: 'It is inside itself, so it is not drawn here again.',
  'too-deep': 'It is too many levels below the root.',
  failed: 'It threw while it was drawn. The problem says what.',
  unused: 'It has arrived, and no component that is drawn names it as a child. Nobody can see it.',
  'not drawn': 'The page does not draw this surface, or gave the inspector no "views".',
};
export const aboutState = (state: Shown['state']): string => ABOUT[state];

/** Every place of a surface, from the root down, and then what no place names. */
export const shownIn = (surface: SurfaceModel, instances: Position | undefined): Shown[] => untrack(() => {
  const all: Shown[] = [];
  const seen = new Set<string>();
  const visit = (position: Position, level: number): void => {
    for (const { componentId: id, type, state, scope, positions } of position()) {
      seen.add(id);
      all.push({ id, type, state, scope: scope.path, level, ...(scope.index !== undefined && { index: scope.index }) });
      for (const inner of positions.values()) visit(inner, level + 1);
    }
  };
  if (instances) visit(instances, 0);
  for (const id of surface.componentIds()) if (!seen.has(id)) all.push({ id, type: surface.component(id).type(), state: instances ? 'unused' : 'not drawn', scope: '/', level: 0 });
  return all;
});

/** A path that a component reads, and what is there. */
export interface Reading {
  /** From the root of the data. */
  readonly path: string;
  readonly value: unknown;
  /** Where nothing is there: how far the path leads, and what is there instead. */
  readonly hint?: string;
}

/** The paths in a component as it was sent: of its bindings, its templates and its lists. */
function pathsIn(value: unknown): string[] {
  if (typeof value === 'string') {
    if (!value.includes('${')) return [];
    try {
      return parseTemplate(value).flatMap(part => (typeof part === 'string' ? [] : pathsIn(part)));
    } catch {
      return [];
    }
  }
  if (Array.isArray(value)) return value.flatMap(pathsIn);
  if (!isObject(value)) return [];
  const { '@path': bound, path, componentId } = value;
  const own = typeof bound === 'string' ? bound : typeof componentId === 'string' && typeof path === 'string' ? path : undefined;
  return [...(own === undefined ? [] : [own]), ...Object.values(value).flatMap(pathsIn)];
}

export const readingsOf = (surface: SurfaceModel, id: string, scope: string): Reading[] => untrack(() => {
  const paths = new Set<string>();
  for (const path of pathsIn(surface.component(id).definition())) {
    try {
      paths.add(resolvePath(path, scope));
    } catch {
      paths.add(path);
    }
  }
  return [...paths].map(path => {
    try {
      const value = surface.dataModel.get(path);
      return value === undefined ? { path, value, hint: missingAt(surface, path) } : { path, value };
    } catch {
      return { path, value: undefined, hint: 'This is no path that can be read.' };
    }
  });
});

/** Why a path leads nowhere: the last place on the way that is there, and the names it has. */
function missingAt(surface: SurfaceModel, path: string): string {
  const segments = parsePointer(path);
  const root = surface.dataModel.get('/');
  let depth = segments.length;
  while (depth > 0 && readAt(root, segments.slice(0, depth)) === undefined) depth -= 1;
  const found = readAt(root, segments.slice(0, depth));
  const place = formatPointer(segments.slice(0, depth));
  if (Array.isArray(found)) return `Nothing is there. The list at ${place} has ${found.length} items.`;
  if (!isObject(found)) return `Nothing is there. ${place} holds a value and no object.`;
  const names = Object.keys(found);
  return `Nothing is there. ${place} has ${names.length === 0 ? 'no members' : names.slice(0, 20).map(name => JSON.stringify(name)).join(', ')}${names.length > 20 ? ' and more' : ''}.`;
}

/** The components that read this place in the data, something in it, or something it is in. */
export function readersOf(surface: SurfaceModel, instances: Position | undefined, path: string): string[] {
  const isAt = (other: string): boolean => path === '/' || other === '/' || `${other}/`.startsWith(`${path}/`) || `${path}/`.startsWith(`${other}/`);
  const readers = new Set<string>();
  for (const { id, scope } of shownIn(surface, instances)) if (!readers.has(id) && readingsOf(surface, id, scope).some(({ path }) => isAt(path))) readers.add(id);
  return [...readers];
}
