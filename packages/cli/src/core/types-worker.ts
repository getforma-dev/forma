// The types worker: the thread the app's TypeScript runs on (BB-153; the main
// thread's side and the reasons are in types-host.ts). One call of typesLayer
// for each request, in order, over the warm sessions this thread keeps.

import { parentPort } from 'node:worker_threads';
import { CliRefusal } from './codes.js';
import type { TypesReply, TypesRequest } from './types-host.js';
import { typesLayer } from './types.js';

function answer({ id, project }: TypesRequest): TypesReply {
  try {
    return { id, layer: typesLayer(project) };
  } catch (err) {
    // typesLayer throws nothing else; anything else ends the worker, and its call is told so.
    if (!(err instanceof CliRefusal)) throw err;
    return { id, refusal: { code: err.code, message: err.message, next: [...err.next], ...(err.detail ? { detail: err.detail } : {}) } };
  }
}

parentPort?.on('message', (request: TypesRequest) => parentPort?.postMessage(answer(request)));
