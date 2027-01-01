// As the README of @getforma/a2ui shows it, with "Text as Markdown" from "Parts of the Basic Catalog in your own way". The
// messages come from the benchmark in place of an agent.
import { MessageProcessor, STRICT_VALIDATION, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import { createBasicCatalog, richText } from '@getforma/a2ui/basic'; // Markdown
import type { Agent } from './agent.js';

declare const STRICT: boolean, agent: Agent;

let catalog = basicCatalog;
catalog = createBasicCatalog({ components: { Text: { impl: richText } } }); // Markdown
const processor = new MessageProcessor(STRICT ? { catalogs: [catalog], validation: STRICT_VALIDATION } : { catalogs: [catalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Workshop assistant' });
processor.onAction(() => {});
processor.onReport(report => console.warn(report.code, report.message));
agent.connect(messages => processor.processMessages(messages));
