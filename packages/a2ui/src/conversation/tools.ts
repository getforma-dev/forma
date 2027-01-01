// The tools that a page runs, as a conversation takes them. A page that does not call this carries none of it.
import { selectPendingToolCalls, tools, type EventFamily, type RunStore, type ToolRegistry } from '@getforma/ag-ui';

/** The page's tools, for `ConversationOptions.tools`. */
export interface PageTools {
  readonly family: EventFamily;
  /** Runs the calls that the last run left to the page, each with the consent that its registry asks. Gives whether there were any. */
  run(store: RunStore): Promise<boolean>;
}

/**
 * A registry of `@getforma/ag-ui` for a conversation, which then runs the calls of the agent and sends their results
 * back by itself. While a person is asked for consent nothing else goes out, and an agent that calls again and again
 * is stopped after eight rounds.
 */
export const pageTools = (registry: ToolRegistry): PageTools => ({
  family: tools(registry),
  async run(store) {
    const calls = selectPendingToolCalls(store);
    await Promise.all(calls.map(call => registry.run(call)));
    return calls.length > 0;
  },
});
