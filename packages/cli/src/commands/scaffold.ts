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
import type { FileChange } from '../gen/diff.js';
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
  /** The diff as shown: characters from project lines a terminal or reader would act on are placeholders (see info). */
  diff: string;
  /** One line when the shown diff has placeholders (A3); --write applies the true bytes. */
  info: string[];
  next: string[];
}

/**
 * Characters from project lines that the shown diff replaces with a visible
 * `<U+XXXX>` placeholder: C0 controls but tab and line feed, DEL, C1, the bidi
 * controls (U+061C, U+200E-200F, U+202A-202E, U+2066-2069), the tag block
 * U+E0000-E007F, and a CR not followed by a line feed (a CRLF ending stays).
 */
// eslint-disable-next-line no-control-regex
const SHOWN_UNSAFE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]|\r(?!\n)/gu;

/** The diff with unsafe characters as placeholders, and how many there were. */
export function shownDiff(diff: string): { text: string; replaced: number } {
  let replaced = 0;
  const text = diff.replace(SHOWN_UNSAFE, (ch) => {
    replaced++;
    return `<U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
  });
  return { text, replaced };
}

/** The write seam: tests make one write fail. */
export const addSeams = { write: writeSafe };

export function addText(data: AddData): string {
  if (!data.written) return [data.diff.replace(/\n$/, ''), ...data.info.map((line) => `info: ${line}`)].join('\n');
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
      writeInOrder(project.root, plan.changes);
    }
    const shown = shownDiff(plan.diff);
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
      diff: shown.text,
      info: shown.replaced
        ? [`the diff shows ${shown.replaced} character${shown.replaced === 1 ? '' : 's'} from project lines (controls, bidi, tags, a bare CR) as <U+XXXX>; --write applies the true bytes`]
        : [],
      next: write ? ['forma check', 'forma verify full'] : [`${again.join(' ')} --write`],
    };
    return { exit: EXIT.ok, data };
  },
  text: addText,
};

/**
 * Writes the edits first and the new page file last (D60), so a failed write
 * leaves no page folder that a re-run would refuse with CLI-018. A failure
 * names the files already written, for the clean-up before a re-run.
 */
function writeInOrder(root: string, changes: readonly FileChange[]): void {
  const rank = (c: FileChange) => (c.before === null ? 2 : c.path === 'src/main.rs' ? 0 : 1);
  const ordered = [...changes].sort((a, b) => rank(a) - rank(b));
  const written: string[] = [];
  for (const change of ordered) {
    try {
      addSeams.write(root, change.path, change.after);
    } catch (err) {
      const done = written.length ? `already written: ${written.join(', ')}; restore ${written.length === 1 ? 'it' : 'them'} (git checkout) before a re-run` : 'nothing was written before it';
      const why = err instanceof Error ? err.message : String(err);
      if (err instanceof CliRefusal) throw new CliRefusal(err.code, `${err.message}; ${done}`, err.next, { ...(err.detail ?? {}), written });
      throw new Error(`writing ${change.path} failed (${why}); ${done}`);
    }
    written.push(change.path);
  }
}
