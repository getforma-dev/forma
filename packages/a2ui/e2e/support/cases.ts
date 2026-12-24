// What runs an upstream case on a page, by the case's action. A ticket that builds a feature adds here what its cases need.
import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import { isFields, LABELS, onlyKeys, type Case, type Fields } from '../../tests/conformance/suites.js';
import type { ConformancePage, Outcome, Outline, Setup } from '../pages/conformance.js';
import { audit, toldOf } from './accessibility.js';
import { open } from './page.js';
declare const conformance: ConformancePage;

/** Where the pictures, the sound and the film of the cases are. */
const MEDIA = 'https://example.com';

type Driver = (page: Page, testCase: Case, rules?: Rules) => Promise<void>;

/**
 * Still without a driver: the whole conversations of `e2e/` (FORMA-498). Their cases fail, and are pending.
 */
export const DRIVERS: Readonly<Record<string, Driver>> = { render_surface: renderSurface, validate: validateDrawn, render_markdown: renderMarkdown, accessibility_check: checkAccessibility };

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const createdIn = (messages: unknown): Fields[] => [messages].flat().flatMap(message => (isFields(message) && isFields(message.createSurface) ? [message.createSurface] : []));

/** Opens a page with the catalogs of the case. An id that nobody declares stands for the Basic Catalog. */
async function start(page: Page, problems: string[], testCase: Case, messages: unknown[], rules: Rules | undefined, rich = false): Promise<void> {
  const documents = list(testCase.catalogs).filter(isFields);
  const named = messages.flatMap(createdIn).flatMap(({ catalogId }) => (typeof catalogId === 'string' ? [catalogId] : []));
  const basic = [...new Set(named)].filter(id => !documents.some(({ catalogId }) => catalogId === id));
  await open(page, 'conformance.ts', problems, 'production', MEDIA);
  await page.evaluate((setup: Setup) => { conformance.current = conformance.start(setup); }, { basic, documents, rules, mediaOrigins: [MEDIA], rich });
}

/** Does something on the page, and says what came of it. */
async function step(page: Page, surfaceId: string, addresses: string[], act: () => Promise<void>): Promise<Outcome> {
  await page.evaluate(([surfaceId, addresses]) => conformance.current!.mark(surfaceId, addresses), [surfaceId, addresses] as const);
  await act();
  // What goes wrong while a surface is drawn is reported when the drawing is done, which it is by now.
  return page.evaluate(surfaceId => conformance.current!.outcome(surfaceId), surfaceId);
}

// ---- render_surface

const STEP_KEYS = ['op', 'messages', 'targetNode', 'userActivation', 'inputValue', 'expectViewTree', 'expectDataModel', 'expectSameViewIdentity', 'expectNewViewIdentity', 'expectDisposedNodes',
  'expectActiveSubscriptions', 'expectSurfaceRemoved', 'expectErrors', 'expectActions', 'expectOutbound', 'expectThemeAbsent', 'expectAccessibilityTree'];

