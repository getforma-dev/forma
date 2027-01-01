import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Json } from '../../../shared/fuzz.js';
import { FORMA_VALIDATION, MessageProcessor, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type A2uiReport, type Catalog, type ValidationConfig } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';
import { basicCatalog } from '../conformance/catalogs.js';
import { contentsOf } from '../validation/support.js';
import { gallery, isRecord, sharedCases } from './support.js';

/** A page that writes down why it refused something. */
function page(catalogs: readonly Catalog[], validation: ValidationConfig) {
  const processor = new MessageProcessor({ catalogs, validation, locale: 'en-US' });
  const errors: A2uiReport[] = [];
  processor.onReport(report => { if (report.level === 'error') errors.push(report); });
  const contents = (): string => JSON.stringify(processor.surfaceIds().map(id => [id, contentsOf(processor.surface(id)!)]));
  return {
    processor, contents,
    /** The report of the message that was refused, if it was. */
    send(message: Json): A2uiReport | undefined {
      errors.length = 0;
      processor.processMessages([message]);
      expect(errors.length).toBeLessThan(2);
      return errors[0];
    },
  };
}

it('is taken whole or changes nothing, one by one as in one list', async () => {
  // The cases of one file have one list of catalogs, so each is read once.
  const read = new Map<Json[], Catalog[]>([]);
  const cases = [...gallery().map(messages => ({ catalogs: [] as Json[], messages })), ...sharedCases()].filter(({ messages }) => JSON.stringify(messages).length < 20_000);
  for (const { catalogs } of cases) if (!read.has(catalogs)) read.set(catalogs, catalogs.length === 0 ? [basicCatalog()] : catalogs.map(catalogFromDocument));
  const lists = [...read.values()];
  const seeds: Json[] = cases.map(({ catalogs, messages }) => ({ catalogs: lists.indexOf(read.get(catalogs)!), messages }));

  await campaign(seeds, input => {
    if (!isRecord(input) || !Array.isArray(input.messages)) return false;
    const { messages } = input;
    const catalogs = lists[Number(input.catalogs)] ?? lists[0]!;
    let isTaken = messages.length > 0;
    const pages = [STRICT_VALIDATION, FORMA_VALIDATION, PERMISSIVE_VALIDATION].map(validation => page(catalogs, validation));
    // Two that get only what the strict one takes, so that they hold the same.
    const others = [FORMA_VALIDATION, PERMISSIVE_VALIDATION].map(validation => page(catalogs, validation));
    for (const message of messages) {
      const text = JSON.stringify(message);
      for (const [index, { send, contents, processor }] of pages.entries()) {
        const before = contents();
        const refusal = send(message);
        expect(JSON.stringify(message), 'the caller\'s message is changed').toBe(text);
        if (refusal !== undefined) {
          isTaken = false;
          expect([refusal.message === '', refusal.origin]).toEqual([false, 'message']);
          expect(contents(), 'a message that was refused changed something').toBe(before);
        } else if (index === 0) {
          for (const other of others) {
            expect(other.send(message), 'what the strict settings take, the others take').toBeUndefined();
            expect(other.contents()).toBe(contents());
          }
        }
        expect(processor.surfaceIds().length).toBeLessThanOrEqual(32);
      }
    }
    const [, forma] = pages;
    const once = page(catalogs, FORMA_VALIDATION);
    once.processor.processMessages(messages);
    expect(once.contents()).toBe(forma!.contents());
    expect(Object.keys(Object.prototype)).toEqual([]);
    for (const { processor } of pages) processor.dispose();
    expect(forma!.processor.activeSubscriptions()).toBe(0);
    return isTaken;
  });
}, TIME_LIMIT);
