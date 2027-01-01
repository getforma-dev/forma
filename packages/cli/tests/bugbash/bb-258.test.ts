// BB-258 (3.2.5 bug hunt, D.4): a tsconfig.json can write its folder as
// ${configDir}, which is what a base config that more than one app extends is
// for. The lint read the text as it stands, so it did not check a module behind
// such an alias, and said "forma found no file for it" of a file that is there
// and is bundled. As TypeScript and esbuild have it, a leading ${configDir} is
// the folder of the tsconfig.json that applies to the importing file, not of the
// config that holds the text.

import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig } from '../lint-app.js';

const importing = (...from: string[]) => from.map((name) => `import '${name}';\n`).join('');
const extending = (base: string, options: object = {}) => tsconfig(options, { extends: base });
/** The same file name beside each config: the one that is read says which folder was meant. */
const FILES = { 'src/w/c.tsx': READ_ONCE, '../src/w/c.tsx': READ_ONCE };

describe.each(DOORS)('BB-258, %s: ${configDir} in tsconfig.json', (_door, door) => {
  it.each([
    ['in its paths', '@/w/c', { 'tsconfig.json': tsconfig({ paths: { '@/*': ['${configDir}/src/*'] } }) }],
    ['in the paths of a config that it extends', '@/w/c', { 'tsconfig.json': extending('../base.json'), '../base.json': tsconfig({ paths: { '@/*': ['${configDir}/src/*'] } }) }],
    ['in the paths of a config two steps away', '@/w/c', { 'tsconfig.json': extending('./near.json'), 'near.json': extending('../base.json'), '../base.json': tsconfig({ paths: { '@/*': ['${configDir}/src/*'] } }) }],
    ['in its baseUrl', 'w/c', { 'tsconfig.json': tsconfig({ baseUrl: '${configDir}/src' }) }],
    ['in the baseUrl of a config that it extends', '@/c', { 'tsconfig.json': extending('../base.json'), '../base.json': tsconfig({ baseUrl: '${configDir}/src', paths: { '@/*': ['w/*'] } }) }],
  ])('%s: the module is read', async (_where, from, configs) => {
    const root = lintApp(importing(from), { files: { ...FILES, ...configs } });
    expect(await build(root)).toEqual({ files: ['src/w/c.tsx'] });
    expect(await check(root, door)).toMatchObject({ read: ['src/w/c.tsx'], found: [], unread: [] });
  });
});

describe('BB-258: one base, more than one folder', () => {
  it('each tsconfig.json that extends it has its own', async () => {
    const root = lintApp(importing('@/c', '../part/view'), {
      files: {
        '../base.json': tsconfig({ paths: { '@/*': ['${configDir}/own/*'] } }),
        'tsconfig.json': extending('../base.json'),
        'own/c.tsx': READ_ONCE,
        'src/part/tsconfig.json': extending('../../../base.json'),
        'src/part/view.tsx': importing('@/c'),
        'src/part/own/c.tsx': READ_ONCE,
      },
    });
    expect(await build(root)).toEqual({ files: ['own/c.tsx', 'src/part/own/c.tsx', 'src/part/view.tsx'] });
    expect(await check(root)).toMatchObject({ read: ['own/c.tsx', 'src/part/own/c.tsx'], unread: [] });
  });

  it('control: a path without it is still from the folder of the config that holds it', async () => {
    const root = lintApp(importing('@/w/c'), { files: { ...FILES, 'tsconfig.json': extending('../base.json'), '../base.json': tsconfig({ paths: { '@/*': ['./src/*'] } }) } });
    expect(await build(root)).toEqual({ files: ['../src/w/c.tsx'] });
    expect((await check(root)).data.diagnostics.map((d) => d.file)).toEqual(['src/w/c.tsx']);
  });

  // FORMA-586: it was a line, "forma found no file for it". The build's own esbuild says it now, as a finding.
  it.each(['./${configDir}/src/*', '${CONFIGDIR}/src/*'])('control: %s is not it: the build fails, and that is CHECK-001', async (target) => {
    const root = lintApp(importing('@/w/c'), { files: { ...FILES, 'tsconfig.json': tsconfig({ paths: { '@/*': [target] } }) } });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "@/w/c"'] });
    expect(await check(root)).toMatchObject({ read: [], unread: [], found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 8, 'Could not resolve "@/w/c"']] });
  });
});