async function renderSurface(page: Page, testCase: Case, rules?: Rules): Promise<void> {
  onlyKeys(testCase, [...LABELS, 'catalogPaths', 'catalogs', 'strictMode', 'steps'], 'the case');
  assert.deepEqual(list(testCase.catalogPaths), ['catalogs/basic/v1/catalog.json'], 'a case draws with the Basic Catalog');
  const steps = testCase.steps as Fields[];
  const problems: string[] = [];
  await start(page, problems, testCase, steps.map(({ messages }) => messages), rules);
  const surfaces = steps.flatMap(({ messages }) => createdIn(messages));
  assert.equal(surfaces.length, 1, 'a case is about one surface');
  const surfaceId = String(surfaces[0]?.surfaceId);

  for (const [index, expected] of steps.entries()) {
    const where = `step ${index} (${String(expected.op)})`;
    onlyKeys(expected, STEP_KEYS, where);
    const [same, fresh] = [expected.expectSameViewIdentity, expected.expectNewViewIdentity].map(addresses => list(addresses).map(String)) as [string[], string[]];
    const outcome = await step(page, surfaceId, [...same, ...fresh], () => perform(page, surfaceId, expected, where));

    if (expected.expectViewTree !== undefined) assertView(expected.expectViewTree, outcome.views[surfaceId], undefined, `${where}: root`);
    if (expected.expectDataModel !== undefined) assert.deepEqual(outcome.data[surfaceId], expected.expectDataModel, `${where}: the data`);
    for (const address of same) assert.equal(outcome.identity[address]?.same, true, `${where}: ${address} is not the element from before the step`);
    for (const address of fresh) assert.deepEqual(outcome.identity[address], { present: true, same: false }, `${where}: ${address} must be a new element`);
    if (expected.expectDisposedNodes !== undefined) assert.deepEqual(outcome.released, expected.expectDisposedNodes, `${where}: the instances that left`);
    if (expected.expectSurfaceRemoved !== undefined) assert.deepEqual([outcome.data[surfaceId], outcome.hostNodes], [undefined, 0], `${where}: the surface and its frame are gone`);
    if (expected.expectActiveSubscriptions !== undefined) {
      assert.equal(outcome.subscriptions, expected.expectActiveSubscriptions, `${where}: live subscriptions`);
      // The data of a deleted surface counts none, whatever its view did. So it is also counted when the view was told.
      if (!(surfaceId in outcome.data)) assert.equal(outcome.heldAtDeletion[surfaceId], expected.expectActiveSubscriptions, `${where}: subscriptions the view still held`);
    }
    if (expected.expectAccessibilityTree !== undefined) await assertTold(page, expected.expectAccessibilityTree, where);
    if (expected.expectThemeAbsent !== undefined) assert.deepEqual(outcome.themed, [], `${where}: no surface has a theme`);
    if (expected.expectActions !== undefined) assertMembers(expected.expectActions, outcome.actions, `${where}: actions`);
    // A warning is for the page alone, and no case speaks of one.
    const errors = outcome.reports.filter(({ level }) => level === 'error');
    if (expected.expectErrors !== undefined) assertMembers(expected.expectErrors, errors, `${where}: errors`);
    if (expected.expectOutbound !== undefined) assertSent(expected.expectOutbound, outcome.outbound, `${where}: outbound`);
    // What a step does not expect must not happen.
    else assert.deepEqual([expected.expectErrors === undefined ? errors : [], expected.expectActions === undefined ? outcome.actions : []], [[], []], `${where}: no error and no action was expected`);
    assert.deepEqual([...problems, ...outcome.errors], [], `${where}: the page reported a problem`);
  }
}

async function perform(page: Page, surfaceId: string, { op, messages, targetNode, userActivation, inputValue }: Fields, where: string): Promise<void> {
  if (op === 'process_messages') return page.evaluate(messages => conformance.current!.send(messages), messages);
  if (op === 'unmount_surface') return page.evaluate(() => conformance.current!.unmount());
  if (op === 'user_gesture' || op === 'programmatic_invoke') {
    // A case may leave it out where nothing depends on it.
    assert.equal(userActivation ?? op === 'user_gesture', op === 'user_gesture', `${where}: only a person's gesture is one`);
    const target = page.locator(`button[data-a2ui-id=${JSON.stringify(targetNode)}]`);
    return op === 'user_gesture' ? target.click({ timeout: 2_000 }) : target.evaluate(button => (button as HTMLElement).click(), undefined, { timeout: 2_000 });
  }
  if (op === 'user_input') return enter(page, surfaceId, String(targetNode), inputValue);
  throw new Error(`${where}: the harness cannot do this yet`);
}

/** Enters a value the way a person does, in the control that the component drew. A press lands on the words beside a box, which is where many people aim. */
async function enter(page: Page, surfaceId: string, targetNode: string, value: unknown): Promise<void> {
  const type = await page.evaluate(([surfaceId, targetNode]) => conformance.current!.typeOf(surfaceId, targetNode), [surfaceId, targetNode] as const);
  const target = page.locator(`[data-a2ui-id=${JSON.stringify(targetNode)}]`);
  const field = target.locator('input, textarea').first();
  const limit = { timeout: 2_000 };
  if (type === 'TextField') {
    await field.fill('', limit);
    return field.pressSequentially(String(value), limit);
  }
  if (type === 'CheckBox') return await field.isChecked(limit) === value ? undefined : target.getByText(/./).first().click(limit);
  if (type === 'ChoicePicker') {
    const options = target.locator('label:has(input[data-key])');
    // Of radio buttons only the wanted one can be pressed, so the options that must go are pressed only where they are boxes.
    for (const option of await options.all()) {
      const input = option.locator('input');
      const [key, kind, checked] = await input.evaluate(element => [element.getAttribute('data-key'), (element as HTMLInputElement).type, (element as HTMLInputElement).checked] as const);
      const wanted = list(value).includes(key);
      if (checked !== wanted && (wanted || kind === 'checkbox')) await option.click(limit);
    }
    return;
  }
  if (type === 'Slider') return field.fill(String(value), limit);
  // A browser writes no seconds that are zero, and Playwright compares with what the browser wrote.
  if (type === 'DateTimeInput') return field.fill(String(value).replace(/(T\d\d:\d\d):00$/, '$1'), limit);
  if (type === 'Tabs') return target.getByRole('tab').nth(Number(value)).click(limit);
  throw new Error(`${targetNode} is a ${type}, which takes no input`);
}

