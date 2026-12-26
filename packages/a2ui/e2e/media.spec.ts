// Image, Video and AudioPlayer of the Basic Catalog: what is asked for, and what a person sees, hears and keeps.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { heard, serve } from './support/basic.js';
import { at, CDN, data, draw, expect, HERE, send, test, type Body } from './support/page.js';
declare const rig: Rig;

test.use({ media: `${HERE} ${CDN}` });

const state = (page: Page, id: string): Promise<string | null> => page.locator(`[data-a2ui-id=${id}]`).getAttribute('data-state');
const column = (...parts: Body[]): Body[] => [{ id: 'root', component: 'Column', children: parts.map(({ id }) => id) }, ...parts];
/** Of the one player on the page: whether it plays, how far it is, and what it plays. */
const player = (page: Page): Promise<{ playing: boolean; time: number; file: string }> => page.locator('audio, video').evaluate(element => {
  const media = element as HTMLMediaElement;
  return { playing: !media.paused, time: media.currentTime, file: media.currentSrc };
});
const play = async (page: Page): Promise<void> => {
  await page.locator('audio, video').evaluate(element => (element as HTMLMediaElement).play());
  // On a machine with much else to do Firefox has taken more than the usual five seconds to begin.
  await expect.poll(async () => (await player(page)).time, { timeout: 15_000 }).toBeGreaterThan(0.2);
};

for (const component of ['Video', 'AudioPlayer']) test.describe(component, () => {
  test('goes on where it is when something else about it changes, and stops for another film or sound, which waits for the person', async ({ page }) => {
    await serve(page);
    await draw(page, column({ id: 'p', component, url: at('/url'), ...(component === 'Video' ? { posterUrl: at('/more') } : { description: at('/more') }) }), { url: 'a.wav', more: 'one' });
    await play(page);
    const { time } = await player(page);
    // The same address, written again by the agent, and another setting.
    await data(page, '/url', 'a.wav');
    await data(page, '/more', 'two');
    await send(page, { id: 'p', component, url: at('/url') });
    expect(await player(page)).toMatchObject({ playing: true, file: `${HERE}/a.wav` });
    expect((await player(page)).time).toBeGreaterThanOrEqual(time);
    await data(page, '/url', `${CDN}/b.wav`);
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await page.waitForTimeout(300);
    expect(await player(page)).toEqual({ playing: false, time: 0, file: `${CDN}/b.wav` });
  });

  test('falls silent when its address is taken away or is no longer allowed', async ({ page }) => {
    const { asked } = await serve(page);
    for (const next of [null, 'https://evil.example/a.wav']) {
      await draw(page, column({ id: 'p', component, url: at('/url') }), { url: 'a.wav' });
      await play(page);
      await data(page, '/url', next);
      expect(await state(page, 'p')).toBe('absent');
      expect(await page.locator('audio, video').evaluate(element => { const { paused, networkState } = element as HTMLMediaElement; return [paused, networkState, element.hasAttribute('src')]; })).toEqual([true, 0, false]);
      await page.evaluate(() => { globalThis.stage.view.dispose(); });
    }
    expect(asked.filter(each => each.includes('evil'))).toEqual([]);
  });

  test('never starts by itself', async ({ page }) => {
    await serve(page);
    await draw(page, column({ id: 'p', component, url: 'a.wav' }));
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await page.waitForTimeout(300);
    expect(await player(page)).toEqual({ playing: false, time: 0, file: `${HERE}/a.wav` });
    expect(await page.locator('audio, video').evaluate(element => element.getAttributeNames().sort())).not.toContain('autoplay');
  });

  test('says when there is nothing to play, and takes it back when there is', async ({ page }) => {
    const files = await serve(page);
    const sentence = page.getByRole('status').filter({ hasText: 'is not available.' });
    await draw(page, column({ id: 'p', component, url: at('/url') }), { url: 'slow.wav' });
    expect(await state(page, 'p')).toBe('loading');
    await expect(sentence).toBeHidden();
    files.release();
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await expect(sentence).toBeHidden();
    for (const [url, word] of [['bad.wav', 'failed'], ['a.wav', 'ready'], ['javascript:alert(1)', 'absent'], ['b.wav', 'ready']] as const) {
      await data(page, '/url', url);
      await expect.poll(() => state(page, 'p')).toBe(word);
      expect(await page.locator('.a2ui-media-notice > span').isVisible(), url).toBe(word !== 'ready');
    }
  });

  test('is played and stopped from the keyboard', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', "the keys of a player are the browser's own: in WebKit Space on the player does nothing, and its parts are reached with a reader's keys");
    await serve(page);
    await draw(page, column({ id: 'p', component, url: 'a.wav' }));
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await page.keyboard.press('Tab');
    await expect(page.locator('audio, video')).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await player(page)).playing).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(async () => (await player(page)).playing).toBe(false);
  });
});

test('a player has the description beside it, and as its name', async ({ page }) => {
  await serve(page);
  await draw(page, column({ id: 'p', component: 'AudioPlayer', url: 'a.wav', description: at('/title') }), { title: 'Episode 1' });
  await expect(page.getByText('Episode 1')).toBeVisible();
  await expect.poll(() => heard(page)).toContain('Audio: Episode 1');
  await data(page, '/title', 'Episode 2');
  await expect.poll(() => heard(page)).toContain('Audio: Episode 2');
});

