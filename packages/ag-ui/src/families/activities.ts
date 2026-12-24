import type { ActivityMessage, Metadata } from '../generated/types.js';
import { applyPatch } from '../json-patch.js';
import type { EventFamily, RunStore } from '../store.js';

// It keeps nothing of its own: an activity is a message of the conversation.
const ACTIVITIES: EventFamily<undefined> = {
  name: 'activities',
  types: ['ACTIVITY_SNAPSHOT', 'ACTIVITY_DELTA'],
  init: () => undefined,
  reduce(event, { conversation, limits, warn }) {
    if (event.type !== 'ACTIVITY_SNAPSHOT' && event.type !== 'ACTIVITY_DELTA') return;
    const { messageId: id, activityType, subagentRunId } = event;
    const known = conversation.get(id);
    if (known ? known.role !== 'activity' : event.type === 'ACTIVITY_DELTA') return warn(`not-an-activity:${id}`);
    if (event.type === 'ACTIVITY_SNAPSHOT') {
      if (known && event.replace === false) return;
      // A snapshot replaces the content and the owner. The metadata gathered so far stays.
      return conversation.put({
        id, role: 'activity', activityType, content: event.content,
        ...(subagentRunId !== undefined && { subagentRunId }),
        ...(known?.metadata && { metadata: known.metadata }),
      });
    }
    const activity = known as ActivityMessage;
    const result = applyPatch(activity.content, event.patch, limits);
    if (!result.applied) return warn(`patch-not-applied:ACTIVITY_DELTA:${id}: ${result.reason}`);
    const { value } = result;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return warn(`patch-not-applied:ACTIVITY_DELTA:${id}: the content must stay an object`);
    conversation.put({ ...activity, activityType, content: value as Metadata });
  },
};

/** Activities, from their snapshots and the changes to them. One of a type the page does not know is kept. */
export const activities = (): EventFamily<undefined> => ACTIVITIES;

/** The activities of the conversation, in arrival order. */
export const selectActivities = (store: RunStore): ActivityMessage[] =>
  store.conversation().filter((message): message is ActivityMessage => message.role === 'activity');
