// A stand-in for the Anthropic Messages API, for the tests of an application that can put a model in place of its
// rules. It answers `POST /v1/messages` as the documentation says a stream with a tool call does
// (https://platform.claude.com/docs/en/build-with-claude/streaming), and keeps what it was sent. No test calls the
// real API, and the key that these tests use opens nothing.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

/** The events of one answer, in the order of the documentation: a thinking block, words, and the call of the tool. */
function events({ model, tool, input, stopReason = 'tool_use', failWith }) {
  const all = [];
  const add = (type, data) => all.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const usage = { input_tokens: 1200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 };
  add('message_start', { message: { id: 'msg_01stand_in', type: 'message', role: 'assistant', content: [], model, stop_reason: null, stop_sequence: null, usage } });
  add('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  add('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: '' } });
  add('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'c3RhbmQtaW4=' } });
  add('content_block_stop', { index: 0 });
  add('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
  add('ping', {});
  add('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Here it is.' } });
  add('content_block_stop', { index: 1 });
  if (input !== undefined) {
    add('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'toolu_01stand_in', name: tool, input: {} } });
    add('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '' } });
    // The arguments in pieces that end anywhere: inside a name, a number, or an escape.
    for (let at = 0; at < input.length; at += 23) add('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: input.slice(at, at + 23) } });
    // In the middle of the message: an error, or nothing more.
    if (failWith === 'error') add('error', { error: { type: 'overloaded_error', message: 'Overloaded' } });
    if (failWith) return all;
    add('content_block_stop', { index: 2 });
  }
  // A kind of event that this version of the API does not have yet: a client passes over it.
  add('something_new', { index: 9 });
  // "One or more": the first may not know yet why the model stops.
  add('message_delta', { delta: { stop_reason: null, stop_sequence: null }, usage: { output_tokens: 300 } });
  add('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 310 } });
  add('message_stop', {});
  return all;
}

/**
 * What a model writes when the operator of the board asks where to take bicycles first: a screen of both catalogs. The
 * heading and the sentence are of the Basic Catalog, the figure and the table of Forma Data. It is bound to what the
 * application placed, and names no catalog, because the kit does that.
 */
export const BOARD_ANSWER = JSON.stringify({ components: [
  { id: 'root', component: 'Column', children: ['heading', 'sentence', 'bicycles', 'empty'] },
  { id: 'heading', component: 'Text', text: '## Where to take bicycles' },
  { id: 'sentence', component: 'Text', text: 'These stations have the fewest, so start at the top.' },
  { id: 'bicycles', component: 'Figure', label: 'Bicycles at all stations', figure: { '@path': '/app/bikes' } },
  { id: 'empty', component: 'Table', title: 'The emptiest stations', data: { '@path': '/app/empty' } },
] });

/**
 * Starts the stand-in. `answer(body, requests)` says what the model does with one request, at once or as a promise: `{ input }` is the JSON text
 * of the tool's arguments, `{ stopReason }` another end than `tool_use`, `{ crlf: true }` the other line end that a
 * stream may have, and `{ status, error, headers }` a refusal of the request. `{ failWith }` is what happens after the
 * arguments: an `error` event, `closed` for a stream that ends there, or `silence` for one that stays open and says
 * nothing more. `{ silent: true }` takes the request and never answers.
 * @returns {Promise<{ origin: string, requests: { headers: object, body: any }[], stop(): Promise<void> }>}
 */
export async function startModel({ key, answer, pause = 2 }) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const refuse = (status, type, message, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify({ type: 'error', error: { type, message } }));
    };
    if (request.method !== 'POST' || request.url !== '/v1/messages') return refuse(404, 'not_found_error', 'Not found');
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ headers: request.headers, body });
    if (request.headers['x-api-key'] !== key) return refuse(401, 'authentication_error', 'invalid x-api-key');
    const does = await answer(body, requests);
    if (does.status) return refuse(does.status, does.error, 'The request was refused.', does.headers);
    if (does.silent) return;
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    // The bytes of the stream in pieces that end anywhere, inside a character too.
    const text = events({ model: body.model, tool: body.tools[0].name, ...does }).join('');
    const bytes = Buffer.from(does.crlf ? text.replaceAll('\n', '\r\n') : text, 'utf8');
    for (let at = 0; at < bytes.length && !response.destroyed; at += 211) {
      response.write(bytes.subarray(at, at + 211));
      await sleep(pause);
    }
    if (does.failWith !== 'silence') response.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const stop = async () => {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  };
  return { origin: `http://127.0.0.1:${server.address().port}`, requests, stop };
}
