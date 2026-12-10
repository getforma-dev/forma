// `forma add page <name> --route /x [--props "a:String,n:u32"] [--island Name]
// [--layout] [--write]` (plan §5, step 6.1). Without --write it prints the
// unified diff of the page it would add and writes nothing; the same app and
// arguments give the same bytes. With --write it applies that diff with the
// safe write (temp file and rename; CLI-017 on a link). It runs nothing.
// The edits are in src/gen/page.ts.

import { z } from 'zod';
import { CliRefusal, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { findProject } from '../core/project.js';
import { safeTarget, writeSafe } from '../core/safe-write.js';
import { planPage, type MainShape } from '../gen/page.js';

const input = z
  .object({
    kind: z.enum(['page']).describe('What to add: page'),
    name: z.string().describe('The page name: lowercase letters, digits and _ (settings)'),
    route: z.string().describe('The page route (/settings)'),
    props: z.string().optional().describe('Page props as name:Type, comma-separated (theme:String,count:u32); a TS number is f64 unless typed'),
    island: z.string().optional().describe('Also add one PascalCase island to the page (Toggle)'),
    layout: z.boolean().optional().describe('Put the page inside the router layout: not generated (CLI-012)'),
    write: z.boolean().optional().describe('Apply the diff; without it nothing is written'),
  })
  .strict();

export interface AddData {
  schema: 'forma-add/1';
  ok: true;
  kind: 'page';
  name: string;
  route: string;
  /** Which main.rs shape the edits follow (minimal's route-mode or native-router's bound owners). */
  shape: MainShape;
  written: boolean;
  files: { path: string; action: 'create' | 'edit' }[];
  diff: string;
  next: string[];
}

/** Escapes and other control characters a terminal would act on; tabs, line breaks and CR stay. */
// eslint-disable-next-line no-control-regex
const TERMINAL_UNSAFE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

export function addText(data: AddData): string {
  if (!data.written) return data.diff.replace(TERMINAL_UNSAFE, '?').replace(/\n$/, '');
  return [
    `forma add page: added ${data.route} (${data.name})`,
    ...data.files.map((f) => `${f.action === 'create' ? 'created' : 'edited'} ${f.path}`),
    ...data.next.map((line) => `next: ${line}`),
  ].join('\n');
}

export const addCommand: CommandSpec<typeof input, AddData> = {
  name: 'add',
  summary: 'Add a server-rendered page: the TS page, three build.ts keys and the Rust struct, bind, route and handler (a diff; --write applies it)',
  positionals: ['kind', 'name'],
  input,
  caps: { writes: true, execs: false },
  run(args, ctx) {
    const project = findProject(ctx.cwd);
    if (project.mode !== 'stack') {
      throw new CliRefusal('CLI-003', 'forma add page needs a Forma Stack app (Cargo.toml beside admin/package.json); this is a TS-only package');
    }
    const plan = planPage(project.root, {
      name: args.name,
      route: args.route,
      props: args.props,
      island: args.island,
      layout: args.layout,
    });
    const write = args.write === true;
    if (write) {
      // Every target is checked before the first write (CLI-017), so a link stops the run with nothing written.
      for (const change of plan.changes) safeTarget(project.root, change.path);
      for (const change of plan.changes) writeSafe(project.root, change.path, change.after);
    }
    const again = ['forma add page', args.name, '--route', args.route];
    if (args.props) again.push('--props', JSON.stringify(args.props));
    if (args.island) again.push('--island', args.island);
    const data: AddData = {
      schema: 'forma-add/1',
      ok: true,
      kind: 'page',
      name: args.name,
      route: args.route,
      shape: plan.shape,
      written: write,
      files: plan.changes.map((c) => ({ path: c.path, action: c.before === null ? 'create' : 'edit' })),
      diff: plan.diff,
      next: write ? ['forma check', 'forma verify full'] : [`${again.join(' ')} --write`],
    };
    return { exit: EXIT.ok, data };
  },
  text: addText,
};
