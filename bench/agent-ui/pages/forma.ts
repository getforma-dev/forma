// As the README of @getforma/a2ui shows it. The Text of `basicCatalog` draws its Markdown, so no line here is for that
// alone. The messages come from the benchmark in place of an agent.
import { MessageProcessor, STRICT_VALIDATION, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
import type { Agent } from './agent.js';

declare const STRICT: boolean, agent: Agent;

const catalog = basicCatalog;
const processor = new MessageProcessor(STRICT ? { catalogs: [catalog], validation: STRICT_VALIDATION } : { catalogs: [catalog] });
renderSurfaces(processor, document.querySelector('main')!, { label: 'Workshop assistant' });
processor.onAction(() => {});
processor.onReport(report => console.warn(report.code, report.message));
agent.connect(messages => processor.processMessages(messages));
