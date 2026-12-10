// `forma info`, version 0: where the app is, which mode, which Forma versions are
// installed, and whether they match this CLI. Later steps add pages, routes,
// navigation groups and Rust structs (plan §5).

import { z } from 'zod';
import { CODES, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { findProject, type ProjectMode } from '../core/project.js';
import { readVersions, type Versions } from '../core/versions.js';

export interface InfoData {
  schema: 'forma-info/1';
  root: string;
  mode: ProjectMode;
  versions: Versions;
  match: boolean;
  /** Present only when the versions do not match. */
  code?: 'CLI-001';
  message?: string;
  next: string[];
}

const input = z.object({}).strict();

const LABELS: ReadonlyArray<[keyof Versions, string]> = [
  ['cli', 'cli'],
  ['core', 'core'],
  ['build', 'build'],
  ['compiler', 'compiler'],
  ['router', 'router'],
  ['forma_server', 'forma-server'],
  ['forma_ir', 'forma-ir'],
];

export const infoCommand: CommandSpec<typeof input, InfoData> = {
  name: 'info',
  summary: 'Show the app root, its mode and its Forma versions, and whether they match this CLI',
  mcpTool: 'info',
  input,
  caps: { writes: false, execs: false },
  run(_input, ctx) {
    const project = findProject(ctx.cwd);
    const report = readVersions(project, ctx.cliVersion);
    const data: InfoData = {
      schema: 'forma-info/1',
      root: project.root,
      mode: project.mode,
      versions: report.versions,
      match: report.match,
      next: report.next,
    };
    if (!report.match) {
      data.code = 'CLI-001';
      data.message = report.message;
    }
    return { exit: report.match ? EXIT.ok : CODES['CLI-001'].exit, data };
  },
  text(data) {
    const versions = LABELS.filter(([key]) => data.versions[key] !== undefined)
      .map(([key, label]) => `${label} ${data.versions[key]}`)
      .join(', ');
    const lines = [`${data.mode === 'stack' ? 'Forma Stack app' : 'Forma TypeScript-only app'} at ${data.root}`, `versions: ${versions}`];
    if (data.match) {
      lines.push('match: yes');
    } else {
      lines.push(`match: no (CLI-001 ${CODES['CLI-001'].meaning}): ${data.message}`);
      for (const line of data.next) lines.push(`next: ${line}`);
    }
    return lines.join('\n');
  },
};
