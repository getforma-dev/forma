// What happens when a person uses a component: an event for the agent, or a function that runs here.
import type { Metadata, UserAction } from '../generated/types.js';
import { resolveDynamic, type Evaluation } from './dynamic.js';
import { A2uiError } from './errors.js';
import { copyJson, isObject } from './json.js';
import { metadataFor } from './metadata.js';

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
 * Throws A2uiError: INVALID_ACTION for something that is no action, VALIDATION_FAILED for metadata that is none, or the
 * failure of the value that did not resolve.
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

  const catalogId = surface.component(componentId).catalog()?.id;
  return {
    name,
    ...(userMessage && { userMessage }),
    surfaceId: surface.id,
    sourceComponentId: componentId,
    ...(catalogId !== undefined && catalogId !== surface.catalogId && { catalogId }),
    timestamp: surface.environment.now().toISOString(),
    // Copied without the members that are undefined.
    context: copyJson(resolved) as Record<string, unknown>,
    ...(metadata !== undefined && { metadata: metadataFor(metadata, componentId) }),
  };
}