function assertView(expected: unknown, actual: Outline | null | undefined, parent: Outline | undefined, at: string): void {
  assert(isFields(expected), `${at}: an expected node is an object`);
  assert(actual, `${at}: ${String(expected.id)} is missing`);
  assert.deepEqual([actual.id, actual.state], [expected.id, expected.state ?? 'resolved'], `${at}: id and state`);
  if (expected.type !== undefined) assert.equal(actual.type, expected.type, `${at}: type`);
  if (expected.text !== undefined) assert.equal(actual.text, expected.text, `${at}: text`);
  for (const name of ['url', 'name', 'axis'] as const) if (expected[name] !== undefined) assert.equal(actual.shown?.[name], expected[name], `${at}: ${name}`);
  assertControl(expected, actual, at);
  if (expected.occupiesLayout !== undefined) {
    assert.equal(expected.occupiesLayout, false, `${at}: a case says it only of what is not drawn`);
    // Around it are only the elements of the children that are drawn.
    assert.equal(parent?.elements, parent?.children?.filter(({ state }) => state === 'resolved').length, `${at}: something stands on the page for it`);
  }
  const [children, drawn] = [list(expected.children), actual.children ?? []];
  assert.equal(drawn.length, children.length, `${at}: children, found ${JSON.stringify(drawn.map(({ id }) => id))}`);
  children.forEach((child, index) => assertView(child, drawn[index], actual, `${at}/children/${index}`));
  // Last, so that a node which is wrong fails for that and not for what the harness cannot read.
  onlyKeys(expected, ['id', 'type', 'state', 'text', 'url', 'name', 'axis', 'value', 'isValid', 'validationErrors', 'validationResults', 'hints', 'occupiesLayout', 'children'], at);
}

/**
 * What an input shows. A failed rule is judged by its sentence and by where that stands: an error beside an invalid
 * control, a warning or an info as a hint. The `code` of a result is on no page, and the engine's cases judge it.
 */
function assertControl(expected: Fields, { control }: Outline, at: string): void {
  if (expected.value !== undefined) assert.deepEqual(control?.value, expected.value, `${at}: value`);
  if (expected.isValid !== undefined) assert.equal(control?.isValid, expected.isValid, `${at}: isValid`);
  if (expected.validationErrors !== undefined) assert.deepEqual(control?.errors, expected.validationErrors, `${at}: validationErrors`);
  if (expected.hints !== undefined) assert.deepEqual(control?.hints, expected.hints, `${at}: hints`);
  for (const result of list(expected.validationResults)) {
    assert(isFields(result), `${at}: a result is an object`);
    onlyKeys(result, ['valid', 'code', 'message', 'severity'], `${at}: validationResults`);
    const isError = (result.severity ?? 'error') === 'error';
    const [shown, other] = isError ? [control?.errors, control?.hints] : [control?.hints, control?.errors];
    const sentence = String(result.message);
    assert.deepEqual([shown?.includes(sentence), other?.includes(sentence)], [result.valid !== true, false], `${at}: "${sentence}" as ${isError ? 'an error' : 'a hint'}`);
  }
}

/** As many as expected, in order, each with the members that the case names. A message is matched by a part of it. */
function assertMembers(expected: unknown, actual: readonly object[], where: string): void {
  assert.equal(actual.length, list(expected).length, `${where}: got ${JSON.stringify(actual)}`);
  for (const [index, members] of (expected as Fields[]).entries()) {
    onlyKeys(members, ['name', 'surfaceId', 'sourceComponentId', 'context', 'code', 'message'], where);
    const { message, ...rest } = members;
    const found = actual[index] as Fields;
    for (const [name, value] of Object.entries(rest)) assert.deepEqual(found[name], value, `${where}: ${name}`);
    if (message !== undefined) assert(String(found.message).includes(String(message)), `${where}: "${String(found.message)}" does not say "${String(message)}"`);
  }
}

