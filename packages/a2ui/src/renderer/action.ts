// What a person does with a component: the action a property holds, run inside the gesture.
import { untrack } from '@getforma/core';
import { resolveAction } from '../engine/action.js';
import { newBudget, type Scope } from '../engine/dynamic.js';
import { reportOf } from '../engine/errors.js';
import type { SurfaceModel } from '../engine/surface.js';

/**
 * Resolves the action and dispatches it before it returns, so that whatever it opens still counts as the person's own
 * doing. Never throws: a failure is reported. A property that the agent left out does nothing.
 */
export function act(surface: SurfaceModel, componentId: string, scope: Scope, name: string, event?: Event): void {
  untrack(() => {
    try {
      const property = surface.component(componentId).property(name);
      if (property === undefined) return;
      const action = resolveAction(property, componentId, {
        surface, scope, read: path => surface.dataModel.get(path), isUserActivated: event?.isTrusted === true, inAction: true, budget: newBudget(),
      });
      if (action !== undefined) surface.dispatch(action);
    } catch (error) {
      surface.report(reportOf(error, componentId));
    }
  });
}
