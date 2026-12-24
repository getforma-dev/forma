// The caps of the engine, from docs/design/agent-ui/SECURITY.md section 6. They are constants, not options:
// no setting and no message moves them. Each is checked before anything is stored.
// Verified by: packages/a2ui/tests/engine/limits.test.ts > "every cap of the threat model is here with its number"

/** Levels of JSON in one message, levels of the data model, and levels of nested components. */
export const MAX_NESTING = 50;
/** The largest list index a data path may write. */
export const MAX_LIST_INDEX = 10_000;
/** Components one surface holds, drawn or not. */
export const MAX_COMPONENTS = 10_000;
/** Nodes one surface draws, with every row of every template counted. */
export const MAX_NODES = 10_000;
/** Characters of text in everything one surface draws: ten of the largest event. */
export const MAX_TEXT = 10_000_000;
/** Surfaces that are live at once. */
export const MAX_SURFACES = 32;
/** Levels of nested calls and arguments in an expression. */
export const MAX_EXPRESSION_NESTING = 100;
/** Characters in one `${...}` template. */
export const MAX_EXPRESSION_LENGTH = 10_000;
/** Parts in one `${...}` template, and calls inside one evaluation. */
export const MAX_EXPRESSION_PARTS = 1_000;
/** Characters that the templates of one evaluation may write. */
export const MAX_EXPRESSION_OUTPUT = 100_000;
/** Characters of the texts that the functions of one evaluation may be given, or make from an object: ten of the largest event. */
export const MAX_EXPRESSION_INPUT = 10_000_000;
/** Code points in the pattern and in the value that `regex` takes. */
export const MAX_REGEX_PATTERN = 256;
export const MAX_REGEX_VALUE = 4_096;
/** What the context and the sentence of one action may hold, as JSON: half of what a request to the server may. */
export const MAX_ACTION_VALUES = 50_000;
export const MAX_ACTION_BYTES = 1_048_576;
/** Warnings one processor gives. The same warning is given once. */
export const MAX_WARNINGS = 100;