/** The whole of what the agent is sent. `{"$match": "any"}` stands for any value that is there. */
function assertSent(expected: unknown, actual: unknown, at: string): void {
  if (isFields(expected) && '$match' in expected) return assert(expected.$match === 'any' && actual !== undefined, `${at}: a value is missing`);
  if (isFields(expected) || Array.isArray(expected)) {
    assert(actual !== null && typeof actual === 'object', `${at}: ${JSON.stringify(actual)}`);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${at}: got ${JSON.stringify(actual)}`);
    for (const [key, value] of Object.entries(expected)) assertSent(value, (actual as Fields)[key], `${at}/${key}`);
    return;
  }
  assert.deepEqual(actual, expected, at);
}

// ---- validate, judged by what is drawn

/** The text of every drawn instance, under its id and the number of its row: `item_text_0`. */
function textsOf(node: Outline | null | undefined, texts: Record<string, string[]> = {}): Record<string, string[]> {
  if (!node) return texts;
  if (node.text !== undefined) (texts[`${node.id}${node.index === undefined ? '' : `_${node.index}`}`] ??= []).push(node.text);
  node.children?.forEach(child => textsOf(child, texts));
  return texts;
}

async function validateDrawn(page: Page, testCase: Case, rules?: Rules): Promise<void> {
  onlyKeys(testCase, [...LABELS, 'catalog', 'steps', 'expect'], 'the case');
  const steps = [...(testCase.steps as Fields[])];
  // What the case itself expects is there after its last step.
  if (testCase.expect !== undefined) steps.push({ expect: testCase.expect, ...steps.pop() });
  const problems: string[] = [];
  await start(page, problems, testCase, steps.map(({ payload }) => payload), rules);

  for (const [index, { payload, expect, expectError, ...rest }] of steps.entries()) {
    const where = `step ${index}`;
    onlyKeys(rest, [], where);
    assert(expect !== undefined || expectError !== undefined, `${where} expects nothing`);
    const outcome = await step(page, '', [], () => page.evaluate(payload => conformance.current!.send(payload), payload));
    const errors = outcome.reports.filter(({ level }) => level === 'error');
    if (expectError === undefined) assert.deepEqual(errors, [], `${where}: no error was expected`);
    else {
      assert(isFields(expectError));
      onlyKeys(expectError, ['category', 'message'], `${where} expectError`);
      // The message is refused, or the one binding that fails is reported when it is drawn, as an error of its
      // expression. Either way the wording says that it is the failure the case means.
      assert.equal(expectError.category, 'ValidationError');
      assertMembers([{ message: expectError.message }], errors, where);
      assert(['VALIDATION_FAILED', 'EXPRESSION_ERROR'].includes(errors[0]!.code), `${where}: ${errors[0]!.code}`);
    }
    if (isFields(expect)) {
      onlyKeys(expect, ['surfaces'], `${where} expect`);
      for (const [id, surface] of Object.entries(expect.surfaces as Record<string, Fields>)) {
        onlyKeys(surface, ['components'], `${where} surface ${id}`);
        const texts = textsOf(outcome.views[id]);
        for (const [instance, properties] of Object.entries(surface.components as Record<string, Fields>)) {
          onlyKeys(properties, ['text'], `${where} ${instance}`);
          assert.deepEqual(texts[instance], [properties.text], `${where}: the text of ${instance}`);
        }
      }
    }
    assert.deepEqual([...problems, ...outcome.errors], [], `${where}: the page reported a problem`);
  }
}

// ---- render_markdown

/** The elements that stand for what a case calls present or absent. */
const MARKDOWN = { emphasis: 'em', strong: 'strong', heading: 'h1, h2, h3, h4, h5, h6', list_item: 'li', code: 'code', image: 'img, picture, svg', link: 'a, [href], [role=link]' };
/** All that a text is ever made of. HTML that came through would be something else. */
const OWN = 'p, h1, h2, h3, h4, h5, h6, ul, ol, li, pre, code, em, strong';

async function renderMarkdown(page: Page, testCase: Case, rules?: Rules): Promise<void> {
  onlyKeys(testCase, [...LABELS, 'markdown', 'expectVisibleText', 'expectPresent', 'expectAbsent'], 'the case');
  const problems: string[] = [];
  const create = { version: '1.0', createSurface: { surfaceId: 's', catalogId: 'basic', components: [{ id: 'root', component: 'Text', text: testCase.markdown }] } };
  await start(page, problems, testCase, [create], rules, true);
  const { reports, errors } = await step(page, 's', [], () => page.evaluate(message => conformance.current!.send(message), create));
  const text = page.locator('[data-a2ui-id=root]');
  assert.equal((await text.innerText()).replace(/\s+/g, ' ').trim(), testCase.expectVisibleText, 'the visible text');
  const count = (kind: string): Promise<number> => {
    if (kind === 'html') return text.locator(`:not(${OWN})`).count();
    assert(Object.hasOwn(MARKDOWN, kind), `the harness does not know "${kind}"`);
    return text.locator(MARKDOWN[kind as keyof typeof MARKDOWN]).count();
  };
  for (const kind of list(testCase.expectPresent).map(String)) assert(await count(kind) > 0, `${kind} is missing`);
  for (const kind of list(testCase.expectAbsent).map(String)) assert.equal(await count(kind), 0, `${kind} is there`);
  assert.deepEqual([...problems, ...reports, ...errors], [], 'the page reported a problem');
}

// ---- accessibility_check, and what a rendered surface says of itself

/** What Chrome tells a screen reader of each component: of the element that a person uses, where it has one. */
async function assertTold(page: Page, expected: unknown, where: string): Promise<void> {
  assert(isFields(expected) && Object.keys(expected).length > 0, `${where}: an accessibility tree names components`);
  for (const [id, wanted] of Object.entries(expected)) {
    assert(isFields(wanted));
    onlyKeys(wanted, ['label', 'description', 'live', 'hidden', 'role', 'checked'], `${where}: ${id}`);
    const element = `[data-a2ui-id=${JSON.stringify(id)}]`;
    const control = await page.locator(`${element} [data-control]`).count() === 1 ? `${element} [data-control]` : element;
    const [own, used] = [await toldOf(page, element), await toldOf(page, control)];
    assert.equal(used.ignored, wanted.hidden === true, `${where}: ${id}: hidden`);
    // Nothing is told of what is hidden, so its label is only on the element.
    if (wanted.label !== undefined) assert.equal(used.ignored ? await page.locator(control).getAttribute('aria-label') : used.name, wanted.label, `${where}: ${id}: label`);
    if (wanted.description !== undefined) assert.equal(used.description, wanted.description, `${where}: ${id}: description`);
    if (wanted.live !== undefined) assert.equal(own.states.live, wanted.live, `${where}: ${id}: live`);
    if (wanted.role !== undefined) assert.equal(used.role, wanted.role, `${where}: ${id}: role`);
    if (wanted.checked !== undefined) assert.equal(used.states.checked, String(wanted.checked), `${where}: ${id}: checked`);
  }
}

async function checkAccessibility(page: Page, testCase: Case, rules?: Rules): Promise<void> {
  // `surface` says the same as the messages, for a harness without a page.
  onlyKeys(testCase, [...LABELS, 'catalogPath', 'messages', 'steps', 'assertions', 'surface'], 'the case');
  assert.equal(testCase.catalogPath, 'catalogs/basic/v1/catalog.json', 'a case draws with the Basic Catalog');
  const steps = (testCase.steps ?? [{ messages: testCase.messages, assertions: testCase.assertions }]) as Fields[];
  const problems: string[] = [];
  await start(page, problems, testCase, steps.map(({ messages }) => messages), rules);
  for (const [index, { messages, assertions, ...rest }] of steps.entries()) {
    const where = `step ${index}`;
    onlyKeys(rest, [], where);
    assert(isFields(assertions), `${where} expects something`);
    onlyKeys(assertions, ['axeCore', 'accessibilityTree'], where);
    const { reports, errors } = await step(page, '', [], () => page.evaluate(messages => conformance.current!.send(messages), messages));
    await assertTold(page, assertions.accessibilityTree, where);
    if (assertions.axeCore !== undefined) {
      const wanted = list(assertions.axeCore).map(String);
      const { violations, incomplete, ran } = await audit(page, wanted);
      assert.deepEqual([violations, incomplete, ran.sort()], [[], [], wanted.sort()], `${where}: the audit`);
    }
    assert.deepEqual([...problems, ...reports, ...errors], [], `${where}: the page reported a problem`);
  }
}
