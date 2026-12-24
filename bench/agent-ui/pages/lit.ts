// As the README of @a2ui/lit 0.17.3 shows it for a new 1.0 project: "Quick Start" and "Markdown in `Text`". The messages
// come from the benchmark in place of an agent.
import { LitElement, html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { MessageProcessor, STRICT_VALIDATION } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import '@a2ui/lit';
import { setMarkdownRenderer } from '@a2ui/web_core/catalogs/basic/v1'; // Markdown
import { renderMarkdown } from '@a2ui/markdown-it'; // Markdown
import type { Agent } from './agent.js';

declare const STRICT: boolean, agent: Agent;

setMarkdownRenderer(renderMarkdown); // Markdown

@customElement('my-app')
export class MyApp extends LitElement {
  private processor = STRICT ? new MessageProcessor([basicCatalog], undefined, { validationConfig: STRICT_VALIDATION }) : new MessageProcessor([basicCatalog]);

  @state()
  private surface: any;

  connectedCallback() {
    super.connectedCallback();
    this.processor.onSurfaceCreated(s => {
      if (s.id === 'desk') {
        this.surface = s;
      }
    });
    agent.connect(messages => this.processor.processMessages(messages));
  }

  render() {
    return html`
      <div class="a2ui-container">
        ${this.surface
          ? html`<a2ui-surface .surface=${this.surface}></a2ui-surface>`
          : html`<div>Initializing Agent UI...</div>`}
      </div>
    `;
  }
}

document.querySelector('main')!.append(document.createElement('my-app'));
