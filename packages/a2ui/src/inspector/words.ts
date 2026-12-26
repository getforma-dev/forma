// The words that say how something is built and nothing about anybody: those of the two standards, and Forma's own. An
// export keeps them, with the names in the page's catalogs, and nothing else.
// Verified by: packages/a2ui/tests/inspector/scrub.test.ts > "every word that is kept is in a standard's schema or in a design document"

/** The types of the events. */
export const EVENT_TYPES: ReadonlySet<string> = new Set(('TEXT_MESSAGE_START TEXT_MESSAGE_CONTENT TEXT_MESSAGE_END TEXT_MESSAGE_CHUNK TOOL_CALL_START TOOL_CALL_ARGS TOOL_CALL_END TOOL_CALL_CHUNK '
  + 'TOOL_CALL_RESULT STATE_SNAPSHOT STATE_DELTA MESSAGES_SNAPSHOT ACTIVITY_SNAPSHOT ACTIVITY_DELTA RAW CUSTOM RUN_STARTED RUN_FINISHED RUN_ERROR STEP_STARTED STEP_FINISHED REASONING_START '
  + 'REASONING_MESSAGE_START REASONING_MESSAGE_CONTENT REASONING_MESSAGE_END REASONING_MESSAGE_CHUNK REASONING_END REASONING_ENCRYPTED_VALUE SUBAGENT_STARTED SUBAGENT_FINISHED SUBAGENT_ERROR').split(' '));

/** The names of members in an event and in a request. */
export const EVENT_KEYS: ReadonlySet<string> = new Set(('type messageId timestamp rawEvent metadata subagentRunId role name delta toolCallId toolCallName parentMessageId content snapshot state messages activityType '
  + 'replace patch op path from value event source threadId runId parentRunId input outcome result message code stepName id toolCalls function arguments error encryptedValue '
  + 'protocolVersion tools description parameters context forwardedProps resume interruptId status payload interrupts reason responseSchema expiresAt interruptIds pendingToolCallIds '
  + 'text mimeType subtype entityId parentSubagentRunId parentToolCallId provider model usage inputTokens outputTokens totalTokens reasoningTokens cachedInputTokens cacheWriteInputTokens').split(' '));

/** The names of members that BRIDGE.md and PROFILE.md give, and those of A2UI's messages from a page. What a page can draw is under the version, "1.0", and without it a server refuses the request. */
export const BRIDGE_KEYS: ReadonlySet<string> = new Set(('a2ui_operations forma.leftBehind a2uiAction userAction forma surface shows paint replay a2ui version leftOut a2uiRendererCapabilities a2uiRendererDataModel supportedCatalogIds '
  + 'inlineCatalogs surfaces surfaceId sourceComponentId action dev_getforma_key dev_getforma_placeholder lines 1.0').split(' '));

/** The values that say what kind of thing something is, for the members that hold one. */
export const KINDS: Readonly<Record<string, ReadonlySet<string>>> = {
  type: new Set([...EVENT_TYPES, 'success', 'interrupt', 'cancelled', 'function', 'text']),
  role: new Set(['developer', 'system', 'assistant', 'user', 'tool', 'activity', 'reasoning']),
  op: new Set(['add', 'remove', 'replace', 'move', 'copy', 'test']),
  status: new Set(['resolved', 'cancelled', 'building', 'retrying', 'failed']),
  activityType: new Set(['a2ui-surface']),
  version: new Set(['1.0']),
  protocolVersion: new Set(['1.0']),
};
