import type { TokenUsage } from '../generated/types.js';
import type { EventFamily, RunStore } from '../store.js';

/**
 * Token counts by the standard's accounting. `inputTokens` and `outputTokens` hold every token, and `totalTokens` is
 * the two together. The cached, cache-write and reasoning counts are parts of them, so never add those. A count that
 * is absent is unknown, not zero.
 */
export type TokenCounts = Omit<TokenUsage, 'provider' | 'model'>;

/** What the model calls of one run used, those of its subagents included. */
export interface RunUsage {
  /** One entry for each provider and model. */
  readonly entries: readonly TokenUsage[];
  /** The entries together. A count that one of them does not know is not known here either. */
  readonly total: TokenCounts;
}

const COUNTS = ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cachedInputTokens', 'cacheWriteInputTokens'] as const;

function add(all: readonly TokenCounts[]): TokenCounts {
  const total: TokenCounts = {};
  for (const name of COUNTS) {
    const counts = all.map(entry => entry[name]);
    if (counts.every(count => count !== undefined)) total[name] = counts.reduce((sum, count) => sum + count, 0);
  }
  return total;
}

function read(reported: readonly TokenUsage[]): RunUsage {
  const groups = new Map<string, TokenUsage[]>();
  for (const entry of reported) {
    const { provider, model, inputTokens, outputTokens } = entry;
    const key = JSON.stringify([provider, model]);
    // The total is defined as the two together, so a producer may leave it out.
    const isKnown = entry.totalTokens === undefined && inputTokens !== undefined && outputTokens !== undefined;
    const group = groups.get(key) ?? [];
    group.push(isKnown ? { ...entry, totalTokens: inputTokens + outputTokens } : entry);
    groups.set(key, group);
  }
  const entries = [...groups.values()].map(group => {
    const { provider, model } = group[0] ?? {};
    return { ...(provider !== undefined && { provider }), ...(model !== undefined && { model }), ...add(group) };
  });
  return { entries, total: add(entries) };
}

const USAGE: EventFamily<RunUsage | undefined> = {
  name: 'usage',
  types: ['RUN_FINISHED', 'RUN_ERROR'],
  init: () => undefined,
  reduce(event, draft) {
    // An error after the end reports the same run again, so it replaces and never adds.
    if ((event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR') && event.usage?.length) draft.state = read(event.usage);
  },
  reset(draft) {
    draft.state = undefined;
  },
};

/** Token usage, as the end of a run reports it. */
export const usage = (): EventFamily => USAGE;

/**
 * What the last run used, or `undefined` when it reported nothing. It counts that run alone: for a whole thread, add up
 * its runs. In a response that replays earlier runs, the last one is the one that was asked for.
 */
export const selectUsage = (store: RunStore): RunUsage | undefined => store.state(USAGE);
