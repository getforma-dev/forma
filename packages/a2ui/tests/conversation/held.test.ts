// What the switch for the sentences under a field costs the fields that nobody was in: their rules do not run again.
import { afterEach, expect, it, vi } from 'vitest';
import { scriptAgent, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { createBasicCatalog } from '../../src/basic.js';
import { conversation } from '../../src/conversation.js';
import { create, snapshot, type Fields } from '../bridge/support.js';

const rules = vi.hoisted(() => ({ runs: 0 }));
vi.mock('../../src/basic/typed-values.js', async load => {
  const real = await load<typeof import('../../src/basic/typed-values.js')>();
  const problem: typeof real.judged.problem = props => { rules.runs += 1; return real.judged.problem(props); };
  return { ...real, judged: { ...real.judged, problem } };
});

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

it('an answer that draws in small pieces runs the rules of no field again, but where the person entered something meanwhile', async () => {
  const names = ['a', 'b', 'c'];
  const fields = names.map(id => ({ id, component: 'TextField', label: id, value: { '@path': `/${id}` }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': `/${id}` } } }, message: 'Needed.' }] }));
  const FORM = snapshot([create('form', { components: [{ id: 'root', component: 'Column', children: names }, ...fields], dataModel: {} })], 'a2ui-surface-form');
  // Each changes one value that no field shows.
  const pieces = Array.from({ length: 20 }, (_, n): Fields => ({
    type: 'ACTIVITY_DELTA', messageId: 'a2ui-surface-form', activityType: 'a2ui-surface',
    patch: [{ op: 'add', path: '/a2ui_operations/-', value: { version: '1.0', updateDataModel: { surfaceId: 'form', path: '/count', value: n } } }],
  }));
  const script = (...events: Fields[]): ScriptStep[] => events as unknown as ScriptStep[];
  document.body.innerHTML = '<div><template data-forma-thread="t.1"></template></div>';
  const agent = scriptAgent(script(FORM), script(...pieces), script(...pieces));
  let meanwhile = (): void => {};
  const talk = conversation({
    url: '/agent', catalogs: [createBasicCatalog()], place: document.querySelector('div'), tell: () => undefined,
    fetch: (url, init) => { const answer = agent.fetch(url, init); meanwhile(); return answer; },
  });
  await talk.say('A form');
  const input = document.querySelector('input')!;
  expect(rules.runs).toBeGreaterThanOrEqual(names.length);

  rules.runs = 0;
  await talk.say('Count');
  expect([rules.runs, talk.processor.surface('form')?.dataModel.get('/count')]).toEqual([0, 19]);

  // There the sentences are held, which every field hears of.
  meanwhile = () => { input.value = 'Eve'; input.dispatchEvent(new Event('input', { bubbles: true })); };
  await talk.say('Count once more');
  expect([rules.runs > pieces.length, input.value]).toEqual([true, 'Eve']);
  talk.dispose();
});
