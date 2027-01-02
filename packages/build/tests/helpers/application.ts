/** An application in a folder of its own, for the suites about style sheets. Removed after each test. */
import { afterEach, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })); });

/** A stand-in for what the compiled pages of these fixtures import. */
const CORE = `export const h = () => {}; export const mount = () => {}; export const activateIslands = () => {};
export const createShow = () => {}; export const createList = () => {};
export const __islandRegistration = (component, metadata) => { component.metadata = metadata; return component; };
export const __adoptionChild = () => {}; export const __adoptionConditional = () => {}; export const __adoptionSignal = () => {}; export const __adoptionWritable = () => {};`;

/** `folder` is where its own folder is made. */
export function application(folder = tmpdir()) {
  const root = mkdtempSync(join(folder, 'forma-page-css-')); roots.push(root);
  const at = (file: string): string => join(root, file);
  const write = (file: string, text: string): string => { mkdirSync(dirname(at(file)), { recursive: true }); writeFileSync(at(file), text); return at(file); };
  write('package.json', '{"type":"module"}');
  write('node_modules/@getforma/core/package.json', '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
  write('node_modules/@getforma/core/index.js', CORE);
  const dist = at('dist');
  const text = (file: string): string => readFileSync(join(dist, file), 'utf8');
  /** Every style sheet in the output. */
  const sheets = (): string[] => readdirSync(dist).filter(file => file.endsWith('.css')).sort();
  return { root, dist, at, write, text, sheets };
}

/** Run from the application's folder, where the build looks for Tailwind. */
export async function from<T>(root: string, run: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(root);
  try { return await run(); } finally { process.chdir(before); }
}
