// A page of `conversation`, which is made for a server of Forma, in front of somebody else's agent: that of middleware.ts.
import { basicCatalog } from '@getforma/a2ui/basic';
import { conversation, pageTools } from '@getforma/a2ui/conversation';
import { createToolRegistry } from '@getforma/ag-ui';

declare const theirs: { serve(script: unknown): typeof fetch; bakery: unknown };
const told: { kind: string }[] = [];
// Such an agent draws with a call of a tool. With `tools` the call is in the next request, so the agent knows of it.
const isTold = location.search !== '?without-tools';
const talk = conversation({
  url: '/agent', catalogs: [basicCatalog], place: document.querySelector('main'), threadId: 'bakery', label: 'Bakery',
  tell: outcome => { told.push(outcome); }, fetch: theirs.serve(theirs.bakery), ...(isTold && { tools: pageTools(createToolRegistry()) }),
});
Object.assign(globalThis, { interop: { opened: () => talk.opened, told: () => told.map(({ kind }) => kind) } });
