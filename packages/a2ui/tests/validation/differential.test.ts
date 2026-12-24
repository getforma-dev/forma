// @vitest-environment node
// Our verdicts against those of upstream's own validator, which scripts/a2ui-upstream-verdicts.mjs asked and wrote down.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { digestOf, sequences } from '../../../../scripts/a2ui-upstream-verdicts.mjs';
import { rawSchemas } from '../../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';
import { FORMA_VALIDATION, MessageProcessor, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type A2uiReport, type ValidationConfig } from '../../src/engine.js';
import { basicCatalog } from '../conformance/catalogs.js';
import { isFields, type Fields } from '../conformance/suites.js';

const upstream = JSON.parse(readFileSync(resolve(__dirname, '../../../../spec/agent-ui/corpus/validation/upstream-verdicts.json'), 'utf8')) as { messages: number; digest: string; permissive: string; strict: string };
const list = [...sequences()] as { setup: unknown[]; message: Fields }[];
const PRESETS = { forma: FORMA_VALIDATION, permissive: PERMISSIVE_VALIDATION, strict: STRICT_VALIDATION };

interface Verdict { error?: A2uiReport; warned: boolean }
const ours: Record<string, Verdict[]> = {};

function judge({ setup, message }: (typeof list)[number], validationConfig: ValidationConfig): Verdict {
  const processor = new MessageProcessor({ catalogs: [basicCatalog()], validation: PERMISSIVE_VALIDATION });
  processor.processMessages(setup);
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  processor.processMessages(message, { validationConfig });
  const error = reports.find(({ level }) => level === 'error');
  return { ...(error && { error }), warned: reports.length > 0 };
}

beforeAll(() => { for (const [name, config] of Object.entries(PRESETS)) ours[name] = list.map(item => judge(item, config)); }, 120_000);

const componentsOf = (message: Fields): Fields[] => [message.createSurface, message.updateComponents].flatMap(body => (isFields(body) && Array.isArray(body.components) ? body.components.filter(isFields) : []));

/** FORMA-480 reads the older keys without "@" as upstream does. Then no message needs this any more, and the last test says so. */
const hasOlderKey = (message: Fields): boolean => componentsOf(message).some(component => ['catalogId', 'metadata', 'accessibility', 'checks'].some(key => Object.hasOwn(component, key)));

const refuse = rawSchemas() as (definition: string) => (value: unknown) => unknown;
const raw = Object.fromEntries(['AgentToRendererMessage', 'BasicComponent', 'BasicFunctionCall', 'FunctionCall', 'DataBinding'].map(name => [name, refuse(name)])) as Record<string, (value: unknown) => unknown>;
/** Whether the published schemas refuse a message, a component of the catalog, or a call or a binding in one. ajv is the judge, not our tables. */
function breaksTheSchema(message: Fields): boolean {
  const inside = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(inside);
    if (!isFields(value)) return false;
    const call = value['@call'];
    if (Object.hasOwn(value, '@call') && (raw.FunctionCall!(value) || (typeof call === 'string' && Object.hasOwn(basicCatalog().functions, call) && raw.BasicFunctionCall!(value)))) return true;
    if (Object.hasOwn(value, '@path') && !Object.hasOwn(value, '@call') && raw.DataBinding!(value)) return true;
    return Object.entries(value).some(([key, member]) => /^@(?!@|call$|path$|catalogId$|accessibility$|metadata$|checks$)/.test(key) || (key !== '@metadata' && inside(member)));
  };
  return Boolean(raw.AgentToRendererMessage!(message)) || componentsOf(message).some(component => inside(component) || Object.hasOwn(component, '__proto__')
    || (Object.hasOwn(basicCatalog().components, String(component.component)) && Boolean(raw.BasicComponent!(component))));
}

/** Every reason why the answers may differ. Each is a row of PROFILE.md, "Validation, rule by rule", or of the table under it. */
const REASONS: Record<string, (message: Fields, ours: Verdict, strict: Verdict) => boolean> = {
  'An unknown message kind, or an unknown property on a known message': (_, { error, warned }, strict) => error === undefined && warned && strict.error !== undefined,
  'What the published schemas refuse and upstream\'s validator takes': (message, { error }) => error !== undefined && breaksTheSchema(message),
  '`@index` outside a list template': (_, { error }) => error?.message.startsWith('@index function') === true,
  'A binding where the catalog asks for an object of settings': (_, { error }) => error?.message.includes('has a binding where its schema has none: ') === true,
  'A prototype key': (_, { error }) => error?.code === 'DATA_ERROR',
  'The older keys, until FORMA-480': message => hasOlderKey(message),
};

const used = new Set<string>();
/** The messages where upstream said `answer` and we did not, and that no reason explains. */
function unexplained(settings: keyof typeof PRESETS, mode: 'permissive' | 'strict', answer: '.' | 'x', reasons = Object.keys(REASONS)): string[] {
  return list.flatMap(({ message }, index) => {
    const verdict = ours[settings]![index]!;
    if (upstream[mode][index] !== answer || (verdict.error === undefined) === (answer === '.')) return [];
    const reason = reasons.find(name => REASONS[name]!(message, verdict, ours.strict![index]!));
    if (reason !== undefined) used.add(reason);
    return reason === undefined ? [`${JSON.stringify(message)} ${verdict.error?.message ?? ''}`] : [];
  });
}

it('the recorded answers are for these messages', () => {
  expect([list.length, digestOf(list)], 'run node scripts/a2ui-upstream-verdicts.mjs').toEqual([upstream.messages, upstream.digest]);
  for (const mode of ['permissive', 'strict'] as const) {
    expect(upstream[mode]).toHaveLength(list.length);
    expect(upstream[mode].split('x').length - 1, `${mode} refuses many`).toBeGreaterThan(10_000);
    expect(upstream[mode].split('.').length - 1, `${mode} takes many`).toBeGreaterThan(1_000);
  }
});

it("every message upstream's permissive validator refuses, ours refuses", () => {
  // The one exception is the profile's last row, where a newer peer must still work: with these settings the property is ignored, with a warning.
  const allowed = ['An unknown message kind, or an unknown property on a known message', 'The older keys, until FORMA-480'];
  expect(unexplained('permissive', 'permissive', 'x', allowed)).toEqual([]);
  expect(unexplained('forma', 'permissive', 'x', allowed)).toEqual([]);
});

it('every message upstream\'s strict validator refuses, ours refuses with the strict settings, without exception', () => {
  expect(unexplained('strict', 'strict', 'x', [])).toEqual([]);
});

it('every message that we refuse and upstream takes has a reason in the profile', () => {
  expect(unexplained('permissive', 'permissive', '.')).toEqual([]);
  expect(unexplained('strict', 'strict', '.')).toEqual([]);
});

it('every reason is needed', () => {
  expect([...used].sort()).toEqual(Object.keys(REASONS).sort());
});
