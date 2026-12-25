/** A panel for development that shows what an agent sent and what the page made of it. Never part of a production page: there this entry is `inspector-production.ts`. */
export { inspect, type InspectOptions } from './inspector/inspect.js';
export type { Drawn, Named } from './inspector/meter.js';
export { readRecording, type RecordedReport, type RecordedRun, type RecordedStep, type Recording } from './inspector/recording.js';
export { replay, type Replay, type ReplayOptions } from './inspector/replay.js';
export type { InspectedClient } from './inspector/watch.js';
