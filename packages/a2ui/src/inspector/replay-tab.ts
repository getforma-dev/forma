// The tab that takes a run again, step by step, in a page of its own.
import type { Catalog } from '../engine/catalog.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { isObject } from '../engine/json.js';
import { countsOf, type Tab } from './desk.js';
import { pageOfItsOwn } from './frame.js';
import { button, cut, el, List, preview } from './parts.js';
import { readRecording, type RecordedStep, type Recording } from './recording.js';
import { replay, type Replay, type ReplayOptions } from './replay.js';

const WHOSE = { agent: 'the agent sent', person: 'a person changed', page: 'the page' };

function wordsFor({ by, message, end, refused }: RecordedStep): string {
  if (end) return end === 'complete' ? 'the run was complete' : 'the run broke off';
  const [kind, body] = isObject(message) ? Object.entries(message).find(([, body]) => isObject(body)) ?? [] : [];
  const { surfaceId = '', path = '', value } = isObject(body) ? body : {};
  const what = kind === 'updateDataModel' ? `${String(path)} = ${preview(value)}` : '';
  return cut(`${refused ? 'REFUSED ' : ''}${WHOSE[by]} ${kind ?? 'something'} ${String(surfaceId)} ${what}`, 300);
}

export function replayTab(catalogs: readonly Catalog<ComponentImplementation>[], options: Omit<ReplayOptions, 'catalogs'>): Tab & { load(recording: Recording): void; dispose(): void } {
  let recording: Recording | undefined;
  let live: Replay | undefined;
  let frame: HTMLIFrameElement | undefined;
  const said = el('span', { role: 'status' });
  const list = new List({ label: 'Steps', choose: id => { void live?.go(Number(id)).then(tell); } });
  const go = (to: number): void => { if (live) list.choose(String(Math.min(live.length, Math.max(0, to)))); };
  const [first, back, next, last] = [button('First', () => go(0)), button('Back', () => go((live?.position ?? 0) - 1)), button('Next', () => go((live?.position ?? 0) + 1)), button('Last', () => go(Infinity))];
  const file = el('input', { type: 'file', accept: '.json,application/json' });
  const stage = el('div', { class: 'stage' });

  const tell = (): void => {
    const { position = 0, length = 0, drawn } = live ?? {};
    first.disabled = back.disabled = position === 0;
    next.disabled = last.disabled = position === length;
    said.textContent = recording === undefined ? '' : `Step ${position} of ${length}${drawn ? `: ${countsOf(drawn)}` : ''}${recording.scrubbed ? '. With stand-ins for what was written' : ''}`;
  };
  const clear = (): void => {
    live?.dispose();
    frame?.remove();
    live = frame = recording = undefined;
  };
  const load = (loaded: Recording): void => {
    clear();
    recording = loaded;
    const missing = loaded.catalogs.filter(id => !catalogs.some(catalog => catalog.id === id));
    const { steps } = loaded;
    list.chosen = undefined;
    list.show({
      count: steps.length + 1, id: String, find: Number,
      at: index => {
        const step = steps[index - 1];
        return step === undefined ? { cells: ['0', 'before the first step'] } : { cells: [String(index), `${(step.at / 1_000).toFixed(3)} s`.padStart(11), wordsFor(step)], ...(step.refused && { mark: 'bad' }) };
      },
    });
    frame = pageOfItsOwn('The replay', body => {
      live = replay(loaded, body, { ...options, catalogs });
      go(steps.length);
      if (missing.length > 0) said.textContent = `This page does not have the catalog ${missing.map(id => cut(id)).join(', ')}, so what uses it is not drawn.`;
    });
    stage.replaceChildren(frame);
  };
  file.addEventListener('change', () => {
    const [chosen] = file.files ?? [];
    // The same file may be chosen again.
    file.value = '';
    chosen?.text().then(text => load(readRecording(text))).catch((error: unknown) => {
      clear();
      list.show({ count: 0, at: () => ({ cells: [] }), id: String, find: () => -1 });
      tell();
      said.textContent = error instanceof Error ? error.message : 'The file cannot be read.';
    });
  });
  list.show({ count: 0, at: () => ({ cells: [] }), id: String, find: () => -1 }, 'Choose "Replay" on a run, or open a file that was exported.');
  tell();
  return {
    element: el('div', { class: 'tab' }, el('div', { class: 'tools' }, first, back, next, last, el('label', {}, 'Open a file', file), said), el('div', { class: 'split' }, list.element, stage)),
    refresh() {},
    load,
    dispose: clear,
  };
}
