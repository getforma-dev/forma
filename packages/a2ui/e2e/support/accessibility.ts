// What a screen reader is told, read from Chrome's own accessibility tree, and the audit of axe-core.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { CDPSession, Page } from '@playwright/test';
import type { AxeResults, RunOptions } from 'axe-core';
import { chromeSession } from './engine.js';

interface AXNode { nodeId: string; parentId?: string; ignored: boolean; role?: { value?: unknown }; name?: { value?: unknown }; description?: { value?: unknown }; value?: { value?: unknown }; properties?: { name: string; value: { value?: unknown } }[]; childIds?: string[] }

async function inSession<T>(page: Page, work: (session: CDPSession) => Promise<T>): Promise<T> {
  const session = await chromeSession(page);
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

/** One line for each thing that a reader comes past from this node on, those inside another one further in. */
function lines(byId: ReadonlyMap<string, AXNode>, node: AXNode | undefined, depth = 0, into: string[] = []): string[] {
  if (node === undefined) return into;
  const { ignored, role, name, description, states } = told(node);
  const said = STATES.filter(state => states[state] !== undefined && states[state] !== '' && !['false', 'off'].includes(String(states[state])) || (state === 'checked' && states[state] !== undefined)).map(state => `${state}=${String(states[state])}`);
  const isShown = !ignored && (!SILENT.has(role) || name !== '' || description !== '' || said.length > 0) && role !== 'InlineTextBox';
  const at = into.length;
  if (isShown) into.push(`${'  '.repeat(depth)}${role}${name && ` "${name}"`}${description && ` (${description})`}${said.length > 0 ? ` [${said.join(' ')}]` : ''}`);
  if (PLAYERS.has(role) || role === 'DateTime' || role === 'Date' || role === 'InputTime') return into;
  for (const id of node.childIds ?? []) lines(byId, byId.get(id), depth + Number(isShown), into);
  // The place of a sentence that is not there now.
  if (isShown && role === 'paragraph' && into.length === at + 1) into.pop();
  return into;
}

/**
 * All that a reader comes past in the regions of the page, in its order: one list for each region of this name, without
 * the region itself, or one for the first region of any name, with it.
 */
async function regions(page: Page, name?: string): Promise<string[][]> {
  const nodes = (await inSession(page, session => session.send('Accessibility.getFullAXTree'))).nodes as AXNode[];
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  const found: string[][] = [];
  const search = (node: AXNode | undefined): void => {
    if (node === undefined || (name === undefined && found.length > 0)) return;
    const isOne = !node.ignored && node.role?.value === 'region';
    if (isOne && name === undefined) found.push(lines(byId, node));
    else if (isOne && node.name?.value === name) found.push((node.childIds ?? []).flatMap(id => lines(byId, byId.get(id))));
    else for (const id of node.childIds ?? []) search(byId.get(id));
  };
  search(nodes.find(({ parentId }) => parentId === undefined));
  return found;
}

/** All that a reader comes past in the surface, the frame first. */
export const reading = async (page: Page): Promise<string[]> => (await regions(page))[0] ?? [];
/** The same for each entry of a page of the gallery, which has a region of this name around what the entry draws. */
export const readings = (page: Page, name: string): Promise<string[][]> => regions(page, name);

/** `at` names each element as `entry tag.class`: the entry of the gallery that it stands in, where the page is the gallery. */
export interface Finding { rule: string; impact: string; where: string[]; at: string[]; why: string }
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/**
 * The findings of axe-core for what the package draws on the page, its surfaces and what stands beside them: what is
 * wrong, and what it could not decide. Through the debugger, because the page's policy lets no other script in.
 */
export async function audit(page: Page, rules?: string[]): Promise<{ violations: Finding[]; incomplete: Finding[]; passes: string[]; ran: string[] }> {
  await inSession(page, session => session.send('Runtime.evaluate', { expression: `globalThis.axe ??= (() => { ${AXE}; return globalThis.axe; })(); 0` }));
  return page.evaluate(async rules => {
    const { axe } = globalThis as unknown as { axe: { run(where: { include: string[][] }, options: RunOptions): Promise<AxeResults> } };
    const result = await axe.run({ include: ['.a2ui-surface', '.a2ui-status'].filter(selector => document.querySelector(selector)).map(selector => [selector]) }, rules ? { runOnly: { type: 'rule', values: rules } } : {});
    const at = (target: unknown): string => {
      const element = document.querySelector(String(target));
      return `${element?.closest('.g-entry')?.id ?? ''} ${element?.localName}${element?.classList[0] ? `.${element.classList[0]}` : ''}`;
    };
    const short = (findings: AxeResults['violations']) => findings.map(({ id, impact, nodes }) =>
      ({ rule: id, impact: String(impact), where: nodes.map(({ html }) => html.slice(0, 200)), at: nodes.map(({ target }) => at(target[0])), why: nodes[0]?.failureSummary ?? '' }));
    return { violations: short(result.violations), incomplete: short(result.incomplete), passes: result.passes.map(({ id }) => id), ran: [...result.violations, ...result.incomplete, ...result.passes, ...result.inapplicable].map(({ id }) => id) };
  }, rules);
}
