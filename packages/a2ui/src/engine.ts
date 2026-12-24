/** The engine without a DOM: messages in, surfaces out. */
export type * from './generated/types.js';
export { resolveAction } from './engine/action.js';
export { extendSchema, type Catalog, type ComponentEntry, type ComponentTable, type FunctionContext, type FunctionEntry, type FunctionTable } from './engine/catalog.js';
export { DataModel, type Subscription } from './engine/data-model.js';
export { newBudget, resolveDynamic, type Evaluation, type Read, type Scope } from './engine/dynamic.js';
export { A2uiError, reportOf, toWireError, type A2uiReport, type ReportCode } from './engine/errors.js';
export type { Json } from './engine/json.js';
export { formatPointer, parsePointer, resolvePath } from './engine/pointer.js';
export { MessageProcessor, type ProcessorOptions } from './engine/processor.js';
export type { ComponentModel, Environment, SurfaceModel } from './engine/surface.js';

/** The protocol version this package implements and declares. */
export const A2UI_PROTOCOL_VERSION = '1.0';
