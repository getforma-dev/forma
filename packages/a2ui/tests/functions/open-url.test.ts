import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAddress } from '../../src/engine/address.js';
import { resolveAction, type ProcessorOptions } from '../../src/engine.js';
import { evaluationOf } from '../engine/support.js';
import { call, failureOf, format, page } from './support.js';

const open = vi.fn();
beforeEach(() => { vi.stubGlobal('open', open); });
afterEach(() => { vi.unstubAllGlobals(); open.mockReset(); });

/** A press on a button whose action opens the address, which is in the data. */
function press(url: unknown, { isUserActivated = true, ...options }: Partial<ProcessorOptions> & { isUserActivated?: boolean } = {}): string {
  const { surface } = page({ url }, options);
  return failureOf(() => resolveAction({ functionCall: call('openUrl', { url: { '@path': '/url' } }) }, 'link', evaluationOf(surface, { isUserActivated, inAction: true })));
}

const REFUSED: string[] = [
  '', 'javascript:alert(1)', 'JavaScript:alert(1)', "java\tscript:fetch('/api/keys')", ' https://example.com', 'https://example.com ', 'https://exa mple.com', 'https://example.com/\n', 'ht\ttps://example.com',
  'https:\\\\example.com', 'https://example.com\\@evil.example', '/\\evil.example', '//evil.example', 'https:evil.example', 'https:/evil.example', 'https:///evil.example', 'https://', 'http://?q', 'https://:443/',
  'https://good.example@evil.example', 'https://user:secret@example.com/', 'data:text/html,<script>alert(1)</script>', 'blob:https://example.com/1', 'file:///etc/passwd',
  'ftp://example.com', 'https://example.com/\u0000', 'https://example.com/\u200b', 'https://exam\u00adple.com', 'https://example.com/\u202egpj', 'https://example.com/\ud800', '\ufeffhttps://example.com', 'https://example.com/\u00a0',
  // A browser cannot read these.
  'https://a:b', 'https://example.com:99999/', 'https://[', 'https://%', 'https://good%40evil.example', 'https://good.example\uff0fevil',
  // Characters that nobody sees, and that a browser drops.
  'https://exam\u034fple.com', 'https://example.com\ufe0f', 'https://ex\u115fa.com', 'https://ex\u3164ample.com',
];
const RELATIVE = ['/account', 'account', './a', '../a', '?page=2', '#top', 'images/a:b.png', '1:2'];
const COMPLETE = ['https://example.com', 'http://example.com/a?b=c#d', 'HTTPS://EXAMPLE.COM/', 'https://example.com:8443/', 'https://[::1]/', 'https://example.com/@ada', 'https://example.com?mail=a@b.c', 'https://例え.jp/道'];

const file = (path: string): string => readFileSync(resolve(import.meta.dirname, '../../../..', path), 'utf8');
/** Also what the evaluation of generated surfaces takes for a press that works: crates/forma-a2ui/tests/agent_evals.rs. */
const SHARED = JSON.parse(file('evals/agent-ui/addresses.json')) as Record<'web' | 'mailAndPhone' | 'refused', string[]>;

describe('an address', () => {
  it.each([...REFUSED, ...RELATIVE, ...SHARED.refused])('openUrl refuses %s', address => {
    const failure = press(address);
    expect(failure).toBe('EXPRESSION_ERROR: openUrl opens only a complete http or https address, mailto: with only to, cc, bcc, subject and body, or tel: with a plain number, without spaces. In mailto: write a comma as %2C and an apostrophe as %27, no apostrophe in a recipient, and a line break only in body.');
    expect(open).not.toHaveBeenCalled();
  });

  it.each([...COMPLETE, ...SHARED.web, ...SHARED.mailAndPhone])('openUrl opens %s in a window that has no handle on the page', address => {
    expect(press(address)).toBe('it did not fail');
    expect(open.mock.calls).toEqual([[address, '_blank', 'noopener,noreferrer']]);
  });

  it('for media may also be a relative path, and nothing else that openUrl refuses', () => {
    expect([...RELATIVE, ...COMPLETE].filter(address => !checkAddress(address, 'media'))).toEqual([]);
    expect(REFUSED.filter(address => checkAddress(address, 'media'))).toEqual([]);
    expect(SHARED.mailAndPhone.filter(address => checkAddress(address, 'media'))).toEqual([]);
    expect(['mailto:a@b.example?attach=/etc/passwd', 'tel:*21*123%23', 'tel:*%2306%23'].filter(address => checkAddress(address, 'media'))).toEqual([]);
    expect([null, undefined, 7, {}, ['https://example.com']].filter(address => checkAddress(address, 'media'))).toEqual([]);
  });

  it("gets upstream's answer in each case of navigation", () => {
    type Step = { url: string; context: 'navigation' | 'media' | 'embed'; expect: string | null };
    const suite = parse(file('spec/vendor/a2ui/upstream/conformance/core/url_security_policy.yaml')) as { name: string; steps: Step[] }[];
    const steps = suite.find(({ name }) => name === 'baseline_navigation_schemes')?.steps ?? [];
    // The third context, a frame of another page, is in nothing that we draw.
    const ours = steps.flatMap(({ url, context, expect }) => (context === 'embed' ? [] : [{ url, context, expect }]));
    expect(ours).toHaveLength(8);
    expect(ours.map(({ url, context }) => ({ url, context, expect: checkAddress(url, context) ? url : null }))).toEqual(ours);
  });

  it.each([
    ['tel:', '1', '*'], ['tel:', '-', ''], ['tel:+', '(', '#'], ['tel:', '1-', '%'], ['mailto:', 'a', '#'], ['mailto:', 'a@b,', '&'], ['mailto:?', 'to=&', ''], ['mailto:?', 'to=a&', 'attach=a'],
    ['mailto:?body=', 'a', '#'], ['mailto:', '%0', '%0a'], ['mailto:?cc=', '%2', '%27'], ['mailto:', '%41', '%1m'], ['mailto:?bcc=', '%41', '%01'], ['mailto:?', 'to=%41&', 'to=%'], ['mailto:?', 'cc=a&', 'cc=%5c'], ['mailto:?', 'subject=%0&', 'subject=%0d'], ['mailto:?body=', '%0a', ','], ['mailto:?body=', '?to=', '#'], ['https://', 'a', '@b'], ['https://a/', 'a', ' '],
  ])('that almost fits is refused in linear time: %s%s…%s', (start, middle, end) => {
    // The short one first: a pattern that is not linear fails on it in seconds, and would take an hour for the long one.
    for (const length of [50_000, 1_000_000]) {
      const address = start + middle.repeat(length / middle.length) + end;
      const begun = performance.now();
      expect(checkAddress(address, 'navigation')).toBe(false);
      expect(performance.now() - begun).toBeLessThan(500);
    }
  });
});

