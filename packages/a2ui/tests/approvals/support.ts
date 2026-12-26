// A page with a client and the forms for what its agent asks, and a server that answers each request as the test says.
import { afterEach, beforeAll, expect, vi } from 'vitest';
import { mirror } from '../../../ag-ui/src/forma.js';
import { createAgUiClient, interrupts, resume, selectAnswerable, text, type Interrupt, type RunAgentInput, type RunResult } from '../../../ag-ui/src/index.js';
import { scriptAgent, type Answer, type ScriptStep } from '../../../ag-ui/src/testing.js';
import { renderInterrupts, type InterruptOptions } from '../../src/approvals.js';
import { loadFormReader } from '../../src/approvals/forms.js';
import { basicCatalog } from '../../src/basic.js';

export type Asked = Partial<Interrupt> & { id: string };
export const ask = (...list: Asked[]): ScriptStep => ({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: list.map(each => ({ reason: 'approval', ...each })) } });
export const DONE: ScriptStep = { type: 'RUN_FINISHED' };
export const BROKEN: ScriptStep = { type: 'RUN_ERROR', message: 'The model did not answer.' };

/** What makes a form of a schema is a file that a page loads with its first schema. late-schema.test.ts asks about the wait. */
beforeAll(() => loadFormReader());

/** What the page told its developer. No test of a form expects any, but for the two that say so. */
export const told: unknown[] = [];
globalThis.reportError = error => { told.push(error); };
afterEach(() => { expect(told.splice(0)).toEqual([]); });

/** An answer whose run begins at once, and whose events come when they are there. */
export const held = (events: Promise<ScriptStep[]>): Answer => async function* () { yield* await events; };

export function openPage(options: Partial<InterruptOptions> = {}) {
  const agent = scriptAgent();
  const { requests } = agent;
  const host = document.body.appendChild(document.createElement('main'));
  const client = createAgUiClient({ url: '/agent', families: [text(), interrupts()], fetch: agent.fetch });
  let runs = 0;
  const run = (more: Partial<RunAgentInput> = {}): Promise<RunResult> => client.run({ threadId: 't', runId: `r${(runs += 1)}`, messages: client.store.conversation(), ...more });
  const dispose = renderInterrupts(mirror(client.store, selectAnswerable), host, { catalog: basicCatalog, label: 'Reports assistant', answer: entries => run(resume(client.store, entries)), ...options });
  const frames = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.a2ui-surface')];
  const buttons = (index = 0): HTMLButtonElement[] => [...frames()[index]?.querySelectorAll<HTMLButtonElement>('.a2ui-button') ?? []];
  const wordsOn = (button: Element): string => button.querySelector('[data-a2ui-id]')?.textContent ?? '';
  const page = {
    host, client, run, requests, answer: agent.answer, dispose, frames, buttons,
    /** The words on the buttons of a form. */
    presses: (index = 0): string[] => buttons(index).map(wordsOn),
    sentence: (): string => host.querySelector('.a2ui-questions-text')?.textContent ?? '',
    /** The answers in the last request. */
    sent: () => requests.at(-1)?.resume,
    async asks(...list: Asked[]): Promise<void> {
      await page.arrives(...list);
      await page.settle();
    },
    /** The question is there, and no form takes a press yet. */
    async arrives(...list: Asked[]): Promise<void> {
      agent.answer([ask(...list)]);
      expect((await run()).status).toBe('finished');
    },
    /** Until a form takes a press. */
    async settle(): Promise<void> {
      await vi.waitFor(() => { for (const button of host.querySelectorAll('.a2ui-button')) expect(button.getAttribute('aria-disabled')).not.toBe('true'); }, 3_000);
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(600);
      else await new Promise(resolve => setTimeout(resolve, 600));
    },
    press(words: string, index = 0): void {
      const button = buttons(index).find(each => wordsOn(each) === words);
      if (!button) throw new Error(`no button "${words}" in ${page.presses(index).join()}`);
      button.click();
    },
    field: (index: number, question = 0): HTMLElement => frames()[question]!.querySelector<HTMLElement>(`[data-a2ui-id=field${index}]`)!,
    /** What a person types. */
    type(index: number, words: string, question = 0): void {
      const input = page.field(index, question).querySelector<HTMLInputElement>('input, textarea')!;
      input.value = words;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    /** Picks an option, or lets it go again. */
    pick(index: number, words: string, question = 0): void {
      const option = [...page.field(index, question).querySelectorAll('.a2ui-options label')].find(each => each.textContent === words);
      if (!option) throw new Error(`no option "${words}"`);
      const input = option.querySelector('input')!;
      input.checked = !input.checked || input.type === 'radio';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    /** What stands at a field beside its label. */
    note: (index: number): string => page.field(index).querySelector('.a2ui-notes')?.textContent ?? '',
  };
  return page;
}
export type Page = ReturnType<typeof openPage>;

export const object = (properties: object, required: string[] = [], more: object = {}): Record<string, unknown> => ({ type: 'object', properties, required, ...more });
export const APPROVED = object({ approved: { type: 'boolean' } }, ['approved']);
