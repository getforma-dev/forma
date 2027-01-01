// tests/recorded.test.ts
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { recordedAnswers, scriptAgent } from '@getforma/ag-ui/testing';
import { basicCatalog } from '@getforma/a2ui/basic';
import { drawRecording } from '@getforma/a2ui/testing';
import { openTalk } from '../src/talk.js';
import { PAGE } from './shelf.js';

const recording = (name: string) => readFileSync(`tests/fixtures/${name}.json`, 'utf8');
afterEach(() => vi.unstubAllGlobals());

it('the page of the recording is drawn without a mistake: a line, a list of two and a field', async () => {
  const screen = await drawRecording(recording('two-rows'), basicCatalog);
  expect(screen.reports()).toEqual([]);
  const parts = screen.tree().children?.map(({ type, children }) => [type, children?.length]);
  expect(parts).toEqual([['Text', undefined], ['List', 2], ['TextField', undefined]]);
  screen.dispose();
});

it('the page gets the run as it was: an answer that broke off is told as one', async () => {
  const agent = scriptAgent([], [], ...recordedAnswers(recording('lost-answer')));
  vi.stubGlobal('fetch', agent.fetch);
  document.body.innerHTML = PAGE;
  const talk = openTalk(document.querySelector('main')!);
  await talk.opened;
  expect((await talk.say('Is the saw there?')).kind).toBe('cut');
  talk.dispose();
});
