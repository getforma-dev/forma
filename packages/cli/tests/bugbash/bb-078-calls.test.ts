// BB-078, D68(d): what serveStdio waits for when the client ends stdin.
// trackCalls follows the requests a transport delivers and the responses the
// server writes; idle() resolves when every accepted call has its reply.

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { describe, expect, it } from 'vitest';
import { trackCalls } from '../../src/mcp.js';

type Message = Parameters<Transport['send']>[0];

/** A transport whose writes finish when the test says so. */
function fakeTransport() {
  const delivered: unknown[] = [];
  const writes: Array<() => void> = [];
  const transport: Transport = {
    start: async () => {},
    close: async () => {},
    send: () => new Promise<void>((resolve) => writes.push(resolve)),
    onmessage: (message) => void delivered.push(message),
  };
  return { transport, delivered, writes };
}

const request = (id: number): Message => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'check', arguments: {} } });
const result = (id: number): Message => ({ jsonrpc: '2.0', id, result: {} });
const settled = async (p: Promise<void>) => {
  let done = false;
  void p.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  return done;
};

describe('trackCalls (BB-078)', () => {
  it('is idle with no call open, and a notification opens none', async () => {
    const { transport, delivered } = fakeTransport();
    const calls = trackCalls(transport);
    expect(await settled(calls.idle())).toBe(true);
    transport.onmessage?.({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(delivered).toHaveLength(1);
    expect(await settled(calls.idle())).toBe(true);
  });

  it('a delivered request is open until its response has been written, not only sent', async () => {
    const { transport, delivered, writes } = fakeTransport();
    const calls = trackCalls(transport);
    transport.onmessage?.(request(2));
    transport.onmessage?.(request(3));
    expect(delivered).toHaveLength(2);
    const idle = calls.idle();
    expect(await settled(idle)).toBe(false);
    const first = transport.send(result(2));
    expect(await settled(idle)).toBe(false);
    writes[0]();
    await first;
    expect(await settled(idle)).toBe(false);
    const second = transport.send({ jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'x' } });
    writes[1]();
    await second;
    expect(await settled(idle)).toBe(true);
    expect(await settled(calls.idle())).toBe(true);
  });

  it('a cancelled request is no longer waited for; a request the server sends is not a reply', async () => {
    const { transport, writes } = fakeTransport();
    const calls = trackCalls(transport);
    transport.onmessage?.(request(2));
    const idle = calls.idle();
    // A server-to-client request carries a method: it answers nothing.
    const ping = transport.send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    writes[0]();
    await ping;
    expect(await settled(idle)).toBe(false);
    transport.onmessage?.({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 2 } });
    expect(await settled(idle)).toBe(true);
  });

  it('a response whose write fails still closes its call', async () => {
    const { transport } = fakeTransport();
    transport.send = () => Promise.reject(new Error('EPIPE'));
    const calls = trackCalls(transport);
    transport.onmessage?.(request(2));
    await expect(transport.send(result(2))).rejects.toThrow('EPIPE');
    expect(await settled(calls.idle())).toBe(true);
  });
});
