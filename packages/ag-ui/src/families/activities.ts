import type { ActivityMessage, Metadata } from '../generated/types.js';
import { applyPatch, equal, type DocumentSizes } from '../json-patch.js';
import type { EventFamily, RunStore } from '../store.js';

// An activity is a message of the conversation, so all that is kept here is the sizes of the contents.
const ACTIVITIES: EventFamily<DocumentSizes> = {
  name: 'activities',
  types: ['ACTIVITY_SNAPSHOT', 'ACTIVITY_DELTA'],
  init: () => new WeakMap(),
  reduce(event, { state: sizes, conversation, limits, warn }) {
    if (event.type !== 'ACTIVITY_SNAPSHOT' && event.type !== 'ACTIVITY_DELTA') return;
    const { messageId: id, activityType, subagentRunId } = event;
    const known = conversation.get(id);
    if (known ? known.role !== 'activity' : event.type === 'ACTIVITY_DELTA') return warn(`not-an-activity:${id}`);
    // One that says the same stays the same object, so what draws it does not run again.
    const put = (next: ActivityMessage): void => { if (!equal(known, next)) conversation.put(next); };
    if (event.type === 'ACTIVITY_SNAPSHOT') {
      if (known && event.replace === false) return;
      // A snapshot replaces the content and the owner. The metadata gathered so far stays.
      return put({
        id, role: 'activity', activityType, content: event.content,
        ...(subagentRunId !== undefined && { subagentRunId }),
        ...(known?.metadata && { metadata: known.metadata }),
      });
    }
    const activity = known as ActivityMessage;
    const result = applyPatch(activity.content, event.patch, limits, sizes);
    if (!result.applied) return warn(`patch-not-applied:ACTIVITY_DELTA:${id}: ${result.reason}`);
    const { value } = result;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return warn(`patch-not-applied:ACTIVITY_DELTA:${id}: the content must stay an object`);
    put({ ...activity, activityType, content: value as Metadata });
  },
};

/** Activities, from their snapshots and the changes to them. One of a type the page does not know is kept. */
export const activities = (): EventFamily => ACTIVITIES;

/**
 * The activities of the conversation, in arrival order. One that did not change is the same object as before, and one that
 * a message snapshot dropped is not in the list any more. No event says so on its own.
 */
export const selectActivities = (store: RunStore): ActivityMessage[] =>
  store.conversation().filter((message): message is ActivityMessage => message.role === 'activity');
