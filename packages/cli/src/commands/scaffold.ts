// `forma add page <name> --route /x [--props "a:String,n:u32"] [--island Name]
// [--write]` and `forma add island <Name> --page <page> [--write]` (plan §5,
// P6). Without --write it prints the unified diff of what
// it would add and writes nothing; the same app and arguments give the same
// bytes. With --write it writes the files, all of them or none (writeAllSafe:
// CLI-017 on a link, CLI-019 where it may not write), then runs forma check on
// the app (it runs nothing of the app's): its answer is in this one's, and its
// exit status is this one's. The plan is src/gen/plan.ts's.

import { z } from 'zod';
import { CliRefusal, EXIT, type ExitCode } from '../core/codes.js';
import type { CommandContext, CommandSpec } from '../core/commands.js';
import { npxLine } from '../core/project.js';
import { failureJson, failureMessage, refusalJson } from '../core/refusal.js';
import { ANSWER_CAP, CHECK_NEXT, CHECK_UNTRUSTED_FIELDS, displayPath, findingLines, projectText, quote, toJson, UNTRUSTED_BANNER, type CheckData } from '../core/render.js';
import { writeAllSafe } from '../core/safe-write.js';
import type { FileChange } from '../gen/diff.js';
import { SHELL, TOOL, type Door } from '../gen/door.js';
import { planAdd, type AddPlan, type Added } from '../gen/plan.js';
import { checkCommand } from './check.js';

const names = 'Use ASCII for generated names. A page name starts with a lowercase letter and uses lowercase letters, digits and _ (up to 40 characters). An island name uses PascalCase, starting with an uppercase letter (up to 41 letters and digits).';

const what = {
  kind: z.enum(['page', 'island']).describe('What to add: page or island'),
  name: z.string().describe(`Page (settings) or island (Toggle). ${names}`),
  route: z.string().optional().describe('An ASCII path such as /settings (up to 100 characters). Start each segment with a letter or digit, then use letters, digits, ., _, ~ or -. Omit the trailing slash.'),
  props: z.string().optional().describe('Page props as name:Type, comma-separated (theme:String,count:u32). Use ASCII names up to 64 characters. A TS number defaults to f64.'),
  island: z.string().optional().describe('Also add one PascalCase island (Toggle). Use up to 41 ASCII letters and digits, starting with an uppercase letter.'),
  layout: z.boolean().optional().describe('Put the page inside the router layout: not generated (CLI-012)'),
  page: z.string().optional().describe('The page an island goes in, as forma info names it (home)'),
};

const toolInput = z.object(what).strict();
const input = z.object({ ...what, write: z.boolean().optional().describe('Apply the diff; without it nothing is written') }).strict();

/** A refusal of the check that ran after a write, in the form every door gives one. */
interface CheckRefused {
  schema: 'forma-refusal/1';
  ok: false;
  code: string | null;
  meaning?: string;
  message: string;
  next: string[];
}

export type AddData = {
  schema: 'forma-add/1';
  /** False when the check after a write found an error, or refused: the files are written all the same. */
  ok: boolean;
  written: boolean;
  files: { path: string; action: 'create' | 'edit' }[];
  /** The diff as shown: a character of a project line that a terminal acts on or a reader cannot see stands as its name (see info). */
  diff: string;
  info: string[];
  /** With written: forma check's answer about the app as it is now. */
  check?: CheckData | CheckRefused;
  next: string[];
  /** The fields that hold project text. */
  untrusted_fields: string[];
} & Added;

/** Findings of the check that the text form shows. */
const SHOWN_FINDINGS = 3;

function checkLines(check: CheckData | CheckRefused): string[] {
  if (check.schema === 'forma-refusal/1') return [`check: ${check.code === null ? `internal error: ${quote(check.message)}` : `${check.code} ${check.meaning}: ${check.message}`}`];
  const shown = check.diagnostics.slice(0, SHOWN_FINDINGS);
  const ran = Object.entries(check.layers).flatMap(([layer, state]) => (state === 'ran' ? [layer] : []));
  return [
    `check: ${check.total === 0 ? 'no findings' : `${check.total} finding${check.total === 1 ? '' : 's'}`} (${ran.length ? `layers run: ${ran.join(', ')}` : 'no layer ran'})`,
    ...shown.flatMap(findingLines),
    ...(shown.length < check.total ? [`(showing ${shown.length} of ${check.total}; forma check shows the rest)`] : []),
    ...check.info.map((line) => `info: ${line}`),
    'done: no (a static check; it does not build, bind or serve)',
  ];
}

export function addText(data: AddData): string {
  const head = data.kind === 'page' ? `forma add page: added ${data.route} (${data.name})` : `forma add island: added ${data.name} to the page ${projectText(data.page, 80)}`;
  return [
    UNTRUSTED_BANNER,
    ...(data.written ? [head, ...data.files.map((f) => `${f.action === 'create' ? 'created' : 'edited'} ${projectText(f.path)}`)] : [data.diff.replace(/\n$/, '')]),
    ...data.info.map((line) => `info: ${line}`),
    ...(data.check ? checkLines(data.check) : []),
    ...data.next.map((line) => `next: ${line}`),
  ].join('\n');
}

/**
 * The answer within ANSWER_CAP (plan §10): fewer of the check's findings
 * first, which forma check lists, then fewer lines of the diff.
 */
