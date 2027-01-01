import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressToOpen, isMediaAddress } from '../../src/engine/address.js';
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
  'https://exam\u034fple.com', 'https://example.com\ufe0f', 'https://ex\u115fa.com', 'https://ex\u3164ample.com', 'mailto:a\u034f@b.example', 'mailto:a@b\u3164.example',
];
const RELATIVE = ['/account', 'account', './a', '../a', '?page=2', '#top', 'images/a:b.png', '1:2'];
const COMPLETE = ['https://example.com', 'http://example.com/a?b=c#d', 'HTTPS://EXAMPLE.COM/', 'https://example.com:8443/', 'https://[::1]/', 'https://example.com/@ada', 'https://example.com?mail=a@b.c', 'https://例え.jp/道'];

const file = (path: string): string => readFileSync(resolve(import.meta.dirname, '../../../..', path), 'utf8');
/** Also what the evaluation of generated surfaces takes for a press that works: crates/forma-a2ui/tests/agent_evals.rs. */
const SHARED = JSON.parse(file('evals/agent-ui/addresses.json')) as { asWritten: string[]; writtenAnew: Record<string, string>; refused: string[] };

describe('an address', () => {
  it.each([...REFUSED, ...RELATIVE, ...SHARED.refused])('openUrl refuses %s', address => {
    const failure = press(address);
    expect(failure).toBe('EXPRESSION_ERROR: openUrl opens only a complete http or https address, mailto: with subject and body, or tel: with digits.');
    expect(open).not.toHaveBeenCalled();
  });

  it.each([...COMPLETE, ...SHARED.asWritten].map(address => [address, address]).concat(Object.entries(SHARED.writtenAnew)))('openUrl opens %s as %s in a window that has no handle on the page', (address, opened) => {
    expect(press(address)).toBe('it did not fail');
    expect(open.mock.calls).toEqual([[opened, '_blank', 'noopener,noreferrer']]);
  });

  it('of an e-mail is written as the guide on security says: the example there opens, and not with its two signs bare', () => {
    const guide = file('docs/agent-ui/security.md');
    const [, example = ''] = /`(mailto:[^`]+)`/.exec(guide) ?? [];
    expect(guide.replaceAll(/\s+/g, ' ')).toContain(`a percent sign in both as \`%25\` and an \`&\` as \`%26\`, as in \`${example}\``);
    const opened = addressToOpen(example) ?? '';
    expect(new URL(opened).searchParams.get('subject')).toBe('50% off for Tom & Ann');
    for (const [written, sign] of [['%25', '%'], ['%26', '&']] as const) {
      expect(example).toContain(written);
      expect(addressToOpen(example.replace(written, sign)), sign).toBeUndefined();
    }
    // Before two digits a bare percent sign is an escape: the text then says something else.
    expect(addressToOpen('mailto:?subject=5%20')).toBe('mailto:?subject=5%20');
  });

  it('of an e-mail is written anew: whatever stands in it, only letters, digits and a few signs are opened, and the text is the same', () => {
    const signs = [...Array.from({ length: 256 }, (_, code) => String.fromCharCode(code)), '\u2028', '\u02bc', '\uff07', '\u017f', '\u212a', '\ud83d\ude00', '\ud83d', '\ude00', '\ufeff'];
    const opened: Record<string, string[]> = { recipient: [], host: [], subject: [], body: [] };
    for (const sign of signs) {
      const escaped = sign.isWellFormed() ? encodeURIComponent(sign) : '%ED%A0%BD';
      for (const [part, start, end] of [['recipient', 'mailto:a', '@b.example'], ['host', 'mailto:a@b', '.example'], ['subject', 'mailto:?subject=x', 'y'], ['body', 'mailto:a@b.example?body=x', 'y']] as const) {
        for (const given of new Set([sign, escaped])) {
          const mail = addressToOpen(start + given + end);
          if (mail === undefined) continue;
          opened[part]?.push(given);
          expect(mail).toMatch(/^mailto:[\p{L}\p{M}\p{Nd}._+@-]*(\?(subject|body)=([A-Za-z0-9_*.-]|%[0-9A-F]{2})*)?$/u);
          if (part === 'subject' || part === 'body') expect(decodeURIComponent(mail.slice(mail.indexOf('=') + 1))).toBe(`x${sign}y`);
        }
      }
    }
    const plain = (part: string): string => (opened[part] ?? []).filter(sign => /^[\0-\x7f]$/.test(sign)).join('');
    const word = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
    expect(plain('recipient')).toBe(`+-.${word}`);
    expect(plain('host')).toBe(`-.${word.replace('_', '')}`);
    // All that can be typed, but `%`, which begins an escape, and `&`, which begins a field.
    const typed = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).join('').replace(/[%&]/g, '');
    expect(plain('subject')).toBe(typed);
    expect(plain('body')).toBe(`\n\r${typed}`);
    // Encoded, those two are a text as any other, and a control character is still none.
    expect(['%25', '%26', '%0A', '%0D', '%00', '%01', '%7F'].filter(sign => opened.subject?.includes(sign))).toEqual(['%25', '%26']);
    expect(['%25', '%26', '%0A', '%0D', '%00', '%01', '%7F'].filter(sign => opened.body?.includes(sign))).toEqual(['%25', '%26', '%0A', '%0D']);
    expect(opened.recipient?.filter(sign => sign.startsWith('%'))).toEqual([]);
  });

  it('for media may also be a relative path, and nothing else that openUrl refuses', () => {
    const forMedia = (addresses: unknown[]): unknown[] => addresses.filter(isMediaAddress);
    expect(forMedia([...RELATIVE, ...COMPLETE])).toEqual([...RELATIVE, ...COMPLETE]);
    expect(forMedia(REFUSED)).toEqual([]);
    expect(forMedia([...Object.keys(SHARED.writtenAnew), ...SHARED.asWritten.filter(address => /^tel:/i.test(address))])).toEqual([]);
    expect(forMedia(['mailto:a@b.example?attach=/etc/passwd', 'tel:*21*123%23', 'tel:*%2306%23'])).toEqual([]);
    expect(forMedia([null, undefined, 7, {}, ['https://example.com']])).toEqual([]);
  });

  it("gets upstream's answer in each case of navigation", () => {
    type Step = { url: string; context: 'navigation' | 'media' | 'embed'; expect: string | null };
    const suite = parse(file('spec/vendor/a2ui/upstream/conformance/core/url_security_policy.yaml')) as { name: string; steps: Step[] }[];
    const steps = suite.find(({ name }) => name === 'baseline_navigation_schemes')?.steps ?? [];
    // The third context, a frame of another page, is in nothing that we draw.
    const ours = steps.flatMap(({ url, context, expect }) => (context === 'embed' ? [] : [{ url, context, expect }]));
    expect(ours).toHaveLength(8);
    expect(ours.map(({ url, context }) => ({ url, context, expect: (context === 'media' ? (isMediaAddress(url) ? url : null) : (addressToOpen(url) ?? null)) }))).toEqual(ours);
  });

  it.each([
    ['tel:', '1', '*'], ['tel:', '-', ''], ['tel:+', '(', '#'], ['tel:', '1-', '%'], ['mailto:', 'a', ''], ['mailto:', 'a@b,', ''], ['mailto:a@', 'b', '@'], ['mailto:', '\u0301', '@'], ['mailto:?', '&', ''],
    ['mailto:?', 'subject=&', ''], ['mailto:?body=', "'", '%'], ['mailto:?body=', '%41', '%4'], ['mailto:?body=', '%F0%9F%98%80', '%F0'], ['mailto:?body=', '\n', '\0'], ['mailto:?subject=', ' ', '%0a'], ['mailto:?body=', 'subject=', '&cc'], ['mailto:?subject=', 'body=', '&subject'],
    ['mailto:?subject=', 'a', '&cc'], ['mailto:?subject=', 'a', '&b&c'], ['mailto:?subject=x', '&a', ''], ['mailto:?', 'a&', ''], ['mailto:?subject&', 'a', ''], ['https://', 'a', '@b'], ['https://a/', 'a', ' '],
  ])('that almost fits is refused in linear time: %s%s…%s', (start, middle, end) => {
    // The short one first: a pattern that is not linear fails on it in seconds, and would take an hour for the long one.
    for (const length of [50_000, 1_000_000]) {
      const address = start + middle.repeat(length / middle.length) + end;
      const begun = performance.now();
      expect(addressToOpen(address)).toBeUndefined();
      expect(performance.now() - begun).toBeLessThan(500);
    }
  });

  it.each([
    ['tel:', '1', ''], ['mailto:', 'a', '@b.example'], ['mailto:a@b.example', ',a@b.example', ''], ['mailto:?subject=', 'a', ''], ['mailto:?subject=x&body=', 'a ', ''], ['mailto:?body=', 'a=', '&subject'], ['mailto:?', '&', 'body=x'], ['https://a/', 'a', ''],
  ])('that fits is opened in linear time: %s%s…%s', (start, middle, end) => {
    for (const length of [50_000, 1_000_000]) {
      const address = start + middle.repeat(length / middle.length) + end;
      const begun = performance.now();
      expect(addressToOpen(address)).toBeDefined();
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
  // Of a call as of any other, and of an e-mail as it will be opened.
  for (const [address, opened] of [['tel:+123', 'tel:+123'], ['MAILTO:Ada@example.com?Subject=Hello, Ada', 'MAILTO:Ada@example.com?subject=Hello%2C%20Ada']]) {
    expect(press(address, { onOpenUrl: onOpenUrl(false) })).toBe('EXPRESSION_ERROR: openUrl was refused by the application.');
    expect(asked.at(-1)).toBe(opened);
    expect(press(address, { onOpenUrl: onOpenUrl(true) })).toBe('it did not fail');
    expect([asked.at(-1), open.mock.lastCall?.[0]]).toEqual([opened, opened]);
  }
  expect(open).toHaveBeenCalledTimes(3);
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
