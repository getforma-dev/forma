import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Json } from '../../../shared/fuzz.js';
import { A2uiError, DataModel, formatPointer, parsePointer } from '../../src/engine.js';
import { gallery, isRecord, sharedCases } from './support.js';

const copy = (value: unknown): unknown => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const WATCHED = ['/', '/rows', '/rows/0', '/rows/0/name', '/a', '/note', '/user/name'];

/** Every write to data in the fixtures, a list for each surface. */
const seeds = (): Json[] => [...gallery(), ...sharedCases().map(({ messages }) => messages)].map(messages => messages.flatMap(message => {
  if (!isRecord(message)) return [];
  const { createSurface: made, updateDataModel: write } = message;
  if (isRecord(made) && made.dataModel !== undefined) return [{ path: '/', value: made.dataModel }];
  return isRecord(write) ? [{ path: write.path ?? '/', value: write.value ?? null }] : [];
})).filter(writes => writes.length > 0 && JSON.stringify(writes).length < 20_000);

it('stands where it was written, and tells exactly those who see a change', async () => {
  await campaign(seeds(), writes => {
    if (!Array.isArray(writes)) return false;
    const model = new DataModel();
    const told = new Map<string, unknown[]>();
    const watched = [...WATCHED, ...writes.flatMap(write => (isRecord(write) && typeof write.path === 'string' ? [write.path] : []))].filter(path => {
      try {
        parsePointer(path);
        return true;
      } catch {
        return false;
      }
    });
    for (const path of new Set(watched)) model.subscribe(path, value => told.set(path, [...told.get(path) ?? [], copy(value)]));
    let isTaken = writes.length > 0;
    for (const write of writes) {
      if (!isRecord(write) || typeof write.path !== 'string') {
        isTaken = false;
        continue;
      }
      const { path, value = null } = write;
      const before = new Map([...new Set(watched)].map(path => [path, copy(model.get(path))]));
      const [all, version] = [JSON.stringify(model.get('/')), model.version];
      told.clear();
      try {
        model.set(path, value);
      } catch (error) {
        if (!(error instanceof A2uiError)) throw error;
        expect(['DATA_ERROR', 'RECURSION_LIMIT_EXCEEDED']).toContain(error.code);
        expect([JSON.stringify(model.get('/')), model.version, told.size]).toEqual([all, version, 0]);
        isTaken = false;
        continue;
      }
      const segments = parsePointer(path);
      expect(parsePointer(formatPointer(segments))).toEqual(segments);
      // A write of null deletes: the root is empty then, and a list keeps the place.
      const there = copy(model.get(path));
      expect(there).toEqual(value !== null ? copy(value) : segments.length === 0 ? {} : there === null ? null : undefined);
      for (const [path, was] of before) {
        const is = copy(model.get(path));
        const isChanged = JSON.stringify(was) !== JSON.stringify(is) && !isSame(was, is);
        expect(told.get(path) ?? [], path).toEqual(isChanged ? [is] : []);
      }
    }
    return isTaken;
  });
}, TIME_LIMIT);

/** Whatever the order of the members. */
function isSame(one: unknown, other: unknown): boolean {
  if (Array.isArray(one) && Array.isArray(other)) return one.length === other.length && one.every((item, index) => isSame(item, other[index]));
  if (!isRecord(one) || !isRecord(other)) return one === other;
  const names = Object.keys(one);
  return names.length === Object.keys(other).length && names.every(name => Object.hasOwn(other, name) && isSame(one[name], other[name]));
}
