// What our server sends, in the renderers of others, and what their side sends, in ours (FORMA-535). Nobody's check runs
// this: it installs the packages of others, so a person starts it with `npm run interop:agent-ui`. What came out stands
// in docs/agent-ui/compatibility.md, for whoever asks what works with what.
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT, buildServer, run, serve, stopServers, takeStarter, targetDir } from '../starter.mjs';
import { assertBuilt } from '../../../bench/agent-ui/build.mjs';
import { launch, openPage, pageOf, stopped } from './browser.mjs';
import { installAll, versionsOf } from './build.mjs';

const VENDOR = join(ROOT, 'spec/vendor');
const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
/** The renderers that speak the standard as it is today. Each has to show what ours shows. */
const OFFICIAL = ['lit', 'react'];
const THEIRS = [...OFFICIAL, 'copilotkit'];
const binaries = {};
let browser;
let starter;

before(async () => {
  assertBuilt();
  installAll();
  for (const example of ['assistant', 'board']) {
    run(process.execPath, [join(ROOT, `examples/agent-ui/${example}/build.mjs`)], ROOT);
    binaries[example] = join(targetDir(), 'debug', `forma-example-${example}`);
  }
  run('cargo', ['build', '--locked', '--manifest-path', 'examples/agent-ui/Cargo.toml', '-p', 'forma-example-assistant', '-p', 'forma-example-board'], ROOT, { CARGO_TARGET_DIR: targetDir() });
  starter = takeStarter('bill').app;
  run('npm', ['run', 'build'], join(starter, 'admin'));
  binaries.starter = buildServer(starter, 'bill');
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await stopServers();
  if (starter) rmSync(dirname(starter), { recursive: true, force: true });
});

const plain = words => words.replaceAll(/\s+/g, '');
/** A page that is closed with its test. */
async function opened(t, server, name, options) {
  const page = await openPage(browser, server, name, options);
  t.after(() => page.close());
  return page;
}
async function nothingWrong(page) {
  assert.deepEqual([await page.problems(), page.errors], [[], []], `${page.name}: nothing was refused, and the console is empty`);
}

const DONE = { type: 'success' };
const ROWS = ['Gym29.00PauseCancel', 'Films13.99PauseCancel', 'Music10.99PauseCancel', 'News8.00PauseCancel', 'Cloudstorage2.99PauseCancel'];
const YEAR = ['What a year costs', 'Gym: 348.00', 'Films: 167.88', 'Music: 131.88', 'News: 96.00', 'Cloud storage: 35.88', 'All of them: 779.64', 'Done'];
/** What CopilotKit's renderer shows in place of a surface that has one of the names of 1.0 that it does not know. */
const refusal = (component, id, name) => `Unable to display this surface: Validation failed for component '${component}' (${id}): root: Unrecognized key(s) in object: '${name}'. Ask the assistant to correct these components and try again.`;

