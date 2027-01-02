// What a person reads when their sign-in has ended, whatever way the application signs people in: its route answers
// 401, with or without a page, or sends the request to the page of its sign-in, there or on a host of its own. The page
// is one that an application builds, with the published files, and holds its conversation in one call. A server of the
// test answers it, because a browser follows a redirect by itself, to an address that no test can stand in for.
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
  import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const app = globalThis.app = { told: [] };
  const say = tellPerson(main.querySelector('#notice'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: main.querySelector('[data-forma-place]'), tell(outcome) { app.told.push({ kind: outcome.kind, ...(outcome.code !== undefined && { code: outcome.code }), ...(outcome.status !== undefined && { status: outcome.status }) }); say(outcome); } });
  const question = main.querySelector('#question');
  if (question) askPerson(talk, question);
  const form = main.querySelector('form');
  const field = form.querySelector('input');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const words = field.value;
    if ((await talk.say(words)).kind === 'done' && field.value === words) field.value = '';
  });`;

const DOCUMENT = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><main><div data-forma-place="list"><template data-forma-thread="list.1f"></template></div><p id="notice" role="status"></p><form><label>Say <input name="words"></label><button>Send</button></form></main><script type="module" src="/app/main.js"></script>';
/** The same of a thread that has a question for the person. */
const ASKED = DOCUMENT.replace('"list.1f"', '"list.1f" data-more').replace('<p id="notice"', '<div id="question"></div><p id="notice"');
const SIGN_IN = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Sign in</title><body><h1>Sign in</h1><form method="post"><label>Name <input name="name"></label></form>';
const SIGNED_OUT = 'You are signed out. Sign in to go on.';

const RUN = ['{"type":"RUN_STARTED","threadId":"list.1f","runId":"r"}', '{"type":"RUN_FINISHED","threadId":"list.1f","runId":"r"}'].map(event => `data: ${event}\n\n`).join('');

type Answer = (request: IncomingMessage, response: ServerResponse) => void;
/** Notes each request with its method and what the person typed, if it has that, and then answers it. */
const noting = (notes: string[], then: Answer): Answer => (request, response) => {
  let body = '';
  request.on('data', chunk => { body += String(chunk); }).on('end', () => { notes.push(`${request.method} ${body.includes('Two tickets for Friday') ? 'words' : body}`.trim()); then(request, response); });
};
/** An agent that waits for a yes or a no, and answers what the person says to that as `then` does. */
const asking = (then: Answer): Answer => (request, response) => {
  let body = '';
  request.on('data', chunk => { body += String(chunk); }).on('end', () => {
    const { threadId, runId, resume } = JSON.parse(body || '{"resume":[]}') as { threadId?: string; runId?: string; resume?: unknown };
    if (resume) return then(request, response);
    const outcome = { type: 'interrupt', interrupts: [{ id: 'q', reason: 'approval', message: 'Cancel Gym?' }] };
    response.writeHead(200, { 'content-type': 'text/event-stream' }).end([{ type: 'RUN_STARTED', threadId, runId }, { type: 'RUN_FINISHED', threadId, runId, outcome }].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
};
const answer = (status: number, headers: Record<string, string>, body = ''): Answer => (_request, response) => void response.writeHead(status, headers).end(body);

let files: Promise<Map<string, string>> | undefined;

test.describe('a person whose sign-in has ended', () => {
  test.beforeAll(assertBuilt);

  /** Another origin on this machine, as a sign-in has on a host of its own. It answers every request with its page, and lists them. */
  async function another(): Promise<{ origin: string; saw: string[]; close(): void }> {
    const saw: string[] = [];
    const server = createServer((request, response) => { saw.push(`${request.method} ${request.url}`); response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SIGN_IN); });
    await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
    return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, saw, close() { server.closeAllConnections(); server.close(); } };
  }

  interface Serves { moved?: Answer; policy?: string; document?: string }
  /** Serves the page, whose agent's route answers as `agent` says. */
  async function serve(page: Page, agent: Answer, { moved, policy = `${SERVER_POLICY}; connect-src 'self'`, document = DOCUMENT }: Serves): Promise<{ origin: string; close(): void }> {
    files ??= build({
      stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
      conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
    const built = await files;
    const html = (response: ServerResponse, status: number, body: string): void => void response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy }).end(body);
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://test');
      if (pathname === '/agent') return agent(request, response);
      if (pathname === '/moved' && moved) return moved(request, response);
      if (pathname === '/sign-in') return html(response, 200, SIGN_IN);
      if (pathname === '/') return html(response, 200, document);
      const script = built.get(pathname.replace('/app/', ''));
      if (script === undefined) return void response.writeHead(404).end();
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
    });
    await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // The other pages of these tests are answered by the tests. This one has a server.
    await page.route(`${origin}/**`, route => route.continue());
    return { origin, close() { server.closeAllConnections(); server.close(); } };
  }

  /** Opens the page. The person types and sends, and this gives what the page was told. `typed` is what the field holds then. */
  async function send(page: Page, agent: Answer, { typed = 'Two tickets for Friday', ...more }: Serves & { typed?: string } = {}): Promise<App['told']> {
    const { origin, close } = await serve(page, agent, more);
    try {
      await page.goto(`${origin}/`);
      await page.waitForFunction(() => 'app' in globalThis);
      await page.getByLabel('Say').fill('Two tickets for Friday');
      await page.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => page.evaluate(() => app.told.length)).toBe(2);
      await expect(page.getByLabel('Say')).toHaveValue(typed);
      return await page.evaluate(() => app.told);
    } finally {
      close();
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
    for (const [name, policy] of [['the policy of the server', undefined], ['a policy that lets a page connect anywhere', `${SERVER_POLICY}; connect-src *`]] as const) {
      test(`reads that they are signed out when the sign-in is on a host of its own: a ${status} to another origin, under ${name}`, async ({ page, problems }) => {
        const signIn = await another();
        const asked: string[] = [];
        try {
          await page.route(`${signIn.origin}/**`, route => route.continue());
          expect(await send(page, noting(asked, answer(status, { location: `${signIn.origin}/sign-in` })), { policy })).toEqual([{ kind: 'sent' }, { kind: 'failed', code: 'REDIRECTED' }]);
          await expect(page.locator('#notice')).toHaveText(SIGNED_OUT);
          await expect(page.locator('#notice button')).toHaveCount(0);
          // The second request only asks whether the address redirects. Nothing ever leaves for the other origin.
          expect([asked, signIn.saw]).toEqual([['POST words', 'POST'], []]);
        } finally {
          signIn.close();
        }
        // Each engine says in its own words that it refused.
        problems.splice(0);
      });
    }
  }

  for (const [name, answers] of [
    ['answers 401', () => answer(401, {})],
    ['sends the request to its page on the same origin', () => answer(302, { location: '/sign-in' })],
    ['sends the request to another origin', (origin: string) => answer(302, { location: `${origin}/sign-in` })],
  ] as const) {
    test(`reads beside the question that their answer was not taken, and that they are signed out, when the sign-in ${name}`, async ({ page, problems }) => {
      const signIn = await another();
      const { origin, close } = await serve(page, asking(answers(signIn.origin)), { document: ASKED });
      try {
        await page.goto(`${origin}/`);
        const question = page.locator('#question');
        const yes = question.getByRole('button', { name: 'Approve' });
        await expect(yes).toBeVisible();
        // No form takes a press for half a second after it came.
        await page.waitForTimeout(600);
        await yes.click();
        await expect(page.locator('#notice')).toHaveText(SIGNED_OUT);
        // The two sentences say one thing, and the question is there for when the person is back.
        await expect(question.locator('.a2ui-questions-text')).toHaveText('Your answer was not taken.');
        await expect(yes).toBeVisible();
        expect(signIn.saw).toEqual([]);
      } finally {
        close();
        signIn.close();
      }
      // Each engine says in its own words that it refused.
      problems.splice(0);
    });
  }

  for (const status of [307, 308]) {
    test(`reads nothing when the route of the agent has moved: a ${status} to an address on the same origin that answers, with one run`, async ({ page, problems }) => {
      const asked: string[] = [];
      const ran: string[] = [];
      const moved = noting(ran, answer(200, { 'content-type': 'text/event-stream' }, RUN));
      expect(await send(page, noting(asked, answer(status, { location: '/moved' })), { moved, typed: '' })).toEqual([{ kind: 'sent' }, { kind: 'done' }]);
      expect([asked, ran]).toEqual([['POST words'], ['POST words']]);
      await expect(page.locator('#notice')).toHaveText('');
      expect(problems).toEqual([]);
    });
  }

  for (const status of [302, 303]) {
    test(`has the agent do nothing twice when its route starts the run and then sends the page to its stream: a ${status}`, async ({ page, problems }) => {
      const asked: string[] = [];
      const streamed: string[] = [];
      const moved = noting(streamed, answer(200, { 'content-type': 'text/event-stream' }, RUN));
      expect(await send(page, noting(asked, answer(status, { location: '/moved' })), { moved, typed: '' })).toEqual([{ kind: 'sent' }, { kind: 'done' }]);
      expect([asked, streamed]).toEqual([['POST words'], ['GET']]);
      await expect(page.locator('#notice')).toHaveText('');
      expect(problems).toEqual([]);
    });
  }

  for (const [name, target] of [['the same origin', () => '/moved'], ['another origin', (origin: string) => `${origin}/sign-in`]] as const) {
    test(`reads that there is no network, and not that they are signed out, when it goes while a redirect to ${name} is on its way`, async ({ page, problems }) => {
      const signIn = await another();
      // Whatever comes after the redirect finds no network. An engine that lets a request to this machine through finds nobody.
      const lose: Answer = request => void page.context().setOffline(true).then(() => request.socket.destroy());
      let isGone = false;
      const agent: Answer = (request, response) => {
        if (isGone) return lose(request, response);
        isGone = true;
        response.writeHead(307, { location: target(signIn.origin) }).end();
      };
      try {
        expect(await send(page, agent, { moved: lose })).toEqual([{ kind: 'sent' }, { kind: 'failed' }]);
        await expect(page.locator('#notice')).toHaveText('There is no network connection. What you typed is still here.');
        expect(signIn.saw).toEqual([]);
      } finally {
        signIn.close();
      }
      // Each engine says in its own words that it has no network.
      problems.splice(0);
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
