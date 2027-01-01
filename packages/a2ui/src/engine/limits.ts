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
/** Characters of text in everything one surface draws: ten of the largest event. An entry of a list, a failed check and each member of its result that the standard does not name count as one each. */
export const MAX_TEXT = 10_000_000;
/** Rows that the lists in the settings of one surface hold: the options of a choice, the rows of a table. As many as nodes, and counted apart from them. */
export const MAX_ROWS = 10_000;
/** Places in the data that one drawing of a surface listens to: ten for each node. One by a path of many parts, or a long one, counts as several. */
export const MAX_SUBSCRIPTIONS = 100_000;
/**
 * All surfaces of one `renderSurfaces` draw, listen and look at so many times what one may. One message may bring 32 of
 * them, and a conversation may honestly have several large ones.
 */
export const MAX_TOGETHER = 3;
/**
 * Characters in a data path that is read while a surface is drawn, in the place of a row of a list, in the id of a
 * component that is drawn, and in the start of a DOM id. A row repeats all of them. A character is one unit of a JavaScript string, so this is never
 * less than the 1,024 bytes that `forma-a2ui` lets through.
 */
export const MAX_PATH = 1_024;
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
/**
 * JSON values that one evaluation looks at: each one that is resolved, brought to a type or judged as a rule, ten for a
 * step of work on a pattern, and fifty for something that a function makes and keeps. Like the input, it is one for all that a drawing of a surface resolves in one turn.
 * A surface of 10,000 components with ten settings each takes a tenth of it.
 */
export const MAX_VALUES = 1_000_000;
/** Code points in the pattern and in the value that `regex` takes. */
export const MAX_REGEX_PATTERN = 256;
export const MAX_REGEX_VALUE = 4_096;
/** What the context and the sentence of one action may hold, as JSON: half of what a request to the server may. */
export const MAX_ACTION_VALUES = 50_000;
export const MAX_ACTION_BYTES = 1_048_576;
/** Warnings one processor gives. The same warning is given once. */
export const MAX_WARNINGS = 100;

/**
 * What the calls of one processor cost, counted where a small message can make the engine look at much that is there
 * already: components, references, rows, parts of paths, levels of templates and subscribers. What a message brings
 * itself is not counted.
 */
export interface Work { done: number }
/**
 * Work that one call of `processMessages` may take. It is looked at between two messages, so the last one is whole. 200
 * writes that each count the 10,000 nodes of a full surface again fit, by paths of up to five parts.
 */
export const MAX_WORK = 15_000_000;
/** What a component or a reference of the tree counts for that is looked through or measured, and half of what one counts for that is taken out or put in, without its levels of templates. It takes about as long as this many rows. */
export const TREE_WORK = 6;
