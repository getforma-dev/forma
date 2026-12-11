// BB-153, its cost (the review of round 5): TypeScript in a worker of its own
// made `forma check` on a small app up to 0.2 s slower. It runs beside the
// compiler now: check asks for the types layer before the compiler layer, and
// takes its answer, or its refusal, where it did.

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { CliRefusal } from '../../src/core/codes.js';
import { freshToolchain, type Toolchain } from '../../src/core/toolchain.js';
import type { TypesLayer } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const RAN: TypesLayer = { state: 'ran', info: ['the line of the types layer'], diagnostics: [] };
const refusal = (which: string) => new CliRefusal('CLI-002', which, []);

/** Runs check with the layers' starts noted in `asked`; a layer given a refusal ends in it. */
async function check(args: { noTypes?: boolean } = {}, refused: { compiler?: CliRefusal; types?: CliRefusal } = {}) {
  const asked: string[] = [];
  const toolchain: Toolchain = {
    ...freshToolchain,
    compiler: async (npmDir) => {
      asked.push('compiler');
      // Long enough for a refusal of the types layer to be there first.
      await new Promise((resolve) => setImmediate(resolve));
      if (refused.compiler) throw refused.compiler;
      return freshToolchain.compiler(npmDir);
    },
    types: {
      layer: async () => {
        asked.push('types');
        if (refused.types) throw refused.types;
        return RAN;
      },
      close: async () => {},
    },
  };
  const answer = await Promise.resolve(checkCommand.run(args, { cwd: makeCheckApp(tempDir()), cliVersion: ownVersion(), toolchain })).catch((err: unknown) => err);
  return { asked, answer };
}

describe('BB-153: the types layer runs beside the compiler layer', () => {
  it('check asks for the types layer once, before the compiler layer, and answers with both', async () => {
    const { asked, answer } = await check();
    expect(asked).toEqual(['types', 'compiler']);
    expect(answer).toMatchObject({ data: { layers: { compiler: 'ran', types: 'ran' } } });
    expect((answer as { data: { info: string[] } }).data.info).toContain(RAN.info[0]);
  });

  it('--no-types asks for none', async () => {
    const { asked, answer } = await check({ noTypes: true });
    expect(asked).toEqual(['compiler']);
    expect(answer).toMatchObject({ data: { layers: { types: 'skipped' } } });
  });

  it('a refusal of the types layer is the run’s, after the compiler layer; one of both layers is the compiler layer’s', async () => {
    expect((await check({}, { types: refusal('types') })).answer).toMatchObject({ code: 'CLI-002', message: 'types' });
    expect((await check({}, { types: refusal('types'), compiler: refusal('compiler') })).answer).toMatchObject({ code: 'CLI-002', message: 'compiler' });
  });
});
