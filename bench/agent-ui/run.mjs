// Measures the renderer of @getforma/a2ui against the official ones, and applies the rule of scripts/agent-ui-g3.mjs.
// README.md beside this file is the method.
//
//   npm run bench:agent-ui                  the run that decides: a clean checkout, six rounds of 20
//   npm run bench:agent-ui -- --dry         the same, and the result says that it decides nothing
//     --rounds=1 --runs=3                   fewer, only with --dry. The rule then says that numbers are missing
//     --out=<file>                          write the result there, not to results.json
//     --check                               only the picture, without any time
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { DECIDER, ROUNDS, RUNS, TIMINGS, median, percentile, verdict } from '../../scripts/agent-ui-g3.mjs';
import { CEILING_GZIP, measureEntries } from '../../scripts/agent-ui-size.mjs';
import { CONTESTANTS, assertBuilt, buildPage, install, versionsOf } from './build.mjs';
import { TRACE_FILE, digest, drawn, makeTrace, serialize } from './trace.mjs';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '../..');
const NAMES = Object.keys(CONTESTANTS);
/** What the result has besides the timings of the rule. It decides nothing. */
const ALSO = ['burst'];
/** Each way of measuring, and who is in it. The first is the one that decides. */
const PROFILES = {
  default: { who: NAMES },
  strict: { who: ['forma', DECIDER], strict: true },
  slow: { who: ['forma', DECIDER], slowdown: 4 },
};
const MEMORY_ROUNDS = 50;
const EMPTY_PAGES = 5;

const { values: options } = parseArgs({ options: { dry: { type: 'boolean', default: false }, rounds: { type: 'string', default: String(ROUNDS) }, runs: { type: 'string', default: String(RUNS) }, out: { type: 'string', default: join(HERE, 'results.json') }, check: { type: 'boolean', default: false } } });
const rounds = Number(options.rounds), runs = Number(options.runs);
const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const isClean = git('status', '--porcelain', '--', '.', ':!bench/agent-ui/results.json') === '';
if (!options.dry && !options.check) {
  if (rounds !== ROUNDS || runs !== RUNS) throw new Error('The run that decides has all its rounds. Use --dry for fewer.');
  if (!isClean) throw new Error('The run that decides is of a commit. Commit first, or use --dry.');
  if (!CONTESTANTS.forma.styles.length) throw new Error('Without its stylesheet our page has less to do than the others. Only a run with --dry may go without.');
}

const written = readFileSync(TRACE_FILE, 'utf8');
const trace = makeTrace();
if (serialize(trace) !== written) throw new Error('trace.json is not what trace.mjs makes');

