// What a screen reader is told, read from Chrome's own accessibility tree, and the audit of axe-core.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { CDPSession, Page } from '@playwright/test';
import type { AxeResults, RunOptions } from 'axe-core';

interface AXNode { nodeId: string; ignored: boolean; role?: { value?: unknown }; name?: { value?: unknown }; description?: { value?: unknown }; value?: { value?: unknown }; properties?: { name: string; value: { value?: unknown } }[]; childIds?: string[] }

async function inSession<T>(page: Page, work: (session: CDPSession) => Promise<T>): Promise<T> {
  const session = await page.context().newCDPSession(page);
  try {
    return await work(session);
  } finally {
    await session.detach();
  }
}

export interface Told { ignored: boolean; role: string; name: string; description: string; states: Record<string, unknown> }

const told = ({ ignored, role, name, description, properties = [] }: AXNode): Told =>
  ({ ignored, role: String(role?.value ?? ''), name: String(name?.value ?? ''), description: String(description?.value ?? ''), states: Object.fromEntries(properties.map(({ name, value }) => [name, value.value])) });

/** What is told of the one element that the selector finds. */
export const toldOf = (page: Page, selector: string): Promise<Told> => inSession(page, async session => {
  const { result } = await session.send('Runtime.evaluate', { expression: `(() => { const all = document.querySelectorAll(${JSON.stringify(selector)}); if (all.length !== 1) throw new Error(all.length + ' of ${selector.replaceAll('\'', '"')}'); return all[0]; })()` });
  if (result.objectId === undefined) throw new Error(result.description ?? 'nothing found');
  const { nodes } = await session.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
  return told(nodes[0] as AXNode);
});

/** Only these say something to a person that the role and the name do not. The others are Chrome's own, or the same everywhere. */
const STATES = ['checked', 'disabled', 'expanded', 'invalid', 'live', 'busy', 'orientation', 'pressed', 'selected', 'valuetext'];
/** Boxes that nobody hears of, and the parts of what a browser draws itself. */
const SILENT = new Set(['none', 'generic', 'InlineTextBox', 'paragraph', 'LineBreak', 'LabelText', 'Legend']);
const PLAYERS = new Set(['Video', 'Audio']);

/** All that a reader comes past in the surface, one line for each thing, those inside another one further in. */
export const reading = (page: Page): Promise<string[]> => inSession(page, async session => {
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map(node => [node.nodeId, node as AXNode]));
  const lines: string[] = [];
  const visit = (node: AXNode | undefined, depth: number): void => {
    if (node === undefined) return;
    const { ignored, role, name, description, states } = told(node);
    const said = STATES.filter(state => states[state] !== undefined && states[state] !== '' && !['false', 'off'].includes(String(states[state])) || (state === 'checked' && states[state] !== undefined)).map(state => `${state}=${String(states[state])}`);
    const isShown = !ignored && (!SILENT.has(role) || name !== '' || description !== '' || said.length > 0) && role !== 'InlineTextBox';
    const at = lines.length;
    if (isShown) lines.push(`${'  '.repeat(depth)}${role}${name && ` "${name}"`}${description && ` (${description})`}${said.length > 0 ? ` [${said.join(' ')}]` : ''}`);
    if (PLAYERS.has(role) || role === 'DateTime' || role === 'Date' || role === 'InputTime') return;
    for (const id of node.childIds ?? []) visit(byId.get(id), depth + Number(isShown));
    // The place of a sentence that is not there now.
    if (isShown && role === 'paragraph' && lines.length === at + 1) lines.pop();
  };
  const frame = nodes.find(({ role, ignored }) => !ignored && role?.value === 'region') as AXNode | undefined;
  visit(frame, 0);
  return lines;
});

export interface Finding { rule: string; impact: string; where: string[]; why: string }
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** The findings of axe-core for the surfaces on the page: what is wrong, and what it could not decide. Through the debugger, because the page's policy lets no other script in. */
export async function audit(page: Page, rules?: string[]): Promise<{ violations: Finding[]; incomplete: Finding[]; passes: string[]; ran: string[] }> {
  await inSession(page, session => session.send('Runtime.evaluate', { expression: `globalThis.axe ??= (() => { ${AXE}; return globalThis.axe; })(); 0` }));
  return page.evaluate(async rules => {
    const { axe } = globalThis as unknown as { axe: { run(where: { include: string[][] }, options: RunOptions): Promise<AxeResults> } };
    const result = await axe.run({ include: [['.a2ui-surface']] }, rules ? { runOnly: { type: 'rule', values: rules } } : {});
    const short = (findings: AxeResults['violations']) => findings.map(({ id, impact, nodes }) => ({ rule: id, impact: String(impact), where: nodes.map(({ html }) => html.slice(0, 200)), why: nodes[0]?.failureSummary ?? '' }));
    return { violations: short(result.violations), incomplete: short(result.incomplete), passes: result.passes.map(({ id }) => id), ran: [...result.violations, ...result.incomplete, ...result.passes, ...result.inapplicable].map(({ id }) => id) };
  }, rules);
}
