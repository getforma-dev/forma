// A page whose first response already shows the agent's surface, in a real browser and under the policy that
// forma-server sends: the application in served-page/, built by its own build and served by its own server. The
// browser gets everything from that server. Where a test needs a document that a server would not write, it changes
// the response on its way.
//
// `FORMA_BROWSER` names the engine, as `engine.mjs` says. Every page of every test is heard for
// what the policy refuses and for the Trusted Types policies that are made on it, and the last test holds both lists.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OF_A_DEBUG_BUILD, startBrowser } from './engine.mjs';
import { SERVED, startServer } from './server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** What the policy of the server refused on any page of this file, and each Trusted Types policy that a page made. */
const heard = { refused: [], policies: [] };
let server;
let browser;
before(async () => {
  // The page is built by this tree's @getforma/build, which is built first, as the other lanes that build a page do.
  const run = (command, args) => execFileSync(command, args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  run('npm', ['run', 'build', '-w', 'packages/compiler', '-w', 'packages/build']);
  run(process.execPath, ['e2e/agent-ui/served-page/build.mjs']);
  [server, browser] = await Promise.all([startServer(SERVED), startBrowser()]);
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

let visitors = 0;
/** A person with a browser of their own. `scripts: false` is one who has them turned off. `at` is another server than the one of most tests. */
async function visitor({ scripts = true, name = `person-${++visitors}`, at: { origin } = server, hears = heard } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts });
  await context.addCookies([{ name: 'visitor', value: name, url: origin }]);
  // The collector, before any script of the page: the browser's own event for a refusal, also of a policy that only
  // reports, and the one function that makes a Trusted Types policy.
  await context.exposeBinding('formaHeard', (_source, list, what) => { hears[list].push(what); });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', ({ disposition, effectiveDirective, blockedURI }) => window.formaHeard('refused', `${disposition} ${effectiveDirective} ${blockedURI}`));
    const { trustedTypes } = window;
    const make = trustedTypes.createPolicy.bind(trustedTypes);
    trustedTypes.createPolicy = (name, rules) => { window.formaHeard('policies', name); return make(name, rules); };
  });
  // Before any script of the page: the nodes of the surface as the server wrote them.
  await context.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') window.servedNodes = [...document.querySelectorAll('[data-forma-place] *')];
    });
  });
  const problems = [];
  /**
   * A tab. `change` rewrites the document on its way, and `agent` answers in place of the agent. `isWhole: false` does
   * not wait until the page has said what became of the surface. `from` is a page that the person was on before.
   */
  async function open({ change, agent, isWhole = true, from } = {}) {
    const page = await context.newPage();
    page.on('pageerror', error => problems.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && !OF_A_DEBUG_BUILD.test(message.text())) problems.push(message.text()); });
    const responses = [];
    if (change) await page.route('**/list', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: change(await response.text()) });
    });
    if (agent) await page.route('**/agent', agent);
    page.on('response', response => { if (new URL(response.url()).pathname === '/list') responses.push(response); });
    const ready = () => (scripts ? page.waitForSelector('main[data-served]') : page.waitForSelector('main'));
    const runs = () => page.evaluate(() => Number(document.querySelector('main').dataset.runs ?? 0));
    /** Waits until the agent has answered what `act` asked. */
    const settled = async act => {
      const next = await runs() + 1;
      await act();
      await page.waitForFunction(count => Number(document.querySelector('main').dataset.runs) >= count, next);
    };
    /** Types the words and presses Enter, without a word of whether anything comes of it. */
    const enter = async words => { await page.fill('#words', words); await page.press('#words', 'Enter'); };
    if (from) await page.goto(`${origin}${from}`);
    await page.goto(`${origin}/list`, { waitUntil: 'commit' });
    await (isWhole ? ready() : page.waitForSelector('main'));
    return {
      page, responses, ready, settled,
      rows: () => page.locator('[data-a2ui-id="items"] [data-a2ui-id="item"]').allTextContents(),
      served: () => page.evaluate(() => JSON.parse(document.querySelector('main').dataset.served)),
      /** How many of the server's nodes are still the nodes of the page, and how many there were. */
      kept: () => page.evaluate(() => [window.servedNodes.filter(node => node.isConnected).length, window.servedNodes.length]),
      add: async function (words) {
        await page.locator('[data-a2ui-id="draft"] input').fill(words);
        await settled(() => page.locator('[data-a2ui-id="add"]').click());
      },
      enter,
      say: words => settled(async () => { await page.waitForSelector('form button:enabled'); await enter(words); }),
      field: () => page.inputValue('#words'),
      notice: () => page.locator('#notice').textContent(),
      /** Waits until the page says something like this to the person. */
      told: pattern => page.waitForFunction(source => new RegExp(source).test(document.querySelector('#notice').textContent), pattern),
      draft: () => page.inputValue('[data-a2ui-id="draft"] input'),
      /** Waits until the list has these rows. */
      shows: rows => page.waitForFunction(rows => JSON.stringify([...document.querySelectorAll('[data-a2ui-id="items"] [data-a2ui-id="item"]')].map(item => item.textContent)) === rows, JSON.stringify(rows)),
    };
  }
  return { context, open, problems, name };
}

const TAKEN_OVER = [{ surfaceId: 'shopping', refusal: null }];

test('with scripts off, the first response shows the list, and it is stored nowhere', async () => {
  const writer = await visitor({ name: 'reads-without-scripts' });
  const tab = await writer.open();
  await tab.add('Milk');
  await tab.say('Eggs');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);

  const reader = await visitor({ scripts: false, name: writer.name });
  const plain = await reader.open();
  assert.deepEqual(await plain.rows(), ['Milk', 'Eggs']);
  assert.equal(await plain.page.locator('[data-a2ui-id="draft"] input').count(), 1);
  assert.equal(await plain.page.getByRole('button', { name: 'Add', exact: true }).count(), 1);
  assert.equal(await plain.page.getAttribute('html', 'lang'), 'en');
  // The picture has a relative address, which the server wrote because it knows where the page is.
  assert.equal(await plain.page.locator('[data-a2ui-id="basket"]').evaluate(image => image.complete && image.naturalWidth > 0), true);

  const [response] = plain.responses;
  const headers = response.headers();
  assert.equal(headers['cache-control'], 'no-store');
  assert.match(headers['content-security-policy'], /require-trusted-types-for 'script'/);
  assert.match(headers['content-security-policy'], /script-src 'nonce-[^']+' 'strict-dynamic' 'self'/);
  // What a person wrote is in the document twice: as text, and in the block. Neither is a script that runs.
  const html = await response.text();
  assert.match(html, /<div data-forma-place="list"><section class="a2ui-surface" data-a2ui-surface="shopping"/);
  assert.equal(html.split('<script type="application/json">').length - 1, 1, 'one block, which is data');
  assert.deepEqual([...writer.problems, ...reader.problems], []);
  await Promise.all([writer.context.close(), reader.context.close()]);
});

