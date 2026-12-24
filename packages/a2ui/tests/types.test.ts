import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { directionOf, isListed, readExamples, readMessages } from '../../../scripts/agent-ui-codegen/a2ui-corpus.mjs';

// The generated types through the TypeScript compiler: each value becomes one line,
// `const d: <its type> = <the value>;`, in a file that exists only here.
// The compiler names every file with forward slashes, on Windows too.
const VIRTUAL = resolve(__dirname, 'values-as-typed-constants.ts').replaceAll('\\', '/');

interface Line { type: string; text: string }

/** The lines the compiler refuses. Line n + 3 of the compiled file is entry n. */
function refused(lines: Line[]): Line[] {
  const source = [
    "import type * as T from '../src/generated/types.js';", "import type * as B from '../src/generated/basic-types.js';",
    "import { check } from '../../shared/check.js'; import * as S from '../src/generated/schema.js'; import * as C from '../src/generated/basic-schema.js'; import * as U from '../src/generated/renderer-to-agent-schema.js';",
    ...lines.map(({ type, text }, index) => `export const d${index}: ${type} = ${text};`),
  ].join('\n');
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noUncheckedIndexedAccess: true, noEmit: true, skipLibCheck: true, types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => file === VIRTUAL || fileExists(file);
  host.readFile = file => (file === VIRTUAL ? source : readFile(file));
  host.getSourceFile = (file, ...rest) => (file === VIRTUAL ? ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true) : getSourceFile(file, ...rest));
  const program = ts.createProgram([VIRTUAL], options, host);
  const virtual = program.getSourceFile(VIRTUAL);
  const found = new Set<Line>();
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    // A fault outside the lines (an import, the types themselves) is a failure of the test, not a verdict.
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    expect(diagnostic.file?.fileName, text).toBe(VIRTUAL);
    const line = lines[(virtual?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0) - 3];
    expect(line, text).toBeDefined();
    if (line) found.add(line);
  }
  return [...found];
}

it('every valid message and every example component is a value of its generated type', () => {
  const messages = new Map<string, Line>();
  for (const entry of readMessages()) {
    if (entry.error || isListed(entry)) continue;
    const text = JSON.stringify(entry.message);
    messages.set(text, { type: `T.${directionOf(entry.message)}`, text });
  }
  const components = readExamples().flatMap(({ messages: sent }) => sent.flatMap(message =>
    ((message.createSurface ?? message.updateComponents ?? {}) as { components?: unknown[] }).components ?? []))
    .map(component => ({ type: 'B.BasicComponent', text: JSON.stringify(component) }));
  expect(messages.size).toBeGreaterThan(600);
  expect(components.length).toBeGreaterThan(400);
  expect(refused([...messages.values(), ...components])).toEqual([]);
}, 60_000);

