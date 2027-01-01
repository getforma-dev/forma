import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Json } from '../../../shared/fuzz.js';
import { countValues } from '../../../shared/json.js';
import { enforce, MalformedEventError } from '../../src/enforce.js';
import type { JsonPatchOperation } from '../../src/index.js';
import { applyPatch, type DocumentSizes } from '../../src/json-patch.js';
import { nestsDeeper } from '../../src/json.js';
import { LimitError, resolveLimits } from '../../src/limits.js';
import { isRecord, vectors } from './support.js';

const LIMITS = { ...resolveLimits(), maxPatchedValues: 300, maxPatchOperations: 12 };

/** The operations as the reader lets them through, or nothing. */
function operationsOf(patch: Json | undefined): readonly JsonPatchOperation[] | undefined {
  try {
    const event = enforce({ type: 'STATE_DELTA', delta: patch }, LIMITS.maxJsonDepth, () => {});
    return event?.type === 'STATE_DELTA' ? event.delta : undefined;
  } catch (error) {
    if (error instanceof MalformedEventError || error instanceof LimitError) return undefined;
    throw error;
  }
}

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  Object.freeze(value);
  Object.values(value).forEach(freeze);
}

it('is applied whole or not at all, and changes nothing that it was given', async () => {
  await campaign(vectors() as unknown as Json[], input => {
    if (!isRecord(input) || input.doc === undefined || nestsDeeper(input.doc, LIMITS.maxJsonDepth)) return false;
    const { doc, patch } = input;
    const operations = operationsOf(patch);
    if (operations === undefined) return false;
    freeze(doc);
    freeze(operations);
    const sizes: DocumentSizes = new WeakMap();
    let result;
    try {
      result = applyPatch(doc, operations, LIMITS, sizes);
    } catch (error) {
      if (!(error instanceof LimitError)) throw error;
      return false;
    }
    expect(Object.keys(Object.prototype)).toEqual([]);
    if (!result.applied) {
      expect(result.reason).not.toBe('');
      return false;
    }
    const { value } = result;
    const names = operations.flatMap(({ path, from = '' }: { path: string; from?: string }) => `${path}/${from}`.split('/'));
    expect(names.filter(name => ['__proto__', 'constructor', 'prototype'].includes(name)), 'a path through a prototype key').toEqual([]);
    // Each operation by itself, on what the ones before it left, as JSON that shares nothing.
    const each = operations.reduce<unknown>((held, operation) => {
      const next = applyPatch(JSON.parse(JSON.stringify(held)), [operation], LIMITS);
      if (!next.applied) throw new Error(`alone it does not apply: ${next.reason}`);
      return next.value;
    }, doc);
    expect(JSON.stringify(value)).toBe(JSON.stringify(each));
    expect(countValues(value)).toBeLessThanOrEqual(Math.max(LIMITS.maxPatchedValues, countValues(doc)));
    if (typeof value === 'object' && value !== null) expect(sizes.get(value)).toBe(countValues(value));
    // What was given back holds: every value of it is where the patch says.
    expect(applyPatch(value, [{ op: 'test', path: '', value: each } as JsonPatchOperation], { ...LIMITS, maxPatchedValues: 1e6 })).toEqual({ applied: true, value });
    return true;
  });
}, TIME_LIMIT);