test.describe('Image', () => {
  test('is the same element with another picture, and says at each moment whether the picture is there', async ({ page }) => {
    const files = await serve(page);
    await draw(page, column({ id: 'p', component: 'Image', url: at('/url'), description: at('/words') }), { url: 'a.svg', words: 'A cat' });
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await page.evaluate(() => { document.querySelector('img')!.id = 'mark'; });
    await data(page, '/url', 'slow.svg');
    expect(await state(page, 'p')).toBe('loading');
    // The words are right before the picture is.
    await data(page, '/words', 'A dog');
    await expect(page.getByRole('img', { name: 'A dog' })).toHaveId('mark');
    files.release();
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await data(page, '/url', 'bad.svg');
    await expect.poll(() => state(page, 'p')).toBe('failed');
    // Back to one that the browser still has.
    await data(page, '/url', 'a.svg');
    await expect.poll(() => state(page, 'p')).toBe('ready');
    await expect(page.locator('#mark')).toHaveCount(1);
  });

  test('has its description in its place where there is no picture, for the eye and for a screen reader', async ({ page }) => {
    await serve(page);
    const urls = { bad: 'bad.svg', refused: 'https://evil.example/a.svg', missing: at('/nothing') };
    const names = Object.keys(urls);
    await draw(page, column(...Object.entries(urls).map(([id, url]) => ({ id, component: 'Image', url, description: `Words for ${id}` }))));
    await expect.poll(() => Promise.all(names.map(id => state(page, id)))).toEqual(['failed', 'absent', 'absent']);
    expect(await heard(page)).toEqual(names.map(id => `image: Words for ${id}`));
    // Wide enough for the words to be read. A sign for a broken picture alone is 16 points.
    for (const id of names) expect((await page.locator(`[data-a2ui-id=${id}]`).boundingBox())!.width, id).toBeGreaterThan(80);
  });

  test('without a description is passed over by a screen reader, and its address is never read out', async ({ page }) => {
    await serve(page);
    await draw(page, column({ id: 'p', component: 'Image', url: 'a.svg' }, { id: 'q', component: 'Image', url: 'bad.svg' }, { id: 't', component: 'Text', text: 'After' }));
    await expect.poll(() => state(page, 'q')).toBe('failed');
    expect(await heard(page)).toEqual(['StaticText: After']);
  });

  test('knows of a picture that was there before the page took over what the server drew', async ({ page }) => {
    await serve(page);
    for (const [url, word] of [['a.svg', 'ready'], ['bad.svg', 'failed']]) {
      const seen = await page.evaluate(async url => {
        const { adopt, basicCatalog, draw, serve } = rig;
        const set = draw({ catalogId: basicCatalog.id, components: [{ id: 'root', component: 'Image', url, description: 'W' }] });
        const served = serve(set.view, () => undefined);
        const image = served.querySelector('img')!;
        set.view.dispose();
        image.removeAttribute('data-state');
        image.alt = '';
        set.host.append(served);
        await image.decode().catch(() => {});
        const { done, dispose } = adopt(set.surface, served);
        done();
        const result = [image.isConnected, image.dataset.state, image.alt, rig.errors];
        dispose();
        served.remove();
        return result;
      }, url!);
      expect(seen).toEqual([true, word, 'W', []]);
    }
  });
});

test('nothing is asked for but what the page allows, in whatever way an address is written', async ({ page, problems }) => {
  const { asked } = await serve(page);
  const evil = [
    'https://evil.example/1', '//evil.example/2', '/\\evil.example/3', 'HTTPS://EVIL.example/4', ' https://evil.example/5', 'https:evil.example/6', 'https:\t//evil.example/7', `${CDN}@evil.example/8`,
    `${CDN}.evil.example/9`, `${CDN}:8443/10`, 'http://cdn.example/11', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', 'blob:https://page.test/12', 'javascript:alert(1)', 'https://\u200bevil.example/13',
  ];
  const parts = (url: unknown, name: string): Body[] => [
    { id: `i${name}`, component: 'Image', url }, { id: `v${name}`, component: 'Video', url, posterUrl: url }, { id: `a${name}`, component: 'AudioPlayer', url },
    { id: `s${name}`, component: 'Icon', name: { svgPath: url } }, { id: `t${name}`, component: 'Text', text: `![x](${String(url)}) <img src="${String(url)}">` },
  ];
  await draw(page, column(...evil.flatMap((url, index) => parts(url, String(index))), ...parts(at('/now'), 'now')), { now: 'ok.svg' }, 'replaced');
  for (const url of evil) await data(page, '/now', url);
  await data(page, '/now', `${CDN}/ok.svg`);
  await expect.poll(() => new Set(asked.filter(each => each.startsWith(CDN)))).toEqual(new Set([`${CDN}/ok.svg`]));
  await page.waitForTimeout(200);
  expect(new Set(asked)).toEqual(new Set([`${HERE}/ok.svg`, `${CDN}/ok.svg`]));
  expect(problems).toEqual([]);
});

test('in Firefox and WebKit a film that is not there is no problem of the page, and in every engine that says so a stylesheet or a picture is one', async ({ page, browserName, problems }) => {
  const add = (name: 'link' | 'img' | 'video', more: object): Promise<unknown> => page.evaluate(([name, more]) => new Promise(done => {
    const element = Object.assign(document.createElement(name), more);
    element.addEventListener('error', done, { once: true });
    document.body.append(element);
  }).then(() => undefined), [name, more] as const);
  // The film is first, so its line has arrived with those of the other two. Firefox tells a test nothing of those.
  await add('video', { src: '/gone.mp4' });
  await add('link', { rel: 'stylesheet', href: '/gone.css' });
  await add('img', { src: '/gone.png' });
  const lines = { chromium: 3, firefox: 0, webkit: 2 }[browserName];
  await expect.poll(() => problems.length).toBe(lines);
  expect(problems.splice(0)).toEqual(Array(lines).fill('console: Failed to load resource: the server responded with a status of 404 (Not Found)'));
});