/** A picture, and a second of sound. A film without a picture is that sound too. */
function media(path) {
  if (path.endsWith('.svg')) return { type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#9bd"/><path d="M0 120h320v60H0z" fill="#468"/></svg>' };
  const samples = 8000, body = Buffer.alloc(44 + samples, 128);
  body.write('RIFF', 0); body.writeUInt32LE(36 + samples, 4); body.write('WAVEfmt ', 8); body.writeUInt32LE(16, 16);
  body.writeUInt16LE(1, 20); body.writeUInt16LE(1, 22); body.writeUInt32LE(8000, 24); body.writeUInt32LE(8000, 28);
  body.writeUInt16LE(1, 32); body.writeUInt16LE(8, 34); body.write('data', 36); body.writeUInt32LE(samples, 40);
  return { type: 'audio/wav', body };
}

const PAGES = new Map();
/** The pages of every contestant and the media, on this machine alone. What a page asks for besides is an error. */
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const send = (type, body) => {
    // Two headers for a clock that is exact, one that lets nothing in from elsewhere, one that keeps every page fresh.
    response.writeHead(200, { 'content-type': type, 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'" });
    response.end(body);
  };
  const [, id, name] = pathname.split('/');
  const page = PAGES.get(id);
  if (id === 'media') {
    const { type, body } = media(pathname);
    send(type, body);
  } else if (page && name === '') {
    send('text/html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Workshop</title><link rel="icon" href="data:,">${page.styles.map(file => `<link rel="stylesheet" href="${file}">`).join('')}<script src="measure.js"></script>${page.scripts.map(file => `<link rel="modulepreload" href="${file}">`).join('')}</head><body><main></main><script type="module" src="page.js"></script></body></html>`);
  } else if (page && name === 'measure.js') send('text/javascript', readFileSync(join(HERE, 'pages/measure.js')));
  else if (page?.files.has(name)) send(name.endsWith('.css') ? 'text/css' : 'text/javascript', page.files.get(name));
  else {
    response.writeHead(404).end();
  }
});

const launch = () => chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome', headless: true, chromiumSandbox: true,
  // Without the first two a frame waits for the clock of a screen, and every contestant seems to take 16 ms. The last
  // leaves the browser no way to any other machine.
  args: ['--disable-frame-rate-limit', '--disable-gpu-vsync', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});

/** A fresh page of a contestant that is ready for the first message. `problems` is what it says that nobody expected. */
async function open(browser, id, slowdown = 1) {
  const context = await browser.newContext({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const problems = [], loaded = new Set();
  page.on('pageerror', error => problems.push(`error: ${error.message}`));
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(`${message.type()}: ${message.text()}`); });
  page.on('response', response => {
    const { pathname } = new URL(response.url());
    if (response.status() >= 400) problems.push(`${response.status()} ${pathname}`);
    if (pathname.startsWith(`/${id}/`) && /\.(?:js|css)$/.test(pathname) && !pathname.endsWith('/measure.js')) loaded.add(pathname.split('/')[2]);
  });
  page.on('requestfailed', request => { if (!request.url().includes('/media/')) problems.push(`failed: ${request.url()}`); });
  const session = await context.newCDPSession(page);
  if (slowdown > 1) await session.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await page.goto(`http://127.0.0.1:${server.address().port}/${id}/`);
  const start = await page.evaluate(() => measure.start());
  await page.evaluate(given => { globalThis.trace = JSON.parse(given); }, written);
  return { page, session, problems, loaded, start, close: () => context.close() };
}

const idOf = (name, strict) => `${name}${strict ? '-strict' : ''}`;
const say = text => process.stderr.write(`${text}\n`);
const exact = number => Math.round(number * 1000) / 1000;

/** Every contestant shows the same after every message, in the frame that is measured. Otherwise there is no race. */
async function checkPictures(browser) {
  const seen = {};
  for (const strict of [false, true]) for (const name of strict ? PROFILES.strict.who : NAMES) {
    const id = idOf(name, strict);
    const { page, problems, loaded, close } = await open(browser, id);
    const { pictures, late, records } = await page.evaluate(() => measure.check(trace));
    // Whichever way the updates come, they end the same, also when they are played again without a new drawing.
    for (const way of ['stream', 'burst', 'again']) {
      const end = await page.evaluate(async way => {
        if (way !== 'again') await measure.reset(trace);
        const isReset = JSON.stringify(measure.picture());
        await measure[way](trace, 1);
        return { isReset, picture: measure.picture() };
      }, way);
      if (way !== 'again' && end.isReset !== JSON.stringify(pictures[0])) problems.push(`before "${way}" the surface is not as it was at first`);
      if (JSON.stringify(end.picture) !== JSON.stringify(pictures.at(-1))) problems.push(`"${way}" ends in another picture`);
    }
    // Playwright looks inside shadow roots too.
    for (const address of await page.locator('main img').evaluateAll(images => images.filter(({ naturalWidth }) => !naturalWidth).map(({ src }) => src))) problems.push(`an image without a picture: ${address}`);
    if (late.length) problems.push(`not drawn in its frame: ${late.slice(0, 10)}, ${late.length} in all`);
    await close();
    seen[id] = { pictures, records, problems, loaded };
  }
  const differences = [];
  for (const [id, { pictures, problems }] of Object.entries(seen)) {
    for (const problem of new Set(problems)) differences.push(`${id}: ${problem}`);
    const step = pictures.findIndex((picture, index) => JSON.stringify(picture) !== JSON.stringify(seen.forma.pictures[index]));
    if (step < 0) continue;
    const [mine, theirs] = [seen.forma.pictures[step], pictures[step]];
    const at = [...mine.words].findIndex((letter, index) => letter !== theirs.words[index]);
    differences.push(`${id}: another picture than forma after message ${step}: ${mine.words === theirs.words ? ['controls', 'drawings'].filter(part => `${mine[part]}` !== `${theirs[part]}`).map(part => `${part} ${mine[part]} / ${theirs[part]}`).join(', ') : `"${mine.words.slice(Math.max(0, at - 30), at + 60)}" / "${theirs.words.slice(Math.max(0, at - 30), at + 60)}"`}`);
  }
  if (differences.length) throw new Error(`Not the same picture, so no race:\n  ${differences.join('\n  ')}`);
  return seen;
}

/** What a frame takes on each contestant's page with the surface on it, and no change. From a few fresh pages, in turns. */
async function measureEmpty(browser) {
  const taken = Object.fromEntries(NAMES.map(name => [name, []]));
  for (let turn = 0; turn < EMPTY_PAGES; turn++) for (const name of NAMES) {
    const { page, close } = await open(browser, idOf(name));
    taken[name].push(...await page.evaluate(async () => {
      await measure.first(trace);
      await new Promise(resolve => setTimeout(resolve, 100));
      return measure.empty();
    }));
    await close();
  }
  return Object.fromEntries(NAMES.map(name => [name, describe(taken[name])]));
}

/** One run: a fresh page, and everything that is timed. `pictures` is what the page has to show after each message. */
async function run(browser, name, { strict = false, slowdown }, pictures) {
  const { page, problems, start, close } = await open(browser, idOf(name, strict), slowdown);
  // Time for what comes later by itself, such as pictures, icons, and what is read out to a person.
  const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
  const again = async () => {
    await page.evaluate(() => measure.reset(trace));
    await settle();
  };
  await settle();
  /** The time that one way of sending takes, once what it has drawn by then was looked at. */
  const take = async (way, step) => {
    const { time, picture } = await page.evaluate(async way => ({ time: await measure[way](trace), picture: measure.picture() }), way);
    if (JSON.stringify(picture) !== JSON.stringify(pictures.at(step))) problems.push(`the clock of "${way}" stopped before all was drawn`);
    await settle();
    return time;
  };
  const first = await take('first', 0);
  const each = await take('updates', -1);
  await again();
  const stream = await take('stream', -1);
  await again();
  const burst = await take('burst', -1);
  await close();
  if (problems.length) throw new Error(`${name}: ${problems.join('\n')}`);
  return { start, first, updates: each.reduce((sum, time) => sum + time, 0), stream, burst, each };
}

async function measureMemory(browser, name) {
  const { page, session, close } = await open(browser, idOf(name));
  const used = async () => {
    for (let count = 0; count < 3; count++) await session.send('HeapProfiler.collectGarbage');
    const { usedSize } = await session.send('Runtime.getHeapUsage');
    return { bytes: usedSize, nodes: (await session.send('Memory.getDOMCounters')).nodes };
  };
  await page.evaluate(() => measure.first(trace));
  const before = await used();
  await page.evaluate(times => measure.again(trace, times), MEMORY_ROUNDS);
  const after = await used();
  await close();
  return { opened: before, after: { ...after, updates: MEMORY_ROUNDS * trace.updates.length } };
}

const compressed = code => ({ raw: code.length, gzip: gzipSync(code, { level: 9 }).length, brotli: brotliCompressSync(code, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length });
/** The bytes of files that a page loads, each compressed by itself, as a server sends them. */
function sizeOf(files, names) {
  const sum = part => [...names].filter(name => name.endsWith('.css') === (part === 'style')).map(name => compressed(files.get(name)))
    .reduce((all, one) => ({ raw: all.raw + one.raw, gzip: all.gzip + one.gzip, brotli: all.brotli + one.brotli }), { raw: 0, gzip: 0, brotli: 0 });
  const script = sum('script'), style = sum('style');
  return { script, style, total: { raw: script.raw + style.raw, gzip: script.gzip + style.gzip, brotli: script.brotli + style.brotli } };
}

const describe = samples => ({ median: exact(median(samples)), p95: exact(percentile(samples, 95)), least: exact(Math.min(...samples)), most: exact(Math.max(...samples)) });
const sysctl = name => execFileSync('sysctl', ['-n', name], { encoding: 'utf8' }).trim();
const machine = () => ({
  chip: process.platform === 'darwin' ? sysctl('machdep.cpu.brand_string') : cpus()[0].model, cores: cpus().length, memoryGiB: Math.round(totalmem() / 2 ** 30),
  system: process.platform === 'darwin' ? `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}` : `${process.platform} ${release()}`, node: process.version,
});

async function main() {
  assertBuilt();
  install();
  const plain = {};
  for (const name of NAMES) {
    PAGES.set(idOf(name), await buildPage(name));
    plain[name] = await buildPage(name, { markdown: false });
  }
  for (const name of PROFILES.strict.who) PAGES.set(idOf(name, true), await buildPage(name, { strict: true }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser = await launch();
  const chrome = browser.version();
  try {
    say('The picture, for every contestant after every message');
    const seen = await checkPictures(browser);
    const stops = [0, 40, 80, 120, 160, 200];
    say(stops.map(step => `  message ${step}: ${seen.forma.pictures[step].words.length} letters, ${seen.forma.pictures[step].controls.length} controls, ${seen.forma.pictures[step].drawings.length} images and lines, the same for all`).join('\n'));
    if (options.check) return;

    const samples = {};
    for (const [profile, settings] of Object.entries(PROFILES)) {
      samples[profile] = [];
      for (let round = 0; round < rounds; round++) {
        await browser.close();
        browser = await launch();
        const taken = Object.fromEntries(settings.who.map(name => [name, []]));
        for (let turn = 0; turn < runs; turn++) {
          // Taking turns, and never the same one first.
          for (let place = 0; place < settings.who.length; place++) {
            const name = settings.who[(turn + place) % settings.who.length];
            taken[name].push(await run(browser, name, settings, seen.forma.pictures));
          }
        }
        samples[profile].push(taken);
        say(`${profile}, round ${round + 1} of ${rounds}: ${settings.who.map(name => `${name} ${[...TIMINGS, ...ALSO].map(timing => median(taken[name].map(one => one[timing])).toFixed(1)).join(' ')}`).join(' | ')}`);
      }
    }
    const memory = {};
    for (const name of NAMES) memory[name] = await measureMemory(browser, name);
    const emptyFrame = await measureEmpty(browser);

    const bytes = Object.fromEntries(NAMES.map(name => [name, { ...sizeOf(PAGES.get(name).files, seen[name].loaded), files: [...seen[name].loaded].length, withoutMarkdown: sizeOf(plain[name].files, new Set([...plain[name].scripts, ...plain[name].styles])).total }]));
    const packages = (await measureEntries()).total;
    const timed = profile => samples[profile].map(taken => Object.fromEntries(Object.entries(taken).map(([name, all]) => [name, Object.fromEntries([...TIMINGS, ...ALSO].map(timing => [timing, all.map(one => exact(one[timing]))]))])));
    const forRule = timed('default');
    const kinds = [...new Set(trace.updates.map(({ kind }) => kind))];
    const perKind = (name, valuesOf) => Object.fromEntries(kinds.map(kind => [kind, valuesOf(trace.updates.flatMap((update, index) => (update.kind === kind ? [index] : [])), name)]));

    const result = {
      dry: options.dry,
      ...(options.dry && { note: 'This was a dry run, to see that the harness works. It decides nothing, and its numbers are not to be quoted.' }),
      verdict: verdict({ bytes: { ours: bytes.forma.total.gzip, decider: bytes[DECIDER].total.gzip, packages: packages.gzip }, rounds: forRule.map(taken => ({ ours: taken.forma, decider: taken[DECIDER] })) }),
      commit: git('rev-parse', 'HEAD'), clean: isClean,
      trace: { sha256: digest(written), components: drawn(trace.opening), updates: trace.updates.length },
      chrome, machine: machine(),
      versions: Object.fromEntries(NAMES.map(name => [name, versionsOf(name)])),
      hasStylesheet: CONTESTANTS.forma.styles.length > 0,
      picture: stops.map(step => ({ message: step, letters: seen.forma.pictures[step].words.length, controls: seen.forma.pictures[step].controls.length, drawings: seen.forma.pictures[step].drawings.length })),
      bytes, packages: { ...packages, ceilingGzip: CEILING_GZIP },
      emptyFrame,
      summary: Object.fromEntries(Object.entries(PROFILES).map(([profile, { who }]) => [profile, Object.fromEntries(who.map(name => [name, Object.fromEntries([...TIMINGS, ...ALSO].map(timing => [timing, describe(samples[profile].flatMap(taken => taken[name].map(one => one[timing])))]))]))])),
      updateByKind: Object.fromEntries(NAMES.map(name => [name, perKind(name, places => exact(median(samples.default.flatMap(taken => taken[name].flatMap(({ each }) => places.map(place => each[place]))))))])),
      mutationRecords: Object.fromEntries(NAMES.map(name => [name, { first: seen[name].records[0], updates: seen[name].records.slice(1).reduce((sum, count) => sum + count, 0), medianByKind: perKind(name, places => median(places.map(place => seen[name].records[place + 1]))) }])),
      memory,
      rounds: Object.fromEntries(Object.keys(PROFILES).map(profile => [profile, timed(profile)])),
    };
    // Lists of numbers on one line, so that the file can be read.
    writeFileSync(options.out, `${JSON.stringify(result, null, 2).replace(/\[\s+(-?[\d.]+(?:,\s+-?[\d.]+)*)\s+\]/g, (_, list) => `[${list.replace(/\s+/g, ' ')}]`)}\n`);
    say(JSON.stringify(result.verdict, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}
await main();
