// @vitest-environment node
// `conversation` hands its options, as they came, to the engine, the client and the renderer. So an option of one of
// the three that it does not name works through it too. These lists are every such name, and every name that two of
// them share: a new option of a part turns this red, and whoever adds it decides what it is to a conversation.
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const at = (file: string): string => resolve(import.meta.dirname, '../../src', file).replaceAll('\\', '/');
const OF = {
  conversation: [at('conversation/index.ts'), 'ConversationOptions'],
  engine: [at('engine/processor.ts'), 'ProcessorOptions'],
  client: [at('../../ag-ui/src/client.ts'), 'ClientOptions'],
  renderer: [at('renderer/types.ts'), 'SurfacesOptions'],
  // What draws the surfaces is handed them too, and reads this one.
  verbatim: [at('renderer/types.ts'), 'Verbatim'],
} as const;

it('an option that `conversation` hands on without naming it, or that has the name of one of a part, is one of these', () => {
  const program = ts.createProgram(Object.values(OF).map(([file]) => file), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, skipLibCheck: true, noEmit: true, types: [] });
  const checker = program.getTypeChecker();
  const membersOf = ([file, name]: readonly [string, string]): string[] => {
    const source = program.getSourceFile(file)!;
    const found = source.statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === name) as ts.InterfaceDeclaration;
    return checker.getTypeAtLocation(found).getProperties().map(({ name }) => name).sort();
  };
  const own = membersOf(OF.conversation);
  const passed = (part: keyof typeof OF): string[] => membersOf(OF[part]).filter(name => !own.includes(name));
  const shared = (part: keyof typeof OF): string[] => membersOf(OF[part]).filter(name => own.includes(name));
  // Passed on, and no option of a conversation: nothing says that they work, and nothing stops them. Of the client's,
  // `families` is always the conversation's own.
  expect([passed('engine'), passed('client'), passed('renderer'), passed('verbatim')]).toEqual([['locale', 'now', 'validation'], ['families', 'middleware', 'store'], ['fallbacks', 'idPrefix'], ['verbatim']]);
  // The same name, and the same meaning.
  expect([shared('engine'), shared('client'), shared('renderer')]).toEqual([['catalogs', 'onOpenUrl', 'timeZone'], ['fetch', 'limits', 'url'], ['label', 'labelOf', 'mediaOrigins', 'messages']]);
});
