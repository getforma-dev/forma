// What happens when a person uses a component: an event for the agent, or a function that runs here.
import type { Metadata, UserAction } from '../generated/types.js';
import { resolveDynamic, type Evaluation } from './dynamic.js';
import { A2uiError } from './errors.js';
import { isObject } from './json.js';
import { MAX_ACTION_BYTES, MAX_ACTION_VALUES } from './limits.js';
import { metadataFor } from './metadata.js';

/**
 * A copy function for what one action holds, without the members that are undefined. A context may bind one large value
 * many times, and each binding is a copy of it, so it counts before it copies.
 */
function createCopier(): (value: unknown) => unknown {
  let [values, bytes] = [MAX_ACTION_VALUES, MAX_ACTION_BYTES];
  const spend = (text: string, count: number): void => {
    values -= count;
    bytes -= 1;
    // A text is never shorter as JSON, so one that cannot fit is not written out.
    // Outside ASCII a character has at most two bytes more than its length.
    if (values >= 0 && text.length <= bytes) bytes -= JSON.stringify(text).length + 2 * (text.match(/[^\0-\x7f]/gu)?.length ?? 0);
    else bytes = -1;
    if (bytes < 0) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `An action may hold ${MAX_ACTION_VALUES} values and ${MAX_ACTION_BYTES} bytes.`);
  };
  const copy = (value: unknown): unknown => {
    const isContainer = value !== null && typeof value === 'object';
    spend(isContainer ? '' : String(value), 1);
    if (Array.isArray(value)) return Array.from(value, copy);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined).map(([key, member]) => {
      spend(key, 0);
      return [key, copy(member)];
    }));
  };
  return copy;
}

/**
 * The action to dispatch for a component's `action` property, with its context read from the data now. Undefined when
 * the action ran here and nothing leaves the page.
 *
 * A `functionCall` runs in the page, and what it returns goes nowhere.
 * An action is an object whose one property is `event` or `functionCall`: an object that only has an `event` among
 * other things is data. A context entry that stands for nothing is left out.
 *
 * `metadata` is what the page itself attaches for the agent, such as a signature. The component's own metadata is not
 * copied: the agent wrote that.
 *
 * Throws A2uiError: INVALID_ACTION for something that is no action, RECURSION_LIMIT_EXCEEDED for one too large to send,
 * VALIDATION_FAILED for metadata that is none, or the failure of the value that did not resolve.
 */
export function resolveAction(action: unknown, componentId: string, evaluation: Evaluation, metadata?: Metadata): UserAction | undefined {
  const { surface } = evaluation;
  const invalid = (problem: string): A2uiError => new A2uiError('INVALID_ACTION', `The action of component "${componentId}" ${problem}.`, { componentId });
  if (!isObject(action) || Object.keys(action).length !== 1) throw invalid('must be an object with one property, event or functionCall');
  const { event, functionCall } = action;
  if (isObject(functionCall) && Object.hasOwn(functionCall, '@call')) {
    resolveDynamic(functionCall, evaluation);
    return undefined;
  }
  if (!isObject(event) || typeof event.name !== 'string') throw invalid('must have an event with a name');
  const { name, context = {} } = event;
  if (!isObject(context)) throw invalid('must have an object for its context');
  // The standard's order: the context first, then the sentence. A sentence that is null or empty is left out.
  const resolved = Object.fromEntries(Object.entries(context).map(([key, value]) => [key, resolveDynamic(value, evaluation)]));
  const userMessage = resolveDynamic(event.userMessage, evaluation) ?? '';
  if (typeof userMessage !== 'string') throw invalid('must have text for its userMessage');

  const copy = createCopier();
  copy(userMessage);
  const catalogId = surface.component(componentId).catalog()?.id;
  return {
    name,
    ...(userMessage && { userMessage }),
    surfaceId: surface.id,
    sourceComponentId: componentId,
    ...(catalogId !== undefined && catalogId !== surface.catalogId && { catalogId }),
    timestamp: surface.environment.now().toISOString(),
    context: copy(resolved) as Record<string, unknown>,
    ...(metadata !== undefined && { metadata: metadataFor(metadata, componentId) }),
  };
}
