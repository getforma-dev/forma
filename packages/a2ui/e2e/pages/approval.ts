// A page whose agent stops to ask: a client, the forms for its questions, and a server that says what the test wants.
import { mirror } from '../../../ag-ui/src/forma.js';
import { createAgUiClient, interrupts, resume, selectAnswerable, text, type Interrupt, type ResumeEntry, type RunAgentInput } from '../../../ag-ui/src/index.js';
import { scriptAgent, type Answer } from '../../../ag-ui/src/testing.js';
import { renderInterrupts } from '../../src/approvals.js';
import { basicCatalog } from '../../src/basic.js';

const main = document.body.appendChild(document.createElement('main'));
const before = main.appendChild(document.createElement('button'));
before.textContent = 'Before';
const answers: (readonly ResumeEntry[] | undefined)[] = [];
/** What the next runs end with: questions, an error, or nothing. */
const next: (Interrupt[] | 'error')[] = [];

const serve: Answer = async function* ({ resume: given }) {
  agent.answer(serve);
  answers.push(given);
  const asked = next.shift() ?? [];
  // The run has begun, and the agent works on it.
  await new Promise(resolve => setTimeout(resolve, approval.works));
  if (asked === 'error') yield { type: 'RUN_ERROR', message: 'No.' };
  else if (asked.length > 0) yield { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: asked } };
};
const agent = scriptAgent(serve);
const client = createAgUiClient({ url: '/agent', families: [text(), interrupts()], fetch: agent.fetch });
let runs = 0;
const run = (more: Partial<RunAgentInput> = {}) => client.run({ threadId: 't', runId: `r${(runs += 1)}`, messages: [], ...more });
renderInterrupts(mirror(client.store, selectAnswerable), main, { catalog: basicCatalog, label: 'Reports assistant', answer: entries => run(resume(client.store, entries)) });

export const approval = {
  answers, next,
  /** How long the agent takes for a run, in milliseconds. */
  works: 100,
  async asks(...questions: object[]): Promise<void> {
    next.unshift(questions as Interrupt[]);
    await run();
  },
};
export type Approval = typeof approval;
Object.assign(globalThis, { approval });
