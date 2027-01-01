/** The questions of an agent that stopped to ask, as forms that a person answers. For a page that carries `@getforma/ag-ui`. */
// The list first: a bundle then has the forms after what they use, where they compress best.
import { KIT } from './renderer/forms-kit.js';
import { drawInterrupts, type InterruptOptions, type RenderInterrupts } from './approvals/forms.js';

export type { InterruptOptions };

/**
 * Draws what the agent asks at the end of `host`, one form for each question, and one sentence above them that says how
 * it stands. Give it `mirror(client.store, selectAnswerable)`. The answers go to `answer` together, when a person has
 * answered the last one. A form leaves when a run has its answer, and stands again as it was when that run breaks off.
 * Gives the function that takes all of it away, which also happens when the root or effect it was called in ends.
 *
 * A page with `conversation` has `askPerson` of `./conversation`, which loads these forms with the first question.
 */
export const renderInterrupts: RenderInterrupts = (questions, host, options) => drawInterrupts(KIT, questions, host, options);
