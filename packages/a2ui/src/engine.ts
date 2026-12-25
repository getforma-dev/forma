/** The engine without a DOM: messages in, surfaces out. */
export type * from './generated/types.js';
export { resolveAction } from './engine/action.js';
export { extendSchema, type Catalog, type ComponentEntry, type ComponentTable, type FunctionContext, type FunctionEntry, type FunctionTable } from './engine/catalog.js';
export { coerce } from './engine/coerce.js';
export { DataModel, type Subscription } from './engine/data-model.js';
export { LATE, newBudget, resolveDynamic, type Budget, type Evaluation, type Read, type Scope } from './engine/dynamic.js';
export { A2uiError, reportOf, toWireError, type A2uiReport, type ReportCode } from './engine/errors.js';
export { callFunction, evaluateChecks, type CheckResults } from './engine/functions.js';
export type { Json } from './engine/json.js';
export { formatPointer, parsePointer, resolvePath } from './engine/pointer.js';
export { MessageProcessor, type ExecutionContext, type ProcessorOptions } from './engine/processor.js';
export type { ComponentModel, Environment, SurfaceModel } from './engine/surface.js';
export { FORMA_VALIDATION, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from './engine/validation.js';

/** The protocol version this package implements and declares. */
export const A2UI_PROTOCOL_VERSION = '1.0';