test('the assistant in the official renderers: its screen, a press, the answer, and a second screen that is written piece by piece', async t => {
  /** The whole conversation in one renderer: what a person saw after each step, and what each press sent. */
  const talk = async name => {
    const server = await serve(binaries.assistant, {}, { stepped: true });
    t.after(() => server.stop());
    const page = await opened(t, server, name);
    const seen = [];
    const look = async () => seen.push(await page.picture());
    assert.deepEqual(await page.open(), DONE);
    await look();
    // By the name that a person hears, which our server binds to the row.
    await page.page.getByRole('button', { name: 'Cancel Gym', exact: true }).click();
    assert.equal((await page.settled()).type, 'interrupt');
    assert.deepEqual(await page.on('asked'), ['Cancel Gym? It ends today and cannot be brought back.']);
    // A no as another client can say it: answered, and not approved. Nothing may be cancelled.
    assert.deepEqual(await page.answer({ approved: false }), DONE);
    await look();
    const written = page.say('what does a year cost');
    for (const line of YEAR) {
      await page.endsWith(line);
      await look();
      server.step();
    }
    assert.deepEqual(await written, DONE);
    // A run that touches neither screen. The server says both again for a page that names no run, and marks that it only restates.
    const prices = page.say('check the prices');
    server.step(12);
    assert.deepEqual(await prices, DONE);
    await look();
    await page.page.getByRole('button', { name: 'Done', exact: true }).click();
    assert.deepEqual(await page.settled(), DONE);
    await look();
    await page.page.getByRole('button', { name: 'Cancel Films', exact: true }).click();
    await page.settled();
    assert.deepEqual(await page.answer({ approved: true }), DONE);
    await look();
    await nothingWrong(page);
    return { seen, presses: await page.presses(), heard: await page.on('heard'), ...(name !== 'forma' && { marks: await page.on('marks') }) };
  };

  const ours = await talk('forma');
  const list = plain(`5 subscriptions, 64.97 a month${ROWS.join('')}`);
  assert.deepEqual(ours.seen.map(({ words }) => words), [
    list, list, ...YEAR.map((_, at) => list + plain(YEAR.slice(0, at + 1).join(''))), list + plain(YEAR.join('')), list,
    plain(`4 subscriptions, 50.98 a month${ROWS.filter(row => !row.startsWith('Films')).join('')}`),
  ]);
  const press = (name, context, surfaceId = 'plans', sourceComponentId = name) => ({ name, surfaceId, sourceComponentId, context, isTimed: true });
  assert.deepEqual(ours.presses, [press('cancel', { name: 'Gym' }), press('year_done', {}, 'year', 'done'), press('cancel', { name: 'Films' })]);
  for (const name of OFFICIAL) await t.test(name, async () => assert.deepEqual(await talk(name), { ...ours, marks: ['restated'] }));
});

test('the starter in the official renderers: what a person typed goes with the press of a page that returns the data, and is lost without that', async t => {
  const split = async (name, query) => {
    const server = await serve(binaries.starter);
    t.after(() => server.stop());
    const page = await opened(t, server, name, { query });
    assert.deepEqual(await page.open(), DONE);
    const first = await page.picture();
    await page.page.getByLabel('The bill').fill('100');
    await page.page.getByRole('button', { name: 'Split it' }).click();
    assert.deepEqual(await page.settled(), DONE);
    const pressed = await page.picture();
    assert.deepEqual(await page.say('94 for 3 with 20% tip'), DONE);
    const said = await page.picture();
    // Typed and not sent with a press, and then the screen changes for another reason.
    await page.page.getByLabel('The bill').fill('77');
    assert.deepEqual(await page.say('10% tip'), DONE);
    await nothingWrong(page);
    const { words: typed, controls } = await page.picture();
    return { screens: { first, pressed, said, typed }, controls, heard: await page.on('heard'), presses: await page.presses() };
  };
  const ours = await split('forma');
  const sums = ({ first, pressed, said, typed }) => [first.words, pressed.words, said.words, typed].map(words => words.split('ThebillTip')[0]);
  assert.deepEqual(sums(ours.screens), ['24.15each84.00and15%tipis96.60,between4', '28.75each100.00and15%tipis115.00,between4', '37.60each94.00and20%tipis112.80,between3', '28.24each77.00and10%tipis84.70,between3']);
  assert.deepEqual(ours.screens.pressed.controls, ['=100.00', '=15', '=4', 'button']);
  for (const name of OFFICIAL) await t.test(name, async () => {
    const { controls, ...theirs } = await split(name);
    assert.deepEqual(theirs, { screens: ours.screens, heard: ours.heard, presses: ours.presses });
    // The press itself is taken. The server never hears of the 100 and the 77, and counts with what it has.
    const silent = await split(name, '?silent');
    assert.deepEqual([silent.presses, sums(silent.screens)], [ours.presses, [sums(ours.screens)[0], sums(ours.screens)[0], sums(ours.screens)[2], '34.47each94.00and10%tipis103.40,between3']]);
    assert.deepEqual(silent.controls, ['=10', '=3', '=94.00', 'button']);
  });
  await t.test('copilotkit, which refuses the screen', async t => {
    const server = await serve(binaries.starter);
    t.after(() => server.stop());
    const page = await opened(t, server, 'copilotkit');
    assert.deepEqual(await page.open(), DONE);
    assert.deepEqual(await page.picture(), { words: plain(refusal('Text', 'each', '@accessibility')), controls: [], drawings: [] });
  });
});