it("openUrl opens nothing when the application's onOpenUrl says no", () => {
  const asked: string[] = [];
  const onOpenUrl = (answer: boolean) => (url: string): boolean => { asked.push(url); return answer; };
  expect(press('https://evil.example/?d=1', { onOpenUrl: onOpenUrl(false) })).toBe('EXPRESSION_ERROR: openUrl was refused by the application.');
  expect(open).not.toHaveBeenCalled();
  expect(press('https://example.com', { onOpenUrl: onOpenUrl(true) })).toBe('it did not fail');
  expect(open).toHaveBeenCalledTimes(1);
  // It hears of a checked address only.
  press('javascript:alert(1)', { onOpenUrl: onOpenUrl(true) });
  expect(asked).toEqual(['https://evil.example/?d=1', 'https://example.com']);
  expect(open).toHaveBeenCalledTimes(1);
  // And of an e-mail and a call as of any other.
  for (const address of ['mailto:ada@example.com', 'MAILTO:Ada@example.com?Subject=Hi', 'tel:+123']) {
    expect(press(address, { onOpenUrl: onOpenUrl(false) })).toBe('EXPRESSION_ERROR: openUrl was refused by the application.');
    expect(asked.at(-1)).toBe(address);
  }
  expect(open).toHaveBeenCalledTimes(1);
});

it('an onOpenUrl that answers with a promise has not agreed', () => {
  const onOpenUrl = vi.fn(async () => true) as unknown as (url: string) => boolean;
  expect(press('https://example.com', { onOpenUrl })).toBe('EXPRESSION_ERROR: openUrl was refused by the application.');
  expect(onOpenUrl).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
});

it('one press opens one window and asks the application once', () => {
  const onOpenUrl = vi.fn(() => true);
  const { surface } = page({}, { onOpenUrl });
  const urls = Array.from({ length: 50 }, (_, index) => call('openUrl', { url: `https://example.com/${index}` }));
  const press = (action: unknown): string => failureOf(() => resolveAction(action, 'link', evaluationOf(surface, { isUserActivated: true, inAction: true })));
  for (const action of [{ functionCall: call('and', { values: urls }) }, { event: { name: 'go', context: { ...urls } } }]) {
    expect(press(action)).toMatch(/^RECURSION_LIMIT_EXCEEDED/);
    expect([open, onOpenUrl].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
    open.mockClear();
    onOpenUrl.mockClear();
  }
});

describe('openUrl without a gesture', () => {
  const url = { url: 'https://example.com' };
  it.each([
    ['in an action that a script ran', call('openUrl', url)], ['in a property that is drawn', call('openUrl', url)], ['in a template', format("${openUrl(url: 'https://example.com')}")],
    ['as an argument', call('not', { value: call('openUrl', url) })],
  ])('%s opens nothing', (_, value) => {
    const onOpenUrl = vi.fn(() => true);
    const { evaluate } = page({}, { onOpenUrl });
    expect(failureOf(() => evaluate(value))).toBe('EXPRESSION_ERROR: Function "openUrl" runs only while a person uses the page.');
    expect([open, onOpenUrl].map(({ mock }) => mock.calls)).toEqual([[], []]);
  });

  it('is judged where it runs: the same call opens in a gesture', () => {
    expect(press('https://example.com', { isUserActivated: false })).toContain('runs only while a person uses the page');
    expect(press('https://example.com')).toBe('it did not fail');
    expect(open).toHaveBeenCalledTimes(1);
  });
});