function fit(data: AddData, clippedToolNext?: string): AddData {
  // MCP adds done to structuredContent. Budget both forms with the final next line.
  const over = () => {
    const json = clippedToolNext ? JSON.stringify({ done: false, ...data }) : toJson(data);
    return Math.max(json.length, addText(data).length) - ANSWER_CAP;
  };
  const { check } = data;
  while (check?.schema === 'forma-check/1' && check.diagnostics.length > 0 && over() > 0) {
    check.diagnostics.pop();
    check.truncated = true;
    check.cursor = check.diagnostics.length;
    check.next = [CHECK_NEXT.more(check.cursor), ...check.next.filter((line) => !/--cursor \d+$/.test(line))];
    data.next = check.next;
  }
  if (over() <= 0) return data;
  if (clippedToolNext) data.next = [clippedToolNext];
  const lines = data.diff.split('\n');
  const total = lines.length;
  const action = data.written ? 'the files hold' : clippedToolNext ? 'the next command writes' : 'forma add --write writes';
  data.info.push('');
  do {
    lines.length -= Math.max(1, Math.min(lines.length - 1, Math.ceil(over() / 200)));
    data.diff = `${lines.join('\n')}\n`;
    data.info[data.info.length - 1] = `the diff is cut to ${lines.length} of its ${total} lines, so it cannot be applied; ${action} all of it`;
  } while (over() > 0 && lines.length > 1);
  // Shell JSON escapes every dollar in a prop name. Even the command by itself can exceed the cap.
  if (!clippedToolNext && !data.written && over() > 0) data.next = ['Run the same forma add command again with --write'];
  return data;
}

/** forma check on the app as it now is. The files are written, so a refusal of the check is its answer. */
async function checkNow(ctx: CommandContext): Promise<{ exit: ExitCode; check: CheckData | CheckRefused }> {
  try {
    const { exit, data } = await checkCommand.run({}, ctx);
    return { exit, check: data };
  } catch (err) {
    if (err instanceof CliRefusal) return { exit: err.exit, check: refusalJson(err) as unknown as CheckRefused };
    return { exit: EXIT.failure, check: { ...failureJson(failureMessage(err)), next: ['forma check'] } as unknown as CheckRefused };
  }
}

/** What both doors answer before anything is written. */
function planned(request: z.infer<typeof toolInput>, ctx: CommandContext, door: Door): { plan: AddPlan; data: AddData } {
  const plan = planAdd(request, ctx.cwd, ctx.cliVersion, door);
  const data: AddData = {
    schema: 'forma-add/1',
    ok: true,
    ...plan.added,
    written: false,
    files: plan.changes.map((c) => ({ path: displayPath(c.path, { root: plan.project.root }), action: c.before === null ? 'create' : 'edit' })),
    diff: plan.diff,
    info: plan.info,
    next: [plan.command],
    untrusted_fields: ['diff', 'files[].path'],
  };
  return { plan, data };
}

export const addCommand: CommandSpec<typeof input, AddData> = {
  name: 'add',
  summary: `Preview a page that Rust renders or an island inside a page. Apply the diff with --write. ${names}`,
  positionals: ['kind', 'name'],
  input,
  caps: { writes: true, execs: false },
  async run({ write = false, ...request }, ctx) {
    const { plan, data } = planned(request, ctx, SHELL);
    data.written = write;
    if (!write) return { exit: EXIT.ok, data: fit(data) };
    writeAllSafe(plan.project.root, inWriteOrder(plan.changes).map((c) => ({ rel: c.path, text: c.after })));
    const { exit, check } = await checkNow(ctx);
    Object.assign(data, { ok: check.ok, check, next: check.next });
    data.untrusted_fields.push(...CHECK_UNTRUSTED_FIELDS.map((field) => `check.${field}`));
    return { exit, data: fit(data) };
  },
  text: addText,
};

/**
 * The MCP tool scaffold (step 6.3): forma add's diff, from the same planner.
 * It writes nothing and has no argument that asks it to.
 */
export const scaffoldTool: CommandSpec<typeof toolInput, AddData> = {
  name: 'scaffold',
  summary: 'The diff that adds a page Rust renders (its TypeScript, build.ts and Rust lines), or an island in one. It writes nothing: apply the diff with your own edit tool, then call check',
  mcpTool: 'scaffold',
  shellCommand: 'add --help',
  input: toolInput,
  caps: { writes: false, execs: false },
  run(request, ctx) {
    const { plan, data } = planned(request, ctx, TOOL);
    const local = (args: string) => npxLine(plan.project, ctx.cwd, args);
    const clippedNext = plan.command.startsWith('forma ')
      ? local(plan.command.slice('forma '.length))
      : `Run ${local(`add island ${request.name} --write`)} with --page set to the same page argument`;
    const answer = fit({ ...data, next: ['Apply the diff with your own edit tool, then call check'] }, clippedNext);
    return { exit: EXIT.ok, data: answer };
  },
  text: addText,
};

/** The edits first, src/main.rs before admin/, and the new page file last (D60). */
function inWriteOrder(changes: readonly FileChange[]): FileChange[] {
  const rank = (c: FileChange) => (c.before === null ? 2 : c.path === 'src/main.rs' ? 0 : 1);
  return [...changes].sort((a, b) => rank(a) - rank(b));
}
