// What the forms for an agent's questions (`approvals/`) use of core, the engine and the renderer: one list, which is
// handed to them when they are called. Their own files name none of it. `askPerson` loads the forms with the first
// question, and a bundler puts every file that a later file shares with the page into one more file that every page
// loads at once. A page that names neither `renderInterrupts` nor `askPerson` does not carry this list. The sentences
// of the forms are no part of it: they come with the forms.
import { createEffect, createRoot, createSignal, createUnownedRoot, untrack } from '@getforma/core';
import { isObject, isPrototypeKey, jsonEquals } from '../engine/json.js';
import { MAX_ROWS, MAX_SURFACES } from '../engine/limits.js';
import { MessageProcessor } from '../engine/processor.js';
import { byChance } from './context.js';
import { ID } from './element.js';
import { rest } from './focus.js';
import { formWords, sayWords } from './messages.js';
import { mountSurface } from './mount.js';
import { QUESTIONS } from './status.js';

/** In this order, and without names: a build does not shorten the name of a member, and every page with forms would carry 18 of them twice. */
export const KIT = [
  isObject, isPrototypeKey, jsonEquals, formWords,
  createEffect, createRoot, createSignal, createUnownedRoot, untrack,
  MAX_ROWS, MAX_SURFACES, MessageProcessor, byChance, ID, rest, sayWords, mountSurface, QUESTIONS,
] as const;
export type Kit = typeof KIT;
