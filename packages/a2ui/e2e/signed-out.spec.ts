// What a person reads when their sign-in has ended, whatever way the application signs people in: its route answers
// 401, with or without a page, or sends the request to the page of its sign-in. The page is one that an application
// builds, with the published files, and holds its conversation in one call. A server of the test answers it, because
// a browser follows a redirect by itself, to an address that no test can stand in for.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { assertBuilt, expect, test } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

interface App { told: { kind: string; code?: string; status?: number }[] }
declare const app: App;

const SCRIPT = `
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const app = globalThis.app = { told: [] };
  const say = tellPerson(main.querySelector('#notice'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: main.querySelector('[data-forma-place]'), tell(outcome) { app.told.push({ kind: outcome.kind, ...(outcome.code !== undefined && { code: outcome.code }), ...(outcome.status !== undefined && { status: outcome.status }) }); say(outcome); } });
  const form = main.querySelector('form');
  const field = form.querySelector('input');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const words = field.value;
    if ((await talk.say(words)).kind === 'done' && field.value === words) field.value = '';
  });`;

const DOCUMENT = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><main><div data-forma-place="list"><template data-forma-thread="list.1f"></template></div><p id="notice" role="status"></p><form><label>Say <input name="words"></label><button>Send</button></form></main><script type="module" src="/app/main.js"></script>';
const SIGN_IN = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Sign in</title><body><h1>Sign in</h1><form method="post"><label>Name <input name="name"></label></form>';
const SIGNED_OUT = 'You are signed out. Sign in to go on.';

type Answer = (request: IncomingMessage, response: ServerResponse) => void;
const answer = (status: number, headers: Record<string, string>, body = ''): Answer => (_request, response) => void response.writeHead(status, headers).end(body);

let files: Promise<Map<string, string>> | undefined;

test.describe('a person whose sign-in has ended', () => {
  test.beforeAll(assertBuilt);

  /** Opens the page, whose agent's route answers as `agent` says. The person types and sends, and this gives what the page was told. */
  async function send(page: Page, agent: Answer): Promise<App['told']> {
    files ??= build({
      stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
      conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
    const built = await files;
    const html = (response: ServerResponse, status: number, body: string): void => void response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }).end(body);
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://test');
      if (pathname === '/agent') return agent(request, response);
      if (pathname === '/sign-in') return html(response, 200, SIGN_IN);
      if (pathname === '/') return html(response, 200, DOCUMENT);
      const script = built.get(pathname.replace('/app/', ''));
      if (script === undefined) return void response.writeHead(404).end();
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
    });
    await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      // The other pages of these tests are answered by the tests. This one has a server.
      await page.route(`${origin}/**`, route => route.continue());
      await page.goto(`${origin}/`);
      await page.waitForFunction(() => 'app' in globalThis);
      await page.getByLabel('Say').fill('Two tickets for Friday');
      await page.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => page.evaluate(() => app.told.length)).toBe(2);
      await expect(page.getByLabel('Say')).toHaveValue('Two tickets for Friday');
      return await page.evaluate(() => app.told);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  for (const [name, agent, told] of [
    ['answers 401 without a body', answer(401, {}), { kind: 'failed', status: 401 }],
    ['answers 401 with its page', answer(401, { 'content-type': 'text/html; charset=utf-8' }, SIGN_IN), { kind: 'failed', status: 401 }],
    ['sends the request to its page on the same origin', answer(302, { location: '/sign-in' }), { kind: 'failed', status: 200, code: 'REDIRECTED' }],
  ] as const) {
    test(`reads that they are signed out, and what they typed is still there, when the sign-in ${name}`, async ({ page, problems }) => {
      expect(await send(page, agent)).toEqual([{ kind: 'sent' }, told]);
      await expect(page.locator('#notice')).toHaveText(SIGNED_OUT);
      // Nothing offers to load the page again, which would lose the words.
      await expect(page.locator('#notice button')).toHaveCount(0);
      // The browser says of a 401 what it says of every answer that is an error.
      expect(problems.splice(0).filter(problem => !/401|Failed to load resource/.test(problem))).toEqual([]);
    });
  }

  for (const status of [302, 307]) {
    test(`reads nothing of a sign-in when the route of the agent has moved and is not there: a ${status} to an address that answers 404`, async ({ page, problems }) => {
      // The server of the test has nothing at that address. The browser follows, and the answer is of another address.
      expect(await send(page, answer(status, { location: '/moved' }))).toEqual([{ kind: 'sent' }, { kind: 'failed', status: 404 }]);
      await expect(page.locator('#notice')).toHaveText('That cannot be done from this page right now.Load the page again');
      expect(problems.splice(0).filter(problem => !/404|Failed to load resource/.test(problem))).toEqual([]);
    });
  }

  test('reads what they read before when an answer is no run and was not redirected: that the assistant did not get it', async ({ page, problems }) => {
    expect(await send(page, answer(200, { 'content-type': 'text/html; charset=utf-8' }, SIGN_IN))).toEqual([{ kind: 'sent' }, { kind: 'failed', status: 200 }]);
    await expect(page.locator('#notice')).toHaveText('The assistant did not get that. Try again.Load the page again');
    expect(problems).toEqual([]);
  });
});