it('a setting that may be bound takes the standard\'s dynamic type, and one that may not does not', () => {
  const accepted: Line[] = [
    { type: 'B.TextComponent', text: '{ id: "a", component: "Text", text: { "@path": "/a" } }' },
    { type: 'B.TextComponent', text: '{ id: "a", component: "Text", text: { "@call": "@index", args: { offset: { "@path": "/a" } } } }' },
    { type: 'B.SliderComponent', text: '{ id: "a", component: "Slider", max: 5, value: { "@call": "f", args: {} } }' },
    { type: 'B.ChoicePickerComponent["value"]', text: '["a"]' },
    { type: 'B.IconComponent["name"]', text: '{ "@path": "/icon" }' },
    { type: 'B.ButtonComponent["action"]', text: '{ event: { name: "n", context: { a: { "@path": "/a" }, b: [1] } } }' },
    { type: 'T.DynamicString extends B.TextComponent["text"] ? true : false', text: 'true' },
    { type: 'B.TextComponent["text"] extends T.DynamicString ? true : false', text: 'true' },
    { type: 'B.RowComponent["children"]', text: '{ componentId: "row", path: "/rows" }' },
    { type: 'B.FormatNumberCall', text: '{ "@call": "formatNumber", args: { value: { "@path": "/n" }, decimals: 2 } }' },
    { type: 'T.ErrorCode', text: '"INVALID_RESERVED_KEY"' },
  ];
  const wrong: Line[] = [
    { type: 'B.TextComponent', text: '{ id: "a", component: "Text", text: 5 }' },
    { type: 'B.TextComponent', text: '{ id: "a", component: "Text", text: "x", colour: "red" }' },
    { type: 'B.TextComponent', text: '{ id: "a", component: "Text", text: "x", variant: { "@path": "/v" } }' },
    { type: 'B.TextComponent', text: '{ component: "Text", text: "x" }' },
    { type: 'B.SliderComponent', text: '{ id: "a", component: "Slider", max: { "@path": "/m" }, value: 1 }' },
    { type: 'B.IconComponent["name"]', text: '"not-an-icon"' },
    { type: 'B.ButtonComponent["action"]', text: '{ event: { label: "n" } }' },
    { type: 'B.FormatNumberCall', text: '{ "@call": "formatNumber", args: { value: "1" } }' },
    { type: 'T.AgentToRendererMessage', text: '{ version: "0.9", deleteSurface: { surfaceId: "s" } }' },
    { type: 'T.AgentToRendererMessage', text: '{ version: "1.0", deleteSurface: {} }' },
    { type: 'T.CallRendererFunction["callFunction"]', text: '{ "@call": "f" }' },
    { type: 'T.FunctionResponse', text: '{ functionCallId: "c" }' },
    { type: 'T.ErrorCode', text: '"SOMETHING_ELSE"' },
  ];
  const found = refused([...accepted, ...wrong]);
  expect(found.filter(line => accepted.includes(line))).toEqual([]);
  expect(wrong.filter(line => !found.includes(line))).toEqual([]);
}, 60_000);

it('what is typed with the catalog goes into a message, and a setting it does not have is still refused', () => {
  const accepted: Line[] = [
    { type: 'T.ComponentsList', text: '[] as B.BasicComponent[]' },
    { type: 'T.Component', text: '({} as B.TabsComponent)' },
    { type: 'T.UpdateComponentsMessage', text: '{ version: "1.0", updateComponents: { surfaceId: "s", components: [] as B.BasicComponent[] } }' },
    { type: 'T.FunctionCall', text: '({} as B.BasicFunctionCall)' },
    { type: 'T.DynamicString', text: '({} as B.FormatNumberCall)' },
  ];
  const wrong: Line[] = [
    { type: 'T.Component', text: '({} as { component: "Text"; id: number })' },
    { type: 'B.BasicComponent', text: '{ id: "a", component: "Divider", colour: "red" }' },
    { type: 'B.BasicFunctionCall', text: '{ "@call": "now" }' },
  ];
  const found = refused([...accepted, ...wrong]);
  expect(found.filter(line => accepted.includes(line))).toEqual([]);
  expect(wrong.filter(line => !found.includes(line))).toEqual([]);
}, 60_000);

it('a place is refused beside a table it is not a place of', () => {
  const accepted = [
    'check(S.A2UI_SCHEMA, S.CHILD, 1)', 'check(C.A2UI_BASIC_SCHEMA, C.BASIC_COMPONENT, 1)', 'check(C.A2UI_BASIC_SCHEMA, S.CHILD, 1)',
    // A table a page builds, and a place it works out, have no name.
    'check([...S.A2UI_SCHEMA, { p: { child: S.CHILD } }], S.A2UI_SCHEMA.length, 1)', 'check(S.A2UI_SCHEMA, 5 as number, 1)',
  ].map(text => ({ type: 'unknown', text }));
  const wrong = [
    'check(S.A2UI_SCHEMA, C.BASIC_COMPONENT, 1)', 'check(S.A2UI_SCHEMA, U.RENDERER_TO_AGENT_MESSAGE, 1)', 'check(C.A2UI_BASIC_SCHEMA, U.RENDERER_TO_AGENT_MESSAGE, 1)',
  ].map(text => ({ type: 'unknown', text }));
  const found = refused([...accepted, ...wrong]);
  expect(found.filter(line => accepted.includes(line))).toEqual([]);
  expect(wrong.filter(line => !found.includes(line))).toEqual([]);
}, 60_000);
