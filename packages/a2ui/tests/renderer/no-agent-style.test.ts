// AS-12: no message carries style. Whatever an agent writes, in a setting, in the data or as a theme, never becomes a
// class name or a `style` attribute. What it wrote is still drawn, as text and as plain attributes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { basicCatalog, createBasicCatalog, plainText } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { optionsFor } from './options.js';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
interface Entry { id: string; messages: { [operation: string]: Json }[] }
const { entries } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../gallery/gallery.json'), 'utf8')) as { entries: Entry[] };

/** What a hostile agent would like to see in a class or a style: a word of its own, a rule, an address. */
const MARK = 'zz-evil';
const hostile = (at: number): string => `${MARK}-${at} a2ui-surface-label" style="position:fixed;background:url(https://evil.example/${MARK})" class="${MARK}`;
/** Keys whose text holds the surface together. Everything else that is text is the agent's to choose. */
const STRUCTURE = new Set(['id', 'component', 'child', 'children', 'trigger', 'content', 'componentId', 'surfaceId', 'catalogId', 'version', '@path', '@call', 'path']);
/** Settings that a catalog limits to a few words. A processor that checks them refuses the whole message. */
const WORDS = new Set(['variant', 'fit', 'justify', 'align', 'direction', 'displayStyle', 'axis', 'name', 'min', 'max', 'url', 'posterUrl', 'severity']);

/**
 * Four ways to write the same messages as an attacker: every free text and all of the data; the settings with few words;
 * keys that no catalog has, and a weight that is no number; and all of it at once. A checked message is refused whole,
 * so each way reaches as far as it can.
 */
const WAYS: Record<string, { text: boolean; words: boolean; extra: boolean }> = {
  text: { text: true, words: false, extra: false }, words: { text: false, words: true, extra: false },
  extra: { text: false, words: false, extra: true }, all: { text: true, words: true, extra: true },
};
function poison(value: Json, key: string, way: (typeof WAYS)[string], count: { made: number }, inData = false): Json {
  if (typeof value === 'string') return STRUCTURE.has(key) && !inData ? value : (inData || WORDS.has(key) ? way.words || (inData && way.text) : way.text) ? hostile(count.made++) : value;
  if (Array.isArray(value)) return value.map(each => poison(each, key, way, count, inData));
  if (value === null || typeof value !== 'object') return value;
  const poisoned = Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, poison(inner, name, way, count, inData || (key === 'updateDataModel' && name === 'value'))]));
  return way.extra && !inData && typeof value.component === 'string' ? { ...poisoned, weight: hostile(count.made++), class: hostile(count.made++), style: hostile(count.made++) } : poisoned;
}

afterEach(() => document.body.replaceChildren());

it('no string from a message reaches a style attribute or a class name', () => {
  const count = { made: 0 };
  let drawn = 0, asText = 0, asAttribute = 0;
  for (const catalog of [basicCatalog, createBasicCatalog({ components: { Text: { impl: plainText } } })]) {
    for (const entry of entries) {
      for (const messages of [entry.messages, ...Object.values(WAYS).map(way => entry.messages.map(message => poison(message, '', way, count) as Entry['messages'][number]))]) {
        const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], ...optionsFor('permissive') });
        const host = document.body.appendChild(document.createElement('main'));
        const drawing = renderSurfaces(processor, host);
        // A theme is no part of 1.0. A processor that lets it through must not read it.
        const [create, ...rest] = messages as { createSurface: { [key: string]: Json } }[];
        processor.processMessages([{ ...create, createSurface: { ...create!.createSurface, theme: { primaryColor: `red;background:url(https://evil.example/${MARK})`, class: MARK } } }, ...rest]);
        // What a person would do: open what opens.
        host.querySelectorAll<HTMLElement>('.a2ui-modal-trigger, [role=tab]').forEach(control => control.click());

        for (const element of [host, ...host.querySelectorAll('*')]) {
          // Every class is one of the package's own words.
          for (const name of element.classList) expect(name, `${entry.id}: class of <${element.localName}>`).toMatch(/^a2ui-[a-z]+(-[a-z]+)*$/);
          const style = element.getAttribute('style') ?? '';
          expect(style, `${entry.id}: style of <${element.localName}>`).not.toMatch(/evil|url\(|fixed|zz-/i);
          // The few styles the package sets itself are its own, with numbers and its own words in them.
          expect(style, `${entry.id}: style of <${element.localName}>`).toMatch(/^(?:(?:contain|flex-grow|min-block-size|position|top|inset|z-index|box-sizing|max-width|max-height|min-height|overflow|overflow-clip-margin|color|background-color): ?[\w .,%()+*/-]*;? ?)*$/);
          for (const { name, value } of element.attributes) if (name !== 'class' && name !== 'style' && value.includes(MARK)) asAttribute += 1;
        }
        if (host.querySelector('[data-a2ui-id]')) drawn += 1;
        if (host.textContent.includes(MARK)) asText += 1;
        drawing.dispose();
        host.remove();
      }
    }
  }
  // The messages were drawn, and what was written in them is on the page: as text, and in attributes that are neither.
  expect(count.made).toBeGreaterThan(5_000);
  expect(drawn).toBeGreaterThan(entries.length * 4);
  expect(asText).toBeGreaterThan(entries.length);
  expect(asAttribute).toBeGreaterThan(100);
});
