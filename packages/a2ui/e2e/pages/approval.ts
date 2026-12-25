// A page whose agent stops to ask: a client, the forms for its questions, and a server that says what the test wants.
import { mirror } from '../../../ag-ui/src/forma.js';
import { createAgUiClient, interrupts, resume, selectAnswerable, text, type ResumeEntry, type RunAgentInput } from '../../../ag-ui/src/index.js';
import { renderInterrupts } from '../../src/approvals.js';
import { basicCatalog } from '../../src/basic.js';

const main = document.body.appendChild(document.createElement('main'));
const before = main.appendChild(document.createElement('button'));
before.textContent = 'Before';
const answers: (readonly ResumeEntry[] | undefined)[] = [];
/** What the next runs end with: questions, an error, or nothing. */
const next: (readonly object[] | 'error')[] = [];

const fetch = async (_url: unknown, init?: RequestInit): Promise<Response> => {
  const { threadId, runId, resume: given } = JSON.parse(String(init?.body)) as RunAgentInput;
  answers.push(given);
  const asked = next.shift() ?? [];
  const end = asked === 'error' ? { type: 'RUN_ERROR', message: 'No.' } : { type: 'RUN_FINISHED', threadId, runId, ...(asked.length > 0 && { outcome: { type: 'interrupt', interrupts: asked } }) };
  // A person can see that the answer was sent.
  await new Promise(resolve => setTimeout(resolve, 100));
  return new Response([{ type: 'RUN_STARTED', threadId, runId }, end].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
};
const client = createAgUiClient({ url: '/agent', families: [text(), interrupts()], fetch: fetch as typeof globalThis.fetch });
let runs = 0;
const run = (more: Partial<RunAgentInput> = {}) => client.run({ threadId: 't', runId: `r${(runs += 1)}`, messages: [], ...more });
renderInterrupts(mirror(client.store, selectAnswerable), main, { catalog: basicCatalog, label: 'Reports assistant', answer: entries => run(resume(client.store, entries)) });

export const approval = {
  answers, next,
  async asks(...questions: object[]): Promise<void> {
    next.unshift(questions);
    await run();
  },
};
export type Approval = typeof approval;
Object.assign(globalThis, { approval });
