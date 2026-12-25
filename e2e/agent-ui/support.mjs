// What the tests of this lane share: the official schema, a recorded stream, and messages as both clients hold them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';

const schema = JSON.parse(readFileSync(new URL('../../spec/vendor/ag-ui/upstream/spec/1.0/schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true }).addSchema(schema);
const definition = name => ajv.compile({ $ref: `${schema.$id}#/$defs/${name}` });
export const isEvent = definition('Event');
export const isRequest = definition('RunAgentInput');
export function assertValid(isValid, value) {
  assert(isValid(value), `${JSON.stringify(value)}: ${ajv.errorsText(isValid.errors)}`);
}

/** Far more than any run of this lane takes. The official client waits for ever, so a silent server would hang the lane. */
export const LIMIT_MS = 10_000;

/** The events in a recorded stream, by the event-stream rules our producer keeps to: one `data` line, one blank line. */
export const eventsIn = chunks => Buffer.concat(chunks).toString('utf8').split('\n\n').filter(Boolean).flatMap(block => {
  if (block.startsWith(':')) return [];
  assert.match(block, /^data: [^\n]+$/);
  return [JSON.parse(block.slice('data: '.length))];
});

export const said = (id, content) => ({ id, role: 'assistant', content });
export const called = (id, name, args) => ({ id, role: 'assistant', toolCalls: [{ id, type: 'function', function: { name, arguments: args } }] });

/**
 * Cuts one response after some of its events. `lost`: the server did all of its work and the page heard a part.
 * `closed`: the connection closes there, so the server stops its run too.
 */
export function cutting(fetch, which, events, how) {
  let count = 0;
  return async (url, init) => {
    const isCut = count++ === which;
    if (!isCut) return fetch(url, init);
    const connection = new AbortController();
    const response = await fetch(url, { ...init, signal: connection.signal });
    if (!response.ok) { count--; return response; }
    const heard = [];
    if (how === 'lost') {
      const whole = await response.text();
      heard.push(...whole.split(/(?<=\n\n)/).slice(0, events));
    } else {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let sofar = '';
      while (sofar.split('\n\n').length <= events) {
        const { done, value } = await reader.read();
        if (done) break;
        sofar += value;
      }
      connection.abort();
      reader.cancel().catch(() => undefined);
      heard.push(...sofar.split(/(?<=\n\n)/).slice(0, events));
    }
    if (events === 0) throw new TypeError('the connection was lost');
    return new Response(new ReadableStream({
      start(out) { for (const block of heard) out.enqueue(new TextEncoder().encode(block)); },
      pull(out) { out.error(new TypeError('the connection was lost')); },
    }), { headers: response.headers });
  };
}
