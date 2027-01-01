// The page of `rig.ts` with the inspector on it, for a surface that arrived drawn.
import { inspect } from '../../src/inspector.js';
import { rig } from './rig.js';

// `rig` by its name: the package says that its files do nothing by themselves, so a bare import would be dropped.
Object.assign(globalThis, { inspect, rig });