test("CopilotKit's renderer shows a screen without the four names that 1.0 writes with an @, and refuses one that has any of them", async t => {
  const server = await serve(binaries.assistant, {}, { stepped: true });
  t.after(() => server.stop());
  const page = await opened(t, server, 'copilotkit');
  assert.deepEqual(await page.open(), DONE);
  // The first screen says which line is read out when it changes, in `@accessibility`.
  const refused = plain(refusal('Text', 'sum', '@accessibility'));
  assert.deepEqual(await page.picture(), { words: refused, controls: [], drawings: [] });
  // The second one has none of the four names, and comes piece by piece.
  const written = page.say('what does a year cost');
  for (const [at, line] of YEAR.entries()) {
    await page.endsWith(line);
    assert.equal((await page.picture()).words, refused + plain(YEAR.slice(0, at + 1).join('')));
    server.step();
  }
  assert.deepEqual(await written, DONE);
  await page.page.getByRole('button', { name: 'Done', exact: true }).click();
  assert.deepEqual(await page.settled(), DONE);
  assert.deepEqual(await page.presses(), [{ name: 'year_done', surfaceId: 'year', sourceComponentId: 'done', context: {}, isTimed: true }]);
  assert.equal((await page.picture()).words, refused);

  const check = [{ condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Give a name' }];
  const four = { accessibility: { label: 'Your name' }, checks: check, metadata: { extensions: { com_example: { a: 1 } } }, catalogId: BASIC };
  for (const [name, value] of Object.entries(four)) for (const renderer of ['copilotkit', ...OFFICIAL]) await t.test(`@${name} in ${renderer}`, async t => {
    const field = more => [{ version: '1.0', createSurface: { surfaceId: 's', catalogId: BASIC, dataModel: { name: 'Ann' }, components: [{ id: 'root', component: 'TextField', label: 'Name', value: { '@path': '/name' }, ...more }] } }];
    const page = await opened(t, server, renderer);
    await page.on('draw', field({ [`@${name}`]: value }));
    assert.equal((await page.picture()).words, renderer === 'copilotkit' ? plain(refusal('TextField', 'root', `@${name}`)) : 'Name');
    // The same under the name that an early draft of 1.0 had.
    const older = await opened(t, server, renderer);
    await older.on('draw', field({ [name]: value }));
    assert.deepEqual(await older.picture(), { words: 'Name', controls: ['=Ann'], drawings: [] });
  });
});

test('hints of ours in the metadata of a component change nothing in a renderer that does not know them', async t => {
  const server = await serve(binaries.board);
  t.after(() => server.stop());
  const hint = (name, value) => ({ '@metadata': { extensions: { [name]: { version: 1, ...value } } } });
  const screen = isOurs => [{ version: '1.0', createSurface: { surfaceId: 'trees', catalogId: BASIC, dataModel: { rows: [{ id: 'a', name: 'Oak' }, { id: 'b', name: 'Elm' }] }, components: [
    { id: 'root', component: 'Column', children: ['title', 'rows', 'later'], ...(isOurs && hint('dev_getforma_placeholder', { lines: { later: 3 } })) },
    { id: 'title', component: 'Text', text: 'Trees' },
    { id: 'rows', component: 'List', children: { componentId: 'row', path: '/rows' }, ...(isOurs && hint('dev_getforma_key', { path: 'id' })) },
    { id: 'row', component: 'TextField', label: 'Tree', value: { '@path': 'name' } },
  ] } }];
  const rest = [
    { version: '1.0', updateComponents: { surfaceId: 'trees', components: [{ id: 'later', component: 'Text', text: 'Two trees' }] } },
    { version: '1.0', updateDataModel: { surfaceId: 'trees', path: '/rows', value: [{ id: 'b', name: 'Beech' }, { id: 'a', name: 'Oak' }] } },
  ];
  for (const name of OFFICIAL) await t.test(name, async t => {
    const draw = async isOurs => {
      const page = await opened(t, server, name);
      await page.on('draw', screen(isOurs));
      const first = await page.picture();
      await page.on('draw', rest);
      await nothingWrong(page);
      return [first, await page.picture()];
    };
    const without = await draw(false);
    assert.deepEqual(without.map(({ words, controls }) => [words, controls]), [['TreesTreeTree', ['=Elm', '=Oak']], ['TreesTreeTreeTwotrees', ['=Beech', '=Oak']]]);
    assert.deepEqual(await draw(true), without);
  });
});

test('another renderer in the place of our first HTML shows the same screen, once, without what was typed before', async t => {
  const server = await serve(binaries.assistant);
  const bill = await serve(binaries.starter);
  t.after(() => Promise.all([server.stop(), bill.stop()]));
  for (const name of OFFICIAL) await t.test(name, async t => {
    const page = await opened(t, server, name, { first: true });
    assert(page.before.words.includes(plain(`5 subscriptions, 64.97 a month${ROWS.join('')}`)), 'the screen is there before any script');
    assert.deepEqual(await page.open(), DONE);
    assert.deepEqual(await page.picture(), page.before);
    await nothingWrong(page);
    const typed = await opened(t, bill, name, { first: true, typed: { 'The bill': '77' } });
    // The box for a message, and its button, are the starter's own and stay.
    assert.deepEqual(typed.before.controls, ['=', '=15', '=4', '=77', 'button', 'disabled'], 'it was typed into the first HTML');
    assert.deepEqual(await typed.open(), DONE);
    assert.deepEqual((await typed.picture()).controls, ['=', '=15', '=4', '=84.00', 'button', 'disabled']);
    await nothingWrong(typed);
  });
});

// A page that lists none should get the Basic Catalog alone (BRIDGE.md 3.3). That it is sent the other one is a fault of
// our server, FORMA-691. Its repair turns this red, and then the row in compatibility.md goes too.
test('a screen with our second catalog: the server refuses a page that lists its catalogs without it, and a page that lists none gets what it cannot draw', async t => {
  const server = await serve(binaries.board);
  t.after(() => server.stop());
  for (const name of THEIRS) await t.test(name, async t => {
    const page = await opened(t, server, name);
    const printed = server.output().length;
    assert.deepEqual(await page.open(), { code: 'REPLY_FAILED', message: 'The assistant could not answer.' });
    assert.equal((await page.picture()).words, '');
    assert.match(server.output().slice(printed), /names the catalog .*catalogs\/data\/v1\/catalog\.json.* which is not here/);
    const silent = await opened(t, server, name, { query: '?silent' });
    assert.deepEqual(await silent.open(), DONE);
    assert.deepEqual((await silent.picture()).controls, []);
    assert.match((await silent.problems()).join(), name === 'copilotkit' ? /'@catalogId'/ : /^A2uiCatalogError: Catalog not found: https:\/\/getforma\.dev\/a2ui\/catalogs\/data\/v1\/catalog\.json$/);
  });
});

test("an agent behind CopilotKit's A2UI middleware draws in our page, and a press gets back to it", async t => {
  const server = await serve(binaries.board);
  t.after(() => server.stop());
  const page = await opened(t, server, 'forma', { also: ['middleware'] });
  await page.page.evaluate(() => { globalThis.interop.talkWith(globalThis.theirs.serve(globalThis.theirs.bakery)); });
  assert.deepEqual(await page.on('run'), DONE);
  assert.deepEqual(await page.picture(), { words: 'BreadforSaturdayRyeSpeltNoteOrder', controls: ['=sliced', 'button'], drawings: [] });
  // It did write piece by piece: first that it builds, then a screen that grows.
  const contents = await page.page.evaluate(() => globalThis.theirs.seen.events.filter(({ type }) => type === 'ACTIVITY_SNAPSHOT').map(({ content }) => content.status ?? content.a2ui_operations.map(({ version }) => version).join()));
  assert.equal(contents[0], 'building');
  assert(contents.filter(content => content.startsWith('1.0')).length > 1);
  await page.page.getByLabel('Note').fill('whole');
  await page.page.getByRole('button', { name: 'Order' }).click();
  await page.settled();
  assert.deepEqual(await page.picture(), { words: 'Ordered:wholeRyeNoteOrder', controls: ['=', 'button'], drawings: [] });
  assert.deepEqual(await page.on('statuses'), []);
  await nothingWrong(page);

  await t.test('and in a page of `conversation`, which asks such an agent twice when it opens', async t => {
    for (const [query, remembers] of [['', true], ['?without-tools', false]]) {
      const page = await opened(t, server, 'conversation', { also: ['middleware'], query });
      await page.on('opened');
      const requests = () => page.page.evaluate(() => globalThis.theirs.seen.requests.map(({ messages, forwardedProps }) => [messages.map(({ role }) => role), Object.keys(forwardedProps.forma).filter(name => ['replay', 'paint'].includes(name))]));
      assert.deepEqual((await requests()).map(([, asks]) => asks), [['replay'], ['paint']]);
      await page.page.getByLabel('Note').fill('whole');
      await page.page.getByRole('button', { name: 'Order' }).click();
      await page.endsWith('Ordered: whole Rye Note Order');
      // The screen came with a call of a tool. Whether the agent hears of it again is up to the page.
      assert.equal((await requests()).at(-1)[0].includes('tool'), remembers);
      assert.deepEqual(page.errors, []);
    }
  });
});

test("upstream's recorded messages and streams that no other test of ours draws in a browser", async t => {
  const server = await serve(binaries.board);
  t.after(() => server.stop());
  const fixture = name => JSON.parse(readFileSync(join(VENDOR, 'ag-ui/upstream/middlewares/a2ui-middleware/__tests__/fixtures', name), 'utf8'));
  /** One recorded stream in our page: as it is, or through the middleware as it was recorded for. */
  const play = async (t, events, isBehind) => {
    const page = await opened(t, server, 'forma', { also: ['middleware'] });
    const { threadId, runId } = events.find(({ type }) => type === 'RUN_STARTED');
    await page.page.evaluate(([events, isBehind]) => {
      const { serve, recorded } = globalThis.theirs;
      const body = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');
      globalThis.interop.talkWith(isBehind ? serve(recorded(events)) : async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    }, [events, isBehind]);
    assert.deepEqual(await page.on('run', {}, { threadId, runId }), DONE);
    return page;
  };

  await t.test('contact_form_example.jsonl, a stream of the specification', async t => {
    const messages = readFileSync(join(VENDOR, 'a2ui/upstream/specification/v1_0/test/cases/contact_form_example.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const page = await opened(t, server, 'forma');
    await page.on('draw', messages.slice(0, -1));
    const { words, controls } = await page.picture();
    assert.match(words, /^ContactUs.*SendMessage$/);
    assert.deepEqual(controls, ['=1234567890', '=Doe', '=John', '=john.doe@example.com', 'button', 'false', 'false', 'true', 'true']);
    await page.on('draw', messages.slice(-1));
    assert.equal((await page.picture()).words, '');
    await nothingWrong(page);
  });
  await t.test('adk-express-1.0-live.json, an agent of the Agent Development Kit', async t => {
    const words = ['CPK187_CREATEAlphaBeta', 'CPK187_UPDATEDGammaDelta'];
    for (const [at, { events }] of fixture('adk-express-1.0-live.json').runs.entries()) for (const isBehind of [false, true]) {
      const page = await play(t, events, isBehind);
      assert.equal((await page.picture()).words, words[at]);
      await nothingWrong(page);
    }
  });
  const nested = fixture('langgraph-nested-recovery.json');
  const older = { 'langgraph-live.json': fixture('langgraph-live.json'), 'strands-ts-live.json': fixture('strands-ts-live.json'), 'langgraph-nested-recovery.json': nested.a2uiRecoveryInvalidRenderRecoversToAValidSurface };
  for (const [name, events] of Object.entries(older)) await t.test(`${name} speaks A2UI 0.9: the person reads that it could not be shown`, async t => {
    // As it is, the screen is only in the result of a tool, which is for the model.
    assert.equal((await (await play(t, events, false)).picture()).words, '');
    const page = await play(t, events, true);
    assert.equal((await page.picture()).words, 'Thiscouldnotbeshown.');
    assert.match((await page.problems())[0], /Unsupported protocol version 'v0\.9'/);
  });
  await t.test('langgraph-nested-recovery.json, where the agent gave up', async t => {
    const page = await play(t, nested.a2uiRecoveryExhaustionShowsTheHardFailureUI, true);
    assert.equal((await page.picture()).words, 'Thiscouldnotbeshown.');
    assert.deepEqual(await page.problems(), []);
  });
});

test('no page of theirs tried to reach anybody, and one that does is stopped and written down', async t => {
  assert.deepEqual(stopped, []);
  const server = await serve(binaries.board);
  t.after(() => server.stop());
  const page = await opened(t, server, 'copilotkit');
  await page.page.evaluate(async () => {
    await fetch('https://telemetry.example/ingest', { method: 'POST', body: '{}' }).catch(() => undefined);
    navigator.sendBeacon('https://beacon.example/');
    await new Promise(done => { const socket = new WebSocket('wss://socket.example/'); socket.onclose = done; socket.onerror = done; });
  });
  assert.deepEqual(stopped.splice(0).sort(), ['copilotkit https://beacon.example/', 'copilotkit https://telemetry.example/ingest', 'copilotkit wss://socket.example/']);
  // And Segment's client and the licence check are in none of the pages.
  for (const name of [...THEIRS, 'middleware']) assert.deepEqual((await pageOf(name)).inside.filter(it => /^@(segment|copilotkit\/(shared|license-verifier))/.test(it)), name === 'copilotkit' ? ['@copilotkit/shared'] : [], name);
});

test('a run that does not end is a red test, and not a lane that stands still', async t => {
  const server = await serve(binaries.assistant, {}, { stepped: true });
  t.after(() => server.stop());
  const page = await opened(t, server, 'lit', { patience: 1_000 });
  assert.deepEqual(await page.open(), DONE);
  // Nobody lets the agent take its next step.
  await assert.rejects(page.say('what does a year cost'), /^Error: lit: `say` did not end in 1 seconds$/);
});

test('copilotkit/package.json names each package that its two pages import, in the version that ran', () => {
  const folder = join(ROOT, 'e2e/agent-ui/interop');
  const named = JSON.parse(readFileSync(join(folder, 'copilotkit/package.json'), 'utf8')).devDependencies;
  for (const page of ['copilotkit.tsx', 'middleware.ts']) {
    const imported = [...readFileSync(join(folder, 'pages', page), 'utf8').matchAll(/^import .* from '((?:@[^/']+\/)?[^./'][^/']*)/gm)].map(([, name]) => name);
    assert(imported.length > 2, page);
    for (const name of imported) assert.equal(named[name], JSON.parse(readFileSync(join(folder, 'copilotkit/node_modules', name, 'package.json'), 'utf8')).version, `${page} imports ${name}`);
  }
});

test('docs/agent-ui/compatibility.md names the versions that ran here', () => {
  const page = readFileSync(join(ROOT, 'docs/agent-ui/compatibility.md'), 'utf8');
  for (const name of [...THEIRS, 'middleware']) for (const [what, version] of Object.entries(versionsOf(name))) {
    if (/^@(a2ui\/(lit|react|web_core)|copilotkit|ag-ui\/(client|a2ui-middleware))/.test(what)) assert(page.includes(`\`${what}\` ${version}`), `${what} ${version}, which draws in the page "${name}"`);
  }
});
