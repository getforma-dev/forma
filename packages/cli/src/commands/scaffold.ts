// `forma add page <name> --route /x [--props "a:String,n:u32"] [--island Name]
// [--write]` (plan §5, P6). Without --write it prints the unified diff of what
// it would add and writes nothing; the same app and arguments give the same
// bytes. With --write it writes the files, all of them or none (writeAllSafe:
// CLI-017 on a link, CLI-019 where it may not write). The plan is
// src/gen/plan.ts's.

import { z } from 'zod';
import { EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { UNTRUSTED_BANNER } from '../core/render.js';
import { writeAllSafe } from '../core/safe-write.js';
import type { FileChange } from '../gen/diff.js';
import { planAdd, type Added } from '../gen/plan.js';

const what = {
  kind: z.enum(['page']).describe('What to add: page'),
  name: z.string().describe('The page name: lowercase letters, digits and _ (settings)'),
  route: z.string().optional().describe('The page route (/settings)'),
  props: z.string().optional().describe('Page props as name:Type, comma-separated (theme:String,count:u32); a TS number is f64 unless typed'),
  island: z.string().optional().describe('Also add one PascalCase island to the page (Toggle)'),
  layout: z.boolean().optional().describe('Put the page inside the router layout: not generated (CLI-012)'),
};

const input = z.object({ ...what, write: z.boolean().optional().describe('Apply the diff; without it nothing is written') }).strict();

export type AddData = {
  schema: 'forma-add/1';
  ok: true;
  written: boolean;
  files: { path: string; action: 'create' | 'edit' }[];
  /** The diff as shown: a character of a project line that a terminal acts on or a reader cannot see stands as its name (see info). */
  diff: string;
  info: string[];
  next: string[];
  /** The fields that hold project text. */
  untrusted_fields: string[];
} & Added;

export function addText(data: AddData): string {
  const head = `forma add ${data.kind}: added ${data.route} (${data.name})`;
  return [
    UNTRUSTED_BANNER,
    ...(data.written ? [head, ...data.files.map((f) => `${f.action === 'create' ? 'created' : 'edited'} ${f.path}`)] : [data.diff.replace(/\n$/, '')]),
    ...data.info.map((line) => `info: ${line}`),
    ...data.next.map((line) => `next: ${line}`),
  ].join('\n');
}

export const addCommand: CommandSpec<typeof input, AddData> = {
  name: 'add',
  summary: 'Add a server-rendered page: the TS page, three build.ts keys and the Rust struct, bind, route and handler (a diff; --write applies it)',
  positionals: ['kind', 'name'],
  input,
  caps: { writes: true, execs: false },
  run({ write = false, ...request }, ctx) {
    const plan = planAdd(request, ctx.cwd, ctx.cliVersion);
    // The page file last, as it was planned: a folder of its own is what a second run refuses (CLI-018).
    if (write) writeAllSafe(plan.project.root, inWriteOrder(plan.changes).map((c) => ({ rel: c.path, text: c.after })));
    const data: AddData = {
      schema: 'forma-add/1',
      ok: true,
      ...plan.added,
      written: write,
      files: plan.changes.map((c) => ({ path: c.path, action: c.before === null ? 'create' : 'edit' })),
      diff: plan.diff,
      info: plan.info,
      next: write ? ['forma check', 'forma verify full'] : [plan.command],
      untrusted_fields: ['diff'],
    };
    return { exit: EXIT.ok, data };
  },
  text: addText,
};

/** The edits first, src/main.rs before admin/, and the new page file last (D60). */
function inWriteOrder(changes: readonly FileChange[]): FileChange[] {
  const rank = (c: FileChange) => (c.before === null ? 2 : c.path === 'src/main.rs' ? 0 : 1);
  return [...changes].sort((a, b) => rank(a) - rank(b));
}
