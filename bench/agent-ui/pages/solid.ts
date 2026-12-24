// As the README of a2ui-solid 0.2.0 shows it: "Quick Start" and "Markdown in `Text`". The README writes JSX, which a
// compiler of the framework turns into these calls. Written out here, so that no code of a contestant runs in Node. The
// messages come from the benchmark in place of an agent.
import { For } from 'solid-js';
import { createComponent, render } from '@solidjs/web';
import { MessageProcessor, STRICT_VALIDATION } from '@a2ui/web_core';
import { A2uiSurface, createSurfaces } from 'a2ui-solid';
import { MarkdownContext } from 'a2ui-solid'; // Markdown
import { basicCatalog } from 'a2ui-solid/catalogs/basic/v1';
import { renderMarkdown } from '@a2ui/markdown-it'; // Markdown
import type { Agent } from './agent.js';

declare const STRICT: boolean, agent: Agent;

const processor = new MessageProcessor([basicCatalog], () => {}, STRICT ? { validationConfig: STRICT_VALIDATION } : undefined);

function App() {
  const surfaces = createSurfaces(processor);
  return createComponent(For, { get each() { return surfaces(); }, children: (surface: any) => createComponent(A2uiSurface, { surface }) });
}

let app = () => createComponent(App, {});
app = () => createComponent(MarkdownContext as any, { value: renderMarkdown, get children() { return createComponent(App, {}); } }); // Markdown
render(app, document.querySelector('main')!);
agent.connect(messages => processor.processMessages(messages as any));