test('the page has one script and no island, and the route stays within the sizes of every page', async () => {
  const read = file => JSON.parse(readFileSync(new URL(`served-page/out/dist/${file}`, import.meta.url), 'utf8'));
  const { js, ir } = read('manifest.json').routes['/list'];
  assert.match(js.join(' '), /^assistant\.\w+\.js$/);
  assert.match(ir, /^list\./);
  const [size] = read('size-report.json').routes;
  assert.equal(size.class, 'page-script');
  assert.deepEqual([size.exceeded, Object.values(size.budget.metrics).filter(({ configured }) => configured)], [[], []], 'and no limit of its own, which the report keeps under every policy');

  const html = await (await fetch(`${server.origin}/list`)).text();
  assert(!html.includes('data-forma-island'), html);
  assert.deepEqual([...html.matchAll(/<script type="module" nonce="[^"]+" src="\/_assets\/([^"]+)"/g)].map(([, file]) => file), js);
});

const readText = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const GUIDE = readText('packages/a2ui/README.md');
/** The page of the README of @getforma/a2ui: the conversation in one call. */
const ONE_CALL = GUIDE.split('\n## The smallest that works\n')[1].split('\n## ')[0].match(/^```ts\n(.*?)^```$/ms)[1];
/** The page for work by hand, and a script of it by the name in its first line. */
const BY_HAND = readText('docs/agent-ui/by-hand-page.md');
const byHand = name => BY_HAND.match(new RegExp(`^\`\`\`ts\\n// ${name.replace('.', '\\.')}\\n(.*?)^\`\`\`$`, 'ms'))[1];
const README = new URL('served-page/out/readme/', import.meta.url);

/** Builds a page with these options, under the limits of every page. A build over a limit throws, with what it said. Returns the route's row of the size report. */
function buildPage(name, page, options) {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { build } from '@getforma/build';
    await build({
      app: 'readme', outputDir: 'out/readme/${name}', ssr: true, ${options},
      entryPoints: [{ entry: '${page}', outfile: 'list.js' }, { entry: 'out/readme/assistant.ts', outfile: 'assistant.js', ssr: false }],
      cssEntries: [{ input: 'src/app.css', outfile: 'app.css' }],
      routes: { '/list': { js: ['list', 'assistant'], css: ['app'] } },
    });
  `], { cwd: new URL('served-page/', import.meta.url), stdio: ['ignore', 'ignore', 'pipe'] });
  return JSON.parse(readFileSync(new URL(`${name}/size-report.json`, README), 'utf8')).routes[0];
}

test('the page of the README of @getforma/a2ui and the drawn page for work by hand can grow, beside an island too, with the one line that both READMEs ask for', () => {
  const [line] = GUIDE.match(/codeSplitting: true/);
  // The server's side asks for the same line in the guide on a conversation, where the README of the crate did.
  assert.equal(readText('docs/agent-ui/conversation.md').match(/codeSplitting: true/)?.[0], line);
  mkdirSync(README, { recursive: true });
  writeFileSync(new URL('island.tsx', README), readText('e2e/agent-ui/served-page/src/list.tsx')
    .replace('import { h, mount }', 'import { activateIslands, createSignal, h, mount }')
    .replace('function ListPage', 'function More() {\n  const [count, setCount] = createSignal(0);\n  return <button onClick={() => setCount(count() + 1)}>{() => count()}</button>;\n}\nfunction ListPage')
    .replace('<h1>Shopping</h1>', '<h1>Shopping</h1><More />')
    .replace(/^mount\(/m, 'await activateIslands({ More });\nmount('));
  // What an application adds: a line of its own, and 6,000 characters of its own text.
  const words = GUIDE.replace(/\s+/g, ' ').slice(0, 6_000);
  // Every kind of question. The conversation in one call has the line for it, `askPerson`, which loads the forms with
  // the first question. The page with the parts in hand has them in its first load: the lines of `questions.ts`, which
  // take the client, the label and `run` from the page that they stand in, as the drawn page has them.
  assert.match(ONE_CALL, /^askPerson\(talk, /m);
  const drawn = byHand('drawn.ts');
  const own = "import { client, options, run } from './page.js';\n";
  assert(byHand('questions.ts').includes(own) && drawn.includes("{ label: 'Reports assistant' }"));
  const forms = byHand('questions.ts').replace(own, '').replace('label: options.label,', "label: 'Reports assistant',");
  assert.match(forms, /^renderInterrupts\(/m);
  /** What only the forms have: a class, and a rule of their subset. */
  const isOfForms = text => text.includes('a2ui-questions-text') && text.includes('uniqueItems');

  for (const [name, script, more] of [['one-call', ONE_CALL, ''], ['by-hand', drawn, forms]]) {
    writeFileSync(new URL('assistant.ts', README), `${script}\n${more}\nconsole.log('ready', ${JSON.stringify(words)});\n`);
    for (const [kind, page] of [['page-script', 'src/list.tsx'], ['islands', 'out/readme/island.tsx']]) {
      const size = buildPage(`${name}-${kind}`, page, line);
      assert.deepEqual([size.class, size.exceeded], [kind, []], `${name}: core ${size.forma.gzip}, agent UI ${size.agentUi.gzip}`);
      // The forms are in the build. In one call they are a file that the route does not load first, and with the parts in hand a part of what it does.
      const folder = new URL(`${name}-${kind}/`, README);
      const first = new Set(size.files.map(({ file }) => file));
      const withForms = readdirSync(folder).filter(file => file.endsWith('.js') && isOfForms(readFileSync(new URL(file, folder), 'utf8')));
      assert.deepEqual([withForms.length, withForms.filter(file => first.has(file)).length], [1, name === 'one-call' ? 0 : 1], `${name}-${kind}: ${withForms}`);
    }
    // Without the line the build stops, so the READMEs do not ask for what nobody needs.
    assert.throws(() => buildPage(`${name}-whole`, 'src/list.tsx', 'codeSplitting: false'), ({ stderr }) => /BUILD-819/.test(stderr) && /agent UI code/i.test(stderr));
  }
});

test('with scripts on, the page takes every served node over, and the first press keeps the rows it was served with', async () => {
  const person = await visitor();
  const first = await person.open();
  assert.deepEqual(await first.served(), TAKEN_OVER);
  let [kept, all] = await first.kept();
  assert.equal(kept, all);
  assert(all > 10, `${all} nodes`);
  await first.add('Milk');
  // The first run paints in full, and the nodes stay.
  assert.deepEqual(await first.rows(), ['Milk']);
  assert.deepEqual(await first.kept(), [all, all]);
  await first.add('Eggs');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs']);

  // Loaded again: the rows are in the first response, the page takes them over, and a press adds to them.
  await first.page.reload();
  await first.ready();
  assert.deepEqual(await first.served(), TAKEN_OVER);
  [kept, all] = await first.kept();
  assert.equal(kept, all);
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs']);
  await first.add('Bread');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs', 'Bread']);
  assert.deepEqual(await first.kept(), [all, all]);
  await first.say('Tea');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs', 'Bread', 'Tea']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('a request that started no run leaves the served state to the next one', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  await tab.page.reload();
  await tab.ready();
  // The connection is down for the first press on the served page, and back for the second.
  let isDown = true;
  await tab.page.route('**/agent', route => (isDown ? route.abort('connectionfailed') : route.continue()));
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk'], 'nothing came back');
  isDown = false;
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk', 'Bread']);
  await person.context.close();
});

test('Back and Forward bring the list as it is now, and it can be used', async () => {
  const person = await visitor();
  // From another page, so that Back has somewhere to go: a browser may keep nothing of the empty page that a new tab starts with.
  const tab = await person.open({ from: '/basket.svg' });
  await tab.add('Milk');
  await tab.page.goto(`${server.origin}/basket.svg`);
  await tab.page.goBack();
  await tab.ready();
  assert.deepEqual(await tab.rows(), ['Milk']);
  await tab.add('Eggs');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);
  await tab.page.goBack();
  await tab.page.goForward();
  await tab.ready();
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs', 'Bread']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('a second tab is served what the first one did, and a press in the older tab acts on the list as the server has it', async () => {
  const person = await visitor();
  const first = await person.open();
  await first.add('Milk');
  const second = await person.open();
  assert.deepEqual(await second.served(), TAKEN_OVER);
  assert.deepEqual(await second.rows(), ['Milk']);
  await second.add('Eggs');
  assert.deepEqual(await second.rows(), ['Milk', 'Eggs']);
  // The list is the server's, and no page sends it. The first tab still shows one row. Its press adds to the list of
  // the thread, and does not save what the tab shows over what the second tab did.
  assert.deepEqual(await first.rows(), ['Milk']);
  await first.add('Bread');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs', 'Bread']);
  const third = await person.open();
  assert.deepEqual(await third.served(), TAKEN_OVER);
  assert.deepEqual(await third.rows(), ['Milk', 'Eggs', 'Bread']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('with two surfaces a press on one sends the other what changed of it or nothing, and a second tab, a page that is loaded again and a run that was cut between the two get both', async () => {
  const two = await startServer(SERVED, { beside: true });
  try {
    const person = await visitor({ at: two });
    /** A tab, with what the last run brought of each surface, and what a person sees of both. */
    const openTwo = async () => {
      const tab = await person.open();
      const runs = [];
      // On its way, and not from the page: a browser forgets the body of a response when the page is loaded again.
      await tab.page.route('**/agent', async route => {
        const response = await route.fetch();
        runs.push(await response.text());
        await route.fulfill({ response, body: runs.at(-1) });
      });
      const remark = tab.page.locator('[data-a2ui-id="remark"] input');
      return {
        ...tab, remark,
        brought: () => runs.at(-1).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
          .filter(({ type }) => type.startsWith('ACTIVITY')).map(({ type, messageId }) => `${type === 'ACTIVITY_DELTA' ? 'change' : 'paint'} of ${messageId.replace('a2ui-surface-', '')}`),
        keep: () => tab.settled(() => tab.page.locator('[data-a2ui-id="keep"]').click()),
        sees: async () => [await tab.rows(), await tab.page.locator('[data-a2ui-id="count"]').textContent()],
        /** Remembers the elements of both surfaces, and says how many of them have gone since. */
        mark: () => tab.page.evaluate(() => { window.before = [...document.querySelectorAll('[data-a2ui-surface] *')]; return window.before.length; }),
        gone: () => tab.page.evaluate(() => window.before.filter(element => !element.isConnected).length),
      };
    };
    const both = kind => [`${kind} of shopping`, `${kind} of beside`];
    const first = await openTwo();
    assert.deepEqual(await first.served(), ['shopping', 'beside'].map(surfaceId => ({ surfaceId, refusal: null })));
    await first.add('Milk');
    assert.deepEqual([first.brought(), await first.sees()], [both('paint'), [['Milk'], '1 to buy']]);

    // A press on the list changes one text of the other surface, and a press on that one nothing of the list. What was
    // typed beside the press goes to the thread once.
    await first.remark.fill('half a remark');
    assert((await first.mark()) > 10);
    await first.add('Tea');
    assert.deepEqual([first.brought(), await first.sees()], [both('change'), [['Milk', 'Tea'], '2 to buy']]);
    await first.page.locator('[data-a2ui-id="draft"] input').fill('half a wo');
    await first.keep();
    assert.deepEqual([first.brought(), await first.sees()], [['change of shopping'], [['Milk', 'Tea'], '2 to buy']]);
    await first.keep();
    assert.deepEqual(first.brought(), []);
    assert.deepEqual([await first.remark.inputValue(), await first.draft(), await first.gone()], ['half a remark', 'half a wo', 0]);

    // A second tab. The first one has missed its run then, so it gets both, and after that changes again.
    const second = await openTwo();
    await second.add('Eggs');
    await first.add('Jam');
    assert.deepEqual([first.brought(), await first.sees()], [both('paint'), [['Milk', 'Tea', 'Eggs', 'Jam'], '4 to buy']]);
    assert.equal(await first.remark.inputValue(), 'half a remark');
    await first.add('Salt');
    assert.deepEqual([first.brought(), await first.sees()], [both('change'), [['Milk', 'Tea', 'Eggs', 'Jam', 'Salt'], '5 to buy']]);

    // The same for a page that is loaded again, where nothing stands in a field: its document has all of it.
    await first.remark.fill('');
    await first.keep();
    await first.page.reload();
    await first.ready();
    const all = ['Milk', 'Tea', 'Eggs', 'Jam', 'Salt', 'Rice'];
    await first.add('Rice');
    assert.deepEqual([first.brought(), await first.sees()], [both('paint'), [all, '6 to buy']]);
    await first.keep();
    assert.deepEqual(first.brought(), []);

    // What was typed last into the surface that was used is there when the page is loaded again (FORMA-689). First it is
    // beside the press, and goes to the thread as above. Then it is changed and pressed on its own surface, whose screen
    // leaves it as it is: the page is sent nothing, and the thread has it. Nobody has said a word on this thread, and the
    // document has an empty field: it says that there is more, and the page asks.
    await first.remark.fill('Ada');
    await first.page.locator('[data-a2ui-id="draft"] input').fill('half a wo');
    await first.keep();
    await first.add('Yeast');
    await first.remark.fill('Bob');
    await first.keep();
    assert.deepEqual([first.brought(), await first.remark.inputValue()], [[], 'Bob']);
    await first.page.reload();
    await first.ready();
    await first.page.waitForFunction(() => document.querySelector('[data-a2ui-id="remark"] input').value !== '');
    assert.deepEqual([await first.remark.inputValue(), await first.draft()], ['Bob', '']);
    all.push('Yeast');
    // The thread does not come, so the field is empty. The person presses all the same, and that takes nothing from them:
    // the document had it empty, and nobody emptied it. What they type there is theirs as always.
    const noThread = route => (route.request().postDataJSON().forwardedProps.forma.replay ? route.fulfill({ status: 502, body: 'Bad Gateway' }) : route.fallback());
    for (const [typed, stands] of [[undefined, 'Bob'], ['Cleo', 'Cleo'], [undefined, 'Cleo']]) {
      await first.page.route('**/agent', noThread);
      await first.page.reload();
      await first.ready();
      await first.told('^This may not be everything');
      assert.equal(await first.remark.inputValue(), '');
      if (typed) await first.remark.fill(typed);
      await first.keep();
      assert.equal(await first.remark.inputValue(), stands);
      await first.page.unroute('**/agent', noThread);
    }
    // And when its first run is cut after the list has come: the other surface is still the document's.
    await first.page.route('**/agent', noThread);
    await first.page.reload();
    await first.ready();
    await first.told('^This may not be everything');
    const cutAfterPaint = async route => {
      const response = await route.fetch();
      const [start, list] = (await response.text()).split(/(?<=\n\n)(?=data: \{"type":"ACTIVITY_SNAPSHOT")/);
      await route.fulfill({ response, body: start + list });
    };
    await first.page.route('**/agent', cutAfterPaint);
    await first.add('Flour');
    all.push('Flour');
    await first.told('^The connection was lost');
    assert.deepEqual([(await first.sees())[0], await first.remark.inputValue()], [all, '']);
    await first.page.unroute('**/agent', cutAfterPaint);
    await first.keep();
    assert.equal(await first.remark.inputValue(), 'Cleo');
    await first.page.unroute('**/agent', noThread);
    person.problems.splice(0, person.problems.length, ...person.problems.filter(problem => !/502/.test(problem)));
    // Once it is sent, an empty field is what the person left there.
    await first.remark.fill('');
    await first.keep();
    await first.page.reload();
    await first.ready();
    assert.equal(await first.page.getAttribute('[data-forma-thread]', 'data-more'), null);
    assert.equal(await first.remark.inputValue(), '');
    await first.remark.fill('Bob');
    await first.keep();

    // The connection is lost when the list has come and the other surface has not.
    const cut = async route => {
      const response = await route.fetch();
      const [start, list] = (await response.text()).split(/(?<=\n\n)(?=data: \{"type":"ACTIVITY_DELTA")/);
      await route.fulfill({ response, body: start + list });
    };
    await first.page.route('**/agent', cut);
    await first.add('Oil');
    await first.told('^The connection was lost');
    assert.deepEqual(await first.sees(), [[...all, 'Oil'], '8 to buy']);
    await first.page.unroute('**/agent', cut);
    await first.keep();
    assert.deepEqual([first.brought(), await first.sees()], [both('paint'), [[...all, 'Oil'], '9 to buy']]);
    // And so does a new page, which has the thread.
    assert.deepEqual(await (await openTwo()).sees(), await first.sees());
    assert.deepEqual(person.problems, []);
    await person.context.close();
  } finally {
    await two.stop();
  }
});

/** Documents that a page does not take over, each made of what the server wrote. */
const REFUSED = {
  // Another version of the block than the page's script knows.
  version: html => html.replace('"v":1}</script></section>', '"v":2}</script></section>'),
  // A paint that the engine refuses: a component of no catalog.
  messages: html => html.replace('"component":"Column"', '"component":"Nowhere"'),
  // What a server writes that does not know where the page is: the relative address of the picture is left out.
  html: html => html.replace(' src="/basket.svg"', ''),
};

test('a served surface that the page refused is drawn again, with the rows it was served with', async t => {
  for (const [refusal, change] of Object.entries(REFUSED)) await t.test(refusal, async () => {
    const person = await visitor();
    const tab = await person.open();
    await tab.add('Milk');
    await tab.add('Eggs');

    const again = await person.open({ change: html => { const changed = change(html); assert.notEqual(changed, html); return changed; } });
    assert.deepEqual(await again.served(), [{ surfaceId: 'shopping', refusal }]);
    // By the time the page says what became of the surface, it is live: mounted at once, or painted by a request.
    assert.deepEqual(await again.rows(), ['Milk', 'Eggs']);
    assert.equal(await again.page.locator('[data-a2ui-surface]').count(), 1);
    assert.equal(await again.page.locator('[data-a2ui-surface][inert]').count(), 0);
    assert.equal(await again.page.locator('[data-a2ui-id="basket"]').getAttribute('src'), '/basket.svg');
    await again.add('Bread');
    assert.deepEqual(await again.rows(), ['Milk', 'Eggs', 'Bread']);
    assert.equal(await again.page.locator('#notice').textContent(), '');
    await person.context.close();
  });
});

test('where no agent answers, a refused surface stays to be read, and the person is offered to load the page again', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  const stuck = await person.open({ change: REFUSED.version, agent: route => route.abort('connectionfailed') });
  assert.deepEqual(await stuck.served(), [{ surfaceId: 'shopping', refusal: 'version' }]);
  assert.deepEqual(await stuck.rows(), ['Milk'], 'it can be read');
  assert.equal(await stuck.page.locator('[data-a2ui-surface][inert]').count(), 1, 'and not used');
  assert.match(await stuck.page.locator('#notice').textContent(), /^The list cannot be used right now\./);
  // The page did not load itself again. The person does, and the next document is one that the page takes over.
  await stuck.page.unroute('**/list');
  await stuck.page.unroute('**/agent');
  await stuck.page.getByRole('button', { name: 'Load the page again' }).click();
  await stuck.page.waitForFunction(() => document.querySelector('main')?.dataset.served?.includes('null'));
  assert.deepEqual(await stuck.served(), TAKEN_OVER);
  await stuck.add('Eggs');
  assert.deepEqual(await stuck.rows(), ['Milk', 'Eggs']);
  await person.context.close();
});

test('what a person types never goes into the address, and the form works while the agent does not answer', async () => {
  const person = await visitor();
  // The script is late.
  let letScriptIn;
  const isLetIn = new Promise(done => { letScriptIn = done; });
  await person.context.route('**/_assets/*.js', async route => { await isLetIn; await route.continue(); });
  const slow = await person.open({ isWhole: false });
  const send = slow.page.getByRole('button', { name: 'Send' });
  assert.equal(await send.isDisabled(), true);
  await slow.enter('private words');
  assert.equal(slow.page.url(), `${server.origin}/list`);
  assert.equal(await slow.field(), 'private words');
  letScriptIn();
  // Enter sends them once the script listens.
  await slow.page.waitForSelector('form button:enabled');
  await slow.settled(() => slow.page.press('#words', 'Enter'));
  assert.deepEqual(await slow.rows(), ['private words']);

  // The surface has to be asked for, and the agent never answers.
  const stuck = await person.open({ change: REFUSED.version, agent: () => {}, isWhole: false });
  await stuck.page.waitForSelector('form button:enabled');
  await stuck.enter('more words');
  await stuck.page.waitForFunction(() => document.querySelector('#notice').textContent !== '');
  assert.match(await stuck.notice(), /^One moment\. The list is not ready yet\./);
  assert.equal(await stuck.field(), 'more words');
  assert.deepEqual([slow, stuck].map(({ page }) => page.url()), Array(2).fill(`${server.origin}/list`));
  assert.deepEqual([slow, stuck].map(({ responses }) => responses.length), [1, 1], 'the form loaded no page');
  await person.context.close();
});

test('words that the agent did not get stay in the field, and the page says so', async () => {
  const person = await visitor();
  const tab = await person.open();
  let answer = 'late';
  let letAnswer;
  await tab.page.route('**/agent', async route => {
    if (answer === 'none') return route.abort('connectionfailed');
    if (answer === 'error') return route.fulfill({ status: 500, body: 'Internal Server Error' });
    if (answer === 'late') await new Promise(done => { letAnswer = done; });
    return route.continue();
  });
  const said = pattern => tab.page.waitForFunction(source => new RegExp(source).test(document.querySelector('#notice').textContent), pattern);

  // A second sentence while the first one is under way. It is not sent, and the end of the first does not take it.
  await tab.settled(async () => {
    await tab.page.waitForSelector('form button:enabled');
    await tab.enter('one');
    await tab.enter('two');
    await said('^The assistant is still answering\\.');
    assert.equal(await tab.field(), 'two');
    letAnswer();
  });
  await said('^$');
  assert.deepEqual(await tab.rows(), ['one']);
  assert.equal(await tab.field(), 'two');

  for (answer of ['none', 'error']) {
    await tab.say('two');
    await said('^The assistant did not get that\\.');
    assert.equal(await tab.field(), 'two');
    assert.deepEqual(await tab.rows(), ['one']);
    // The same for a press on the surface, whose field keeps its words as well.
    await tab.page.evaluate(() => document.querySelector('#notice').replaceChildren());
    await tab.add('three');
    await said('^The assistant did not get that\\.');
    assert.equal(await tab.page.inputValue('[data-a2ui-id="draft"] input'), 'three');
  }
  answer = 'all';
  await tab.say('two');
  await tab.page.waitForFunction(() => document.querySelector('#words').value === '');
  await said('^$');
  assert.deepEqual(await tab.rows(), ['one', 'two']);
  await person.context.close();
});

test('an answer that broke off after it was drawn is not called lost, so nobody asks for the same thing twice', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.page.route('**/agent', async route => {
    const response = await route.fetch();
    const [drawn] = (await response.text()).split('data: {"type":"RUN_FINISHED"');
    await route.fulfill({ response, body: drawn });
  });
  await tab.say('Eggs');
  assert.deepEqual(await tab.rows(), ['Eggs']);
  await tab.told('^The connection was lost\\. Look at the list before you try again\\.');
  assert.equal(await tab.field(), 'Eggs');
  await tab.page.unroute('**/agent');
  await tab.say('Tea');
  await tab.told('^$');
  assert.deepEqual(await tab.rows(), ['Eggs', 'Tea']);
  // A server that has no room for more says so.
  await tab.page.route('**/agent', route => route.fulfill({ status: 422, json: { code: 'LIST_FULL', error: 'The list is full.' } }));
  await tab.say('Jam');
  await tab.told('^The list is full\\.$');
  assert.equal(await tab.field(), 'Jam');
  await person.context.close();
});

test('what a person types while the agent answers is theirs, and the next press sends it', async () => {
  const person = await visitor();
  const tab = await person.open();
  let letAnswer;
  // The agent has answered, and its answer is still on its way. It empties the field.
  await tab.page.route('**/agent', async route => {
    const response = await route.fetch();
    await new Promise(done => { letAnswer = done; });
    await route.fulfill({ response });
  });
  const draft = tab.page.locator('[data-a2ui-id="draft"] input');
  const add = tab.page.locator('[data-a2ui-id="add"]');
  const answered = async () => {
    while (letAnswer === undefined) await new Promise(done => setTimeout(done, 5));
    await tab.settled(() => { letAnswer(); letAnswer = undefined; });
  };
  await draft.fill('Milk');
  await add.click();
  await draft.fill('Eggs and bread');
  await answered();
  assert.deepEqual(await tab.rows(), ['Milk']);
  assert.equal(await draft.inputValue(), 'Eggs and bread');
  // The press takes the focus out of the field, and the words go with it all the same.
  await add.click();
  // This time the person has left the field before the answer is there.
  await draft.fill('Tea');
  await tab.page.focus('#words');
  await answered();
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs and bread']);
  assert.equal(await draft.inputValue(), 'Tea');
  await add.click();
  await answered();
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs and bread', 'Tea']);
  // Nothing was typed meanwhile, so the field is as the agent left it.
  assert.equal(await draft.inputValue(), '');
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

const question = ({ page }) => page.getByRole('group', { name: 'The assistant asks' });
/** As a person who has read the question: a press in the first half second after it came is taken for a double click. */
const decide = async (tab, name) => {
  await tab.page.waitForTimeout(600);
  await tab.settled(() => question(tab).getByRole('button', { name }).click());
};

test('a question that waits for an answer is there after a reload and in a second tab, and nothing a person says is lost to it', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  await tab.say('clear the list');
  assert.match(await question(tab).textContent(), /^Clear the list\?/);
  assert.deepEqual(await tab.rows(), ['Milk']);

  await tab.page.reload();
  await tab.ready();
  const second = await person.open();
  for (const each of [tab, second]) {
    assert.deepEqual(await each.served(), TAKEN_OVER);
    const [kept, all] = await each.kept();
    assert.equal(kept, all, 'the nodes of the server stay');
    assert.match(await question(each).textContent(), /^Clear the list\?/);
  }
  // Words and a press before the answer: neither is sent, and the page says why.
  await tab.enter('Eggs');
  await tab.told('^The assistant has a question\\. Answer it first\\.$');
  assert.equal(await tab.field(), 'Eggs');
  await tab.page.locator('[data-a2ui-id="draft"] input').fill('Tea');
  await tab.page.locator('[data-a2ui-id="add"]').click();
  assert.equal(await tab.draft(), 'Tea');
  assert.deepEqual(await tab.rows(), ['Milk']);

  await decide(tab, 'Approve');
  assert.deepEqual(await tab.rows(), []);
  assert.equal(await question(tab).textContent(), '');
  assert.equal(await tab.notice(), '');
  await tab.settled(() => tab.page.press('#words', 'Enter'));
  assert.deepEqual(await tab.rows(), ['Eggs']);
  await tab.settled(() => tab.page.locator('[data-a2ui-id="add"]').click());
  assert.deepEqual(await tab.rows(), ['Eggs', 'Tea']);

  // A no leaves the list as it is.
  await tab.say('clear the list');
  // By the keyboard. The person is back in the field from which they asked, and not at the top of the page.
  await tab.page.waitForTimeout(600);
  await question(tab).getByRole('button', { name: 'Decline' }).focus();
  await tab.settled(() => tab.page.keyboard.press('Enter'));
  await tab.page.waitForFunction(() => document.querySelector('#question').textContent === '' && document.activeElement !== document.body);
  assert.equal(await tab.page.evaluate(() => document.activeElement.id), 'words');
  assert.equal(await question(tab).textContent(), '');
  assert.deepEqual(await tab.rows(), ['Eggs', 'Tea']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('an approval that comes a second time, from a tab that still shows the question, takes nothing of what was added since', async () => {
  const person = await visitor();
  const first = await person.open();
  await first.add('Milk');
  await first.say('clear the list');
  const approve = tab => decide(tab, 'Approve');
  const second = await person.open();
  await approve(second);
  assert.deepEqual(await second.rows(), []);
  await second.add('Jam');
  assert.deepEqual(await second.rows(), ['Jam']);
  // The first tab has heard of none of it. The list is the server's, so its yes has been acted on already.
  assert.match(await question(first).textContent(), /^Clear the list\?/);
  await approve(first);
  assert.deepEqual(await first.rows(), ['Jam']);
  assert.equal(await question(first).textContent(), '', 'and it is not asked again');
  await second.page.reload();
  await second.ready();
  assert.deepEqual(await second.rows(), ['Jam']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('a page that is loaded in the middle of a run waits for it, and nothing that the run did is lost', async () => {
  // Its agent waits for a step before it draws, and for another one before its run ends.
  const stepped = await startServer(SERVED, { stepped: true });
  try {
    const person = await visitor({ at: stepped });
    const first = await person.open();
    const add = (tab, words) => { stepped.step(); stepped.step(); return tab.add(words); };
    /** Presses Add, and stops when the page shows the new row and the run is still open. */
    const begin = async (tab, words, rows) => {
      await tab.page.locator('[data-a2ui-id="draft"] input').fill(words);
      await tab.page.locator('[data-a2ui-id="add"]').click();
      stepped.step();
      await tab.shows(rows);
    };
    await add(first, 'Milk');
    await add(first, 'Eggs');

    // A second tab, while the first one's run is open.
    await begin(first, 'Bread', ['Milk', 'Eggs', 'Bread']);
    const second = await person.open({ isWhole: false });
    await second.told('^One moment\\. The list is not ready yet\\.');
    assert.deepEqual(await second.rows(), ['Milk', 'Eggs', 'Bread'], 'what the first tab shows was saved before it was sent');
    // It still waits for its thread, so a press is not sent.
    const asked = [];
    second.page.on('request', request => { if (request.url().endsWith('/agent')) asked.push(request.postDataJSON().forwardedProps); });
    await second.page.locator('[data-a2ui-id="draft"] input').fill('Tea');
    await second.page.locator('[data-a2ui-id="add"]').click();
    stepped.step();
    await second.ready();
    assert.deepEqual(await second.rows(), ['Milk', 'Eggs', 'Bread']);
    // No press went out: the page asked for its thread, and then for the list as it is now.
    assert(asked.length > 0 && asked.every(({ a2uiAction, forma }) => a2uiAction === undefined && (forma.replay || forma.paint)), JSON.stringify(asked));
    assert(asked.some(({ forma }) => forma.replay), JSON.stringify(asked));
    const [kept, all] = await second.kept();
    assert.equal(kept, all, 'the nodes of the server stay');
    assert.equal(await second.notice(), '');
    assert.equal(await second.draft(), 'Tea');
    // The run came to its end, and the page that had it knows.
    await first.page.waitForFunction(() => document.querySelector('main').dataset.runs === '3');
    assert.equal(await first.notice(), '');
    await add(second, 'Tea');
    assert.deepEqual(await second.rows(), ['Milk', 'Eggs', 'Bread', 'Tea']);

    // The page itself is loaded again. The server ends its run when it sees that the page has gone.
    await begin(second, 'Jam', ['Milk', 'Eggs', 'Bread', 'Tea', 'Jam']);
    await second.page.reload();
    stepped.step();
    stepped.step();
    await second.ready();
    assert.deepEqual(await second.rows(), ['Milk', 'Eggs', 'Bread', 'Tea', 'Jam']);
    await add(second, 'Salt');
    const all6 = ['Milk', 'Eggs', 'Bread', 'Tea', 'Jam', 'Salt'];
    assert.deepEqual(await second.rows(), all6);
    const third = await person.open();
    assert.deepEqual(await third.rows(), all6);
    assert.equal(await third.page.locator('[data-forma-thread]').count(), 1);
    assert.equal(await third.page.getAttribute('[data-forma-thread]', 'data-more'), null);
    assert.equal(await third.page.getAttribute('main', 'data-runs'), null, 'a page whose document has all of it asks for nothing');
    await person.context.close();
  } finally {
    await stepped.stop();
  }
});

test('whoever loads the page again in the middle of an answer in words reads once that the rest is missing, and nothing after an answer that was whole', async () => {
  // Its agent says the second half of its sentence with the next step.
  const stepped = await startServer(SERVED, { stepped: true });
  const NOT_DONE = 'An earlier answer was not finished. Ask again if you still need it.';
  try {
    const person = await visitor({ at: stepped });
    const tab = await person.open();
    const words = () => tab.page.waitForResponse(response => new URL(response.url()).pathname === '/agent');
    const again = async () => { await tab.page.reload(); await tab.page.waitForSelector('main[data-served]'); };
    // Whole: the page is loaded again, and nobody says anything.
    await tab.settled(async () => { await tab.enter('how many'); stepped.step(); });
    await again();
    assert.equal(await tab.notice(), '');

    const begun = words();
    await tab.enter('how many');
    await begun;
    await again();
    await tab.told('^An earlier answer was not finished');
    assert.equal(await tab.notice(), NOT_DONE);
    // Once: neither this page, loaded once more, nor another tab says it again.
    await again();
    assert.equal(await tab.notice(), '');
    const second = await person.open();
    assert.equal(await second.notice(), '');

    // With the next answer on a tab that was there already, whichever comes first.
    const more = words();
    await tab.enter('how many');
    await more;
    await tab.page.goto(`${stepped.origin}/basket.svg`);
    await second.page.waitForFunction(() => document.querySelector('form button').disabled === false);
    for (let tries = 0; await second.notice() !== NOT_DONE; tries += 1) {
      assert(tries < 50, await second.notice());
      await second.settled(async () => { await second.enter('Milk'); stepped.step(); stepped.step(); });
    }
    await person.context.close();
  } finally {
    await stepped.stop();
  }
});

test('an answer that broke off is told to the page that shows it: not to a tab without it, and after the question where one is open', async () => {
  const NOT_DONE = 'An earlier answer was not finished. Ask again if you still need it.';
  const stepped = await startServer(SERVED, { stepped: true, beside: true });
  try {
    const person = await visitor({ at: stepped });
    const answer = tab => tab.page.waitForResponse(response => new URL(response.url()).pathname === '/agent');
    const half = async tab => {
      await tab.page.waitForSelector('form button:enabled');
      await tab.enter('how many');
      await tab.page.waitForFunction(() => /There are/.test(document.querySelector('#said').textContent));
      await tab.page.close();
    };
    const talk = tab => tab.page.locator('#said li').count();
    /** Acts until the server has seen that the other tab is gone. A run takes two steps, and a request that is refused none. */
    const settles = async (tab, act) => {
      let isTaken = false;
      for (let tries = 0; !isTaken; tries += 1) {
        assert(tries < 50, 'the run does not end');
        await tab.settled(async () => {
          const came = answer(tab);
          await act();
          isTaken = (await came).status() === 200;
          if (isTaken) stepped.step(2);
        });
      }
    };
    // Both tabs are there before the first words, so the second one has nothing of them, and its press goes well.
    const [first, second] = [await person.open(), await person.open()];
    await half(first);
    await settles(second, () => second.page.locator('[data-a2ui-id="keep"]').click());
    assert.deepEqual([await second.notice(), await talk(second)], ['', 0]);
    const third = await person.open();
    assert.deepEqual([await third.notice(), await talk(third)], [NOT_DONE, 2]);

    // The next one breaks off while a tab is open that has the talk, and the run that names it asks something.
    const fourth = await person.open();
    await half(fourth);
    await settles(third, () => third.enter('clear the list'));
    const no = third.page.getByRole('button', { name: 'Decline' });
    await no.waitFor();
    assert.equal(await third.notice(), '');
    // A question takes no press for half a second after it came.
    await new Promise(resolve => setTimeout(resolve, 700));
    await settles(third, () => no.click());
    assert.equal(await third.notice(), NOT_DONE);
    assert.deepEqual(person.problems.filter(text => !/409/.test(text)), []);
    await person.context.close();
  } finally {
    await stepped.stop();
  }
});

/**
 * Writes down what comes into the lines of the page that can be read out, from now on and in each document after this
 * one: which document, which element, its role by then, and the words. The browser keeps it for the tab, so that what
 * is written into a page that goes is there for the next one.
 */
async function listenTo(page) {
  const listen = () => {
    const note = (element, text) => sessionStorage.setItem('heard', JSON.stringify([...JSON.parse(sessionStorage.getItem('heard') ?? '[]'), { at: performance.timeOrigin, id: element.id, role: element.getAttribute('role'), text }]));
    new MutationObserver(records => {
      for (const { type, target, addedNodes } of records) {
        const element = (target.nodeType === 1 ? target : target.parentElement)?.closest('#said, #notice');
        const text = type === 'characterData' ? target.data : [...addedNodes].map(node => node.textContent).join('');
        if (element && text) note(element, text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  };
  await page.addInitScript(listen);
  await page.evaluate(listen);
  return {
    here: () => page.evaluate(() => performance.timeOrigin),
    heard: () => page.evaluate(() => JSON.parse(sessionStorage.getItem('heard') ?? '[]')),
    clear: () => page.evaluate(() => sessionStorage.removeItem('heard')),
  };
}

test('a page that is loaded again in the middle of an answer writes nothing into the one that goes, and the talk that it opens with is no news', async () => {
  const stepped = await startServer(SERVED, { stepped: true });
  try {
    const person = await visitor({ at: stepped });
    const tab = await person.open();
    const lines = () => tab.page.locator('#said li').allTextContents();
    const isLive = () => tab.page.waitForFunction(() => document.querySelector('#said').getAttribute('role') === 'log');
    await isLive();
    await tab.settled(async () => { await tab.enter('how many'); stepped.step(); });
    const whole = await lines();
    assert.equal(whole.length, 2);

    const ear = await listenTo(tab.page);
    await tab.enter('how many');
    await tab.page.waitForFunction(() => document.querySelectorAll('#said li').length === 4);
    const old = await ear.here();
    assert((await ear.heard()).some(({ at, id, role }) => at === old && id === 'said' && role === 'log'), 'what is said on an open page is heard');
    await ear.clear();
    await tab.page.reload();
    await tab.ready();
    await isLive();
    const heard = await ear.heard();
    assert.deepEqual(heard.filter(({ at }) => at === old), [], 'the page that goes');
    // The lines come while the list is no live region, and only after that it is one.
    const talk = heard.filter(({ id }) => id === 'said');
    assert.deepEqual([...new Set(talk.map(({ role }) => role))], [null]);
    assert.equal((await lines()).length, 4);
    for (const line of await lines()) assert(talk.some(({ text }) => text.includes(line)), line);

    await ear.clear();
    await tab.settled(async () => { await tab.enter('how many'); stepped.step(); stepped.step(); });
    assert.deepEqual([...new Set((await ear.heard()).filter(({ id }) => id === 'said').map(({ role }) => role))], ['log']);
    await person.context.close();
  } finally {
    await stepped.stop();
  }
});

test('a page that opens without a network gets the button that loads it again when the network is back, and with it all that is there', async () => {
  const person = await visitor();
  const first = await person.open();
  await first.say('how many');
  const lines = await first.page.locator('#said li').allTextContents();
  assert.equal(lines.length, 2);

  let page;
  let isThere = false;
  /** Not every engine of the test runner tells its page: there the page is told by hand. */
  const reach = async () => {
    await person.context.setOffline(!isThere);
    if (await page.evaluate(() => navigator.onLine) === isThere) return;
    assert.equal(ENGINE, 'webkit');
    await page.evaluate(isThere => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => isThere }); dispatchEvent(new Event(isThere ? 'online' : 'offline')); }, isThere);
  };
  const second = await person.open({
    agent: async route => {
      if (isThere) return route.continue();
      // The document has come, and the network goes before the thread does.
      page = route.request().frame().page();
      await reach();
      return route.abort('internetdisconnected');
    },
  });
  const BEHIND = 'This may not be everything. Load the page again to see all of it.';
  assert.deepEqual([await second.notice(), await second.page.locator('#notice button').count()], [BEHIND, 0]);
  // What the person presses meanwhile is told first. It changes nothing of what the page lacks.
  await second.add('Bread');
  assert.equal(await second.notice(), 'There is no network connection. What you typed is still here.');
  isThere = true;
  await reach();
  const button = second.page.locator('#notice').getByRole('button', { name: 'Load the page again' });
  await button.waitFor();
  assert.equal(await second.notice(), `${BEHIND}Load the page again`);
  await button.click();
  await second.page.waitForFunction(count => document.querySelectorAll('#said li').length === count, lines.length);
  await second.ready();
  assert.deepEqual([await second.page.locator('#said li').allTextContents(), await second.notice()], [lines, '']);
  await person.context.close();
});

/** What a page asked the agent for, in order, and the status of each answer. Give `of` a request on its way. */
function asking() {
  const [asked, statuses] = [[], []];
  return {
    asked, statuses,
    of(request) {
      const { forwardedProps: { forma, a2uiAction } } = request.postDataJSON();
      const what = forma.replay ? 'thread' : forma.paint ? 'screen' : a2uiAction ? 'press' : 'words';
      const at = asked.push(what) - 1;
      // A page that is closed meanwhile has no answer.
      void request.response().then(response => { statuses[at] = response?.status(); }, () => undefined);
      return what;
    },
  };
}
const STILL_WORKING = '^One moment\\. The list is not ready yet\\.';

test('a page whose request for the screen meets the run of another tab waits for that run too, and gets its screen without anybody doing anything', async () => {
  const stepped = await startServer(SERVED, { stepped: true });
  try {
    const person = await visitor({ at: stepped });
    const first = await person.open();
    // Words make the thread one that its document does not show all of, so every page after this asks as it opens.
    stepped.step(2);
    await first.say('Milk');
    let rows = ['Milk'];
    // The run of the first tab is open when the second request goes out, and then at both of them.
    for (const at of [['screen'], ['thread', 'screen']]) {
      const left = [...at];
      const words = `For ${at.join(' and ')}`;
      const { asked, statuses, of } = asking();
      /** Ends the run of the first tab, which has shown its row already. */
      const end = () => first.settled(async () => stepped.step());
      let isOpen = false;
      const second = await person.open({ isWhole: false, async agent(route) {
        const what = of(route.request());
        if (what === left[0] && !isOpen) {
          left.shift();
          rows = [...rows, `${words}: ${what}`];
          await first.page.locator('[data-a2ui-id="draft"] input').fill(rows.at(-1));
          await first.page.locator('[data-a2ui-id="add"]').click();
          stepped.step();
          await first.shows(rows);
          isOpen = true;
        }
        await route.continue();
      } });
      for (const what of at) {
        // The page asks for the same once more while that run is open, and says that it waits.
        for (let waited = 0; !isOpen || asked.filter(each => each === what).length < 2; waited += 20) {
          assert(waited < 30_000, `${asked}`);
          await second.page.waitForTimeout(20);
        }
        assert.equal(statuses[asked.indexOf(what)], 409, 'the run of the first tab is open');
        await second.told(STILL_WORKING);
        if (what === at[0]) {
          await second.page.locator('[data-a2ui-id="draft"] input').fill('Tea');
          await second.page.locator('#words').fill('and bread');
        }
        isOpen = false;
        await end();
      }
      await second.ready();
      await second.shows(rows);
      assert.deepEqual([await second.notice(), await second.draft(), await second.field()], ['', 'Tea', 'and bread']);
      const [kept, all] = await second.kept();
      assert.equal(kept, all, 'the nodes of the server stay');
      assert.deepEqual([asked[0], asked.at(-1)], ['thread', 'screen']);
      assert(asked.length > at.length + 2 && asked.length < 20, `${asked}`);
      assert(!asked.includes('press') && !asked.includes('words'), `${asked}`);
      // It is a page like any other now.
      rows = [...rows, 'Tea'];
      stepped.step(2);
      await second.settled(() => second.page.locator('[data-a2ui-id="add"]').click());
      assert.deepEqual(await second.rows(), rows);
      await second.page.close();
      // The first tab hears of it with its next request.
      stepped.step(2);
      rows = [...rows, 'Salt'];
      await first.add('Salt');
      assert.deepEqual(await first.rows(), rows);
    }
    await person.context.close();
  } finally {
    await stepped.stop();
  }
});

test('a page whose thread somebody else writes to between its two requests begins again, and after the fifth time offers to load the page again', async () => {
  const restless = await startServer(SERVED, { restless: true });
  try {
    for (const [times, whole] of [[1, true], [4, true], [Infinity, false]]) {
      const person = await visitor({ at: restless });
      const first = await person.open();
      await first.say('Milk');
      const { asked, statuses, of } = asking();
      let left = times;
      const second = await person.open({ isWhole: false, async agent(route) {
        // A request for the thread saves nothing, so the save of the next one, for the screen, is the one that finds another.
        if (of(route.request()) === 'thread' && left > 0) {
          left -= 1;
          restless.step();
        }
        await route.continue();
      } });
      await second.ready();
      const tries = whole ? times + 1 : 5;
      assert.deepEqual(asked, Array(tries).fill(['thread', 'screen']).flat());
      assert.deepEqual(statuses, Array.from({ length: tries }, (_, at) => [200, whole && at === tries - 1 ? 200 : 409]).flat());
      assert.deepEqual(await second.rows(), ['Milk']);
      const button = second.page.locator('#notice button');
      if (whole) assert.deepEqual([await second.notice(), await button.count()], ['', 0]);
      else {
        assert.equal(await second.notice(), 'This may not be everything. Load the page again to see all of it.Load the page again');
        await second.page.waitForTimeout(6_000);
        assert.equal(asked.length, 10, 'and it asks no more');
        left = 0;
        await button.click();
        await second.page.waitForFunction(() => document.querySelector('main')?.dataset.served && document.querySelector('#notice').textContent === '');
      }
      await second.add('Tea');
      assert.deepEqual(await second.rows(), ['Milk', 'Tea']);
      await person.context.close();
    }
  } finally {
    await restless.stop();
  }
});

test('a page whose thread did not come says so, sends no list of its own, and its next press acts on the list of the thread', async () => {
  const person = await visitor();
  const first = await person.open();
  await first.add('Milk');
  // As the server marks a page whose thread has more than its document shows. Its request for the thread gets a 502.
  const asked = [];
  const behind = await person.open({
    change: html => { const changed = html.replace('<template data-forma-thread', '<template data-more data-forma-thread'); assert.notEqual(changed, html); return changed; },
    agent: route => { asked.push(route.request().postDataJSON()); return route.fulfill({ status: 502, body: 'Bad Gateway' }); },
  });
  assert.match(await behind.notice(), /^This may not be everything\. Load the page again to see all of it\./);
  assert.equal(await behind.page.getByRole('button', { name: 'Load the page again' }).count(), 1);
  await first.add('Jam');
  await behind.page.unroute('**/agent');
  behind.page.on('request', request => { if (request.url().endsWith('/agent')) asked.push(request.postDataJSON()); });
  // The page shows one row and the thread has two. The list is the server's, so the press is not held back: it adds
  // to the two, and the page is sent all of it.
  assert.deepEqual(await behind.rows(), ['Milk']);
  await behind.add('Salt');
  assert.deepEqual(await behind.rows(), ['Milk', 'Jam', 'Salt']);
  assert.equal(await behind.notice(), '');
  assert.deepEqual(asked.map(({ forwardedProps: { forma, a2uiAction } }) => (forma.replay ? 'thread' : a2uiAction ? 'press' : 'other')), ['thread', 'press']);
  assert(asked.every(request => !('state' in request)), 'no request carries a state');
  const third = await person.open();
  assert.deepEqual(await third.rows(), ['Milk', 'Jam', 'Salt']);
  assert.deepEqual(person.problems.filter(problem => !/502/.test(problem)), []);
  await person.context.close();
});

test('a page that one person left open cannot put their list into the list of the next one', async () => {
  const alice = await visitor({ name: 'alice' });
  const left = await alice.open();
  await left.add('A secret');
  await left.page.reload();
  await left.ready();
  // Somebody else signs in on the same browser, in another tab.
  await alice.context.addCookies([{ name: 'visitor', value: 'bob', url: server.origin }]);
  const thread = tab => tab.page.getAttribute('[data-forma-thread]', 'data-forma-thread');
  const first = await alice.open();
  assert.deepEqual(await first.rows(), []);
  assert.notEqual(await thread(first), await thread(left));

  await left.add('Milk');
  await left.told('^This page is out of date\\.');
  assert.deepEqual(await left.rows(), ['A secret'], 'nothing was added');
  // Also a request that names the thread of the one before, with nothing else of theirs, is refused.
  const answers = await first.page.evaluate(async ids => Promise.all(ids.map(async threadId => {
    const input = { threadId, runId: crypto.randomUUID(), messages: [], tools: [], context: [], state: {}, forwardedProps: { forma: { replay: { version: 1 } } } };
    const response = await fetch('/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    return [response.status, (await response.text()).includes('THREAD_NOT_YOURS')];
  })), [await thread(left), 'shopping']);
  assert.deepEqual(answers, [[403, true], [403, true]]);

  const second = await alice.open();
  assert.deepEqual(await second.rows(), []);
  await second.add('Tea');
  assert.deepEqual(await second.rows(), ['Tea']);
  // The first person has what they had.
  await alice.context.addCookies([{ name: 'visitor', value: 'alice', url: server.origin }]);
  const back = await alice.open();
  assert.deepEqual(await back.rows(), ['A secret']);
  assert.equal(await thread(back), await thread(left));
  await alice.context.close();
});

test('the collector hears a script that the policy refuses, and a Trusted Types policy whose name is not on the list', async () => {
  const hears = { refused: [], policies: [] };
  const person = await visitor({ hears });
  const tab = await person.open({ change: html => { const changed = html.replace('<body', '<script>window.ran = true</script><body'); assert.notEqual(changed, html); return changed; } });
  assert.equal(await tab.page.evaluate(() => window.ran), undefined, 'the script without the nonce did not run');
  const made = await tab.page.evaluate(() => { try { window.trustedTypes.createPolicy('a2ui', { createHTML: text => text }); return 'made'; } catch { return 'refused'; } });
  assert.equal(made, 'refused');
  // What the page said has arrived by the time it answers again.
  await tab.page.evaluate(() => undefined);
  // The policy that is enforced, and the one that only reports, which a debug build of the server sends beside it.
  assert.deepEqual(hears.refused.toSorted(), ['enforce script-src-elem inline', 'enforce trusted-types trusted-types-policy', 'report trusted-types trusted-types-policy']);
  assert.deepEqual(hears.policies, ['a2ui']);
  // The page works all the same: nothing of it was refused.
  assert.deepEqual(await tab.served(), TAKEN_OVER);
  await person.context.close();
});

test('no page of these tests did what the policy of forma-server refuses, and the packages made no Trusted Types policy', () => {
  assert(visitors > 15, `${visitors} people: this test is the last one of the file`);
  assert.deepEqual(heard.refused, []);
  // Core makes the policy `forma` only for `trustedHtml`, which this application does not use.
  assert.deepEqual(heard.policies, []);
});

test('the tests of the server pass, which are about a stored list that this version cannot read, a page that is loaded in the middle of a run, a state that a page sends, and how much a list holds', () => {
  execFileSync('cargo', ['test', '--locked', '--manifest-path', SERVED.manifest], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
});
