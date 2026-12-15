// What a recipe tells a reader to write, cut from the recipe text itself, so a
// test compiles the recipe's own words (BB-084): the fast suite checks what
// the recipe says, the slow suite writes it into a scaffolded template.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECIPES_DIR = fileURLToPath(new URL('../knowledge/3.2.0/recipes/', import.meta.url));

export const recipeText = (name: string): string => readFileSync(path.join(RECIPES_DIR, `${name}.md`), 'utf8');

/** The recipe's ```tsx blocks, in order, as one file. */
export function tsxBlocks(text: string): string {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    if (!inside && line === '```tsx') inside = true;
    else if (inside && line === '```') inside = false;
    else if (inside) out.push(line);
  }
  return `${out.join('\n')}\n`;
}

/**
 * The registration line the add-island recipe gives for a native-router page
 * (a line that names native-router and holds `activateIslands(...)` in code),
 * or null when it gives none: its steps are then claimed as printed.
 */
export function nativeRouterRegistration(text: string): string | null {
  for (const line of text.split('\n')) {
    if (!line.includes('native-router')) continue;
    const m = /`(activateIslands\([^`]*\);?)`/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** The add-island page in the form the recipe gives for a native-router page. */
export function islandPageForNativeRouter(text: string): string {
  const code = tsxBlocks(text);
  const registration = nativeRouterRegistration(text);
  return registration === null ? code : code.replace(/^await activateIslands\(.*\);$/m, registration);
}
