// The entry of a development build: the condition `development` resolves the package to it. What runs a call of a
// page's tool is here from the start, so `register` says at once what is wrong with `parameters`. A production
// build finds that with the first call of the tool.
import { open } from './tool-calls.js';
import { openRegistry, type ToolRegistry, type ToolRegistryOptions } from './tools.js';

export * from './index.js';
export const createToolRegistry = (options?: ToolRegistryOptions): ToolRegistry => openRegistry(options, { open });
