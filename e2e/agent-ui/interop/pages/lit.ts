// As the README of @a2ui/lit 0.17.3 shows it for a new 1.0 project, "Quick Start" and "Markdown in `Text`", but that it
// draws every surface and not one that it knows by name.
import { LitElement, html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { MessageProcessor } from '@a2ui/web_core';
import { basicCatalog, setMarkdownRenderer } from '@a2ui/web_core/catalogs/basic/v1';
import '@a2ui/lit';
import { renderMarkdown } from '@a2ui/markdown-it';
import { connect } from './agent.js';

setMarkdownRenderer(renderMarkdown);
const processor = new MessageProcessor([basicCatalog], action => page.press(action));
const page = connect({
  process: messages => processor.processMessages(messages as never),
  isLive: surfaceId => processor.model.surfacesMap.has(surfaceId),
  says: () => ({ a2ui: { a2uiRendererCapabilities: processor.getRendererCapabilities({ versions: ['1.0'] }), a2uiRendererDataModel: processor.getRendererDataModel('1.0') } }),
});

@customElement('my-app')
export class MyApp extends LitElement {
  @state() private surfaces: any[] = [];
  connectedCallback() {
    super.connectedCallback();
    const sync = () => { this.surfaces = [...processor.model.surfacesMap.values()]; };
    processor.onSurfaceCreated(sync);
    processor.onSurfaceDeleted(sync);
  }
  render() {
    return html`<div class="a2ui-container">${this.surfaces.map(surface => html`<a2ui-surface .surface=${surface}></a2ui-surface>`)}</div>`;
  }
}
(document.querySelector('[data-forma-place]') ?? document.querySelector('main'))!.replaceChildren(document.createElement('my-app'));
Object.assign(globalThis, { interop: page });
