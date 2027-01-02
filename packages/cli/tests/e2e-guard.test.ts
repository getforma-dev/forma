// The bug bash harness's coverage guard (FORMA-395): every command in the
// command table needs a scenario in scripts/e2e-table.mjs, so a new command
// cannot ship without one. The e2e itself (scripts/e2e.mjs) needs the npm
// registry and runs in the cli-e2e workflow.

import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/core/commands.js';
import { APPS, COMMAND_APPS, coverageProblems, PLANTS, PRIMARY_APPS, ROWS } from '../scripts/e2e-table.mjs';

type Row = {
  id: string;
  app: string;
  command: string;
  door: string;
  launch: string;
  plant?: string;
  group: string;
  expect: { exit: number; codes?: string[]; findings?: string[] };
};
const rows = ROWS as unknown as Row[];
const table = COMMANDS.map((c) => ({ name: c.name, mcpTool: c.mcpTool }));

describe('e2e coverage guard', () => {
  it('passes on the commands in this build', () => {
    expect(coverageProblems(table)).toEqual([]);
  });

  it('fails on a command that has no scenario', () => {
    const problems: string[] = coverageProblems([...table, { name: 'fake' }]);
    for (const app of PRIMARY_APPS as string[]) expect(problems).toContain(`fake: no clean scenario on ${app} (a main-group row with exit 0)`);
    expect(problems).toContain('fake: no fault scenario (a row asserting a code or refusal on a non-zero exit)');
  });

  it('fails when a command loses its only fault rows', () => {
    const copy = rows.filter((r) => !(r.command === 'explain' && r.expect.exit !== 0));
    expect(coverageProblems(table, copy)).toEqual(['explain: no fault scenario (a row asserting a code or refusal on a non-zero exit)']);
  });

  it('fails when one primary app loses its clean row for a command', () => {
    const copy = rows.filter((r) => !(r.app === 'dashboard' && r.command === 'check' && r.group === 'main' && r.expect.exit === 0 && !r.plant));
    expect(coverageProblems(table, copy)).toEqual(['check: no clean scenario on dashboard (a main-group row with exit 0)']);
  });

  it('fails on a check row that expects codes but names no findings', () => {
    const copy = rows.map((r) => (r.id === 'minimal/check/BUILD-610/json' ? { ...r, expect: { ...r.expect, findings: undefined } } : r));
    expect(coverageProblems(table, copy)).toEqual(['minimal/check/BUILD-610/json: a check row that expects codes names its findings (<file>:L:C CODE)']);
  });

  it('asks for an mcp-door row per MCP tool once the build has the mcp command', () => {
    const problems: string[] = coverageProblems(table, rows.filter((r) => r.door !== 'mcp'));
    expect(table.map((c) => c.name)).toContain('mcp');
    expect(problems).toContain('mcp: the build has the MCP door but no row goes through it');
    for (const c of table.filter((c) => c.mcpTool)) expect(problems).toContain(`${c.name}: MCP tool ${c.mcpTool} has no clean mcp-door scenario (exit 0, no plant)`);
  });

  it('asks for a clean mcp-door row per tool: a faulty row does not count (D58.3)', () => {
    // minimal/mcp/check/BUILD-610 stays, but it plants a fault and exits 2.
    expect(rows.some((r) => r.door === 'mcp' && r.command === 'check' && r.id !== 'native-router/mcp/check')).toBe(true);
    const copy = rows.filter((r) => r.id !== 'native-router/mcp/check');
    expect(copy.length).toBe(rows.length - 1);
    expect(coverageProblems(table, copy)).toEqual(['check: MCP tool check has no clean mcp-door scenario (exit 0, no plant)']);
  });

  it('asks for a CLI-015 refusal row for forma mcp itself', () => {
    const copy = rows.filter((r) => !(r.command === 'mcp' && r.door !== 'mcp'));
    expect(coverageProblems(table, copy)).toEqual(['mcp: no CLI-015 refusal row (forma mcp from a bin outside <root>/admin/node_modules, exit 3)']);
  });

  it('asks for agents\' clean rows on the Stack apps only, and new\'s in the cli-host (COMMAND_APPS)', () => {
    expect(COMMAND_APPS).toEqual({ agents: ['minimal', 'native-router', 'dashboard'], new: ['cli-host'], add: ['minimal', 'native-router'] });
    expect(rows.some((r) => r.command === 'agents' && r.app === 'ts-only' && r.expect.exit === 3 && r.expect.codes?.includes('CLI-003'))).toBe(true);
    const noDashboard = rows.filter((r) => r.id !== 'dashboard/agents/clean');
    expect(coverageProblems(table, noDashboard)).toEqual(['agents: no clean scenario on dashboard (a main-group row with exit 0)']);
    const noNew = rows.filter((r) => !/^cli-host\/new\/(?:clean|native-router|dashboard)$/.test(r.id));
    expect(coverageProblems(table, noNew)).toEqual(['new: no clean scenario on cli-host (a main-group row with exit 0)']);
  });

  it('rejects a row with an unknown app, door, launch, plant or exit', () => {
    const bad = { ...rows[0], id: 'bad', app: 'nope', door: 'carrier-pigeon', launch: 'telnet', plant: 'nothing', expect: { exit: 1 } };
    expect(coverageProblems(table, [...rows, bad])).toEqual([
      'bad: unknown app nope',
      'bad: unknown door carrier-pigeon',
      'bad: unknown launch telnet',
      'bad: unknown plant nothing',
      'bad: expect.exit must be 0, 2 or 3',
    ]);
  });

  it('runs every primary app through both launch lines and both CLI doors, and every plant is used', () => {
    for (const app of PRIMARY_APPS as string[]) {
      const mine = rows.filter((r) => r.app === app && r.door !== 'mcp');
      expect(new Set(mine.map((r) => r.launch))).toEqual(new Set(['npx', 'node']));
      expect(new Set(mine.map((r) => r.door))).toEqual(new Set(['cli-json', 'cli-text']));
    }
    expect(new Set(rows.flatMap((r) => (r.plant ? [r.plant] : [])))).toEqual(new Set(Object.keys(PLANTS)));
    expect(new Set(rows.map((r) => r.app))).toEqual(new Set(Object.keys(APPS)));
  });
});
