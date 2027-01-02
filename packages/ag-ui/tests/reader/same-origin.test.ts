import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED } from '../support.js';

async function runAt(url: string, page?: { href: string; base?: string }) {
  if (page) {
    vi.stubGlobal('location', new URL(page.href));
    if (page.base) vi.stubGlobal('document', { baseURI: page.base });
  }
  const calls: { url: unknown; mode: unknown }[] = [];
  const replay = scriptAgent([STARTED, FINISHED]);
  const client = createAgUiClient({ url, families: [], fetch: (input, init) => { calls.push({ url: input, mode: init?.mode }); return replay.fetch(input, init); } });
  return { result: await client.run(REQUEST), calls };
}

describe('the endpoint', () => {
  afterEach(() => vi.unstubAllGlobals());
  const PAGE = { href: 'https://app.example/deep/page?q=1' };

  it.each([
    'https://evil.example/run', 'http://app.example/run', 'https://app.example:8443/run', 'https://app.example.evil.example/run', 'https://app.example@evil.example/run',
    '//evil.example/run', '\\\\evil.example/run', '/\\evil.example/run', '/\t/evil.example/run', 'data:text/event-stream,data: 1', 'javascript:0', 'https://',
  ])('an endpoint on another origin is refused before any request: %s', async url => {
    const { result, calls } = await runAt(url, PAGE);
    expect(calls).toEqual([]);
    expect(result).toEqual({ status: 'rejected', failure: { kind: 'network', message: "the endpoint is not on the page's own origin" } });
  });

  it.each(['/run', 'run', '?agent=1', 'https://app.example/run', 'https://app.example:443/run'])('one on its own origin is called, and the browser is told to stay there: %s', async url => {
    const { result, calls } = await runAt(url, PAGE);
    expect(result.status).toBe('finished');
    // `same-origin` makes a redirect to another origin fail in the browser.
    expect(calls).toEqual([{ url, mode: 'same-origin' }]);
  });

  it('a relative address is judged as the browser resolves it, by the base address of the document', async () => {
    expect((await runAt('run', { ...PAGE, base: 'https://evil.example/' })).calls).toEqual([]);
    expect((await runAt('run', { ...PAGE, base: 'https://app.example/base/' })).calls).toHaveLength(1);
  });

  it('a page with an opaque origin has no origin to share', async () => {
    expect((await runAt('data:text/event-stream,data: 1', { href: 'data:text/html,x' })).calls).toEqual([]);
  });

  it('outside a page only a relative address is taken, and one of a host that cannot exist', async () => {
    for (const url of ['/run', 'http://page.invalid/run', '//page.invalid/run']) expect((await runAt(url)).calls).toHaveLength(1);
    for (const url of ['http://localhost/run', '//evil.example/run', 'https://page.invalid/run']) expect((await runAt(url)).calls).toEqual([]);
  });
});
