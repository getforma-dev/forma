// AS-12: what is in the browser's top layer covers the whole page, the label of a surface too. Our code puts nothing
// there. A film gets there by the browser's own control, when a person asks for it: e2e/media.spec.ts.
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

/** Every way in, by a call, an attribute or the command of a button, and the window that stands over all others. */
const WAYS_IN = /\w*(?:fullscreen|showModal|show-modal|popover|pictureInPicture)\w*/gi;
const PACKAGES = resolve(import.meta.dirname, '../../..');
const waysIn = async (source: string): Promise<string[]> => new TextDecoder().decode((await bundle(source)).code).match(WAYS_IN) ?? [];

it('no code of a page puts anything over the whole page', async () => {
  const files = ['a2ui/src/index.ts', 'a2ui/src/basic.ts', 'a2ui/src/adopt.ts', 'a2ui/src/conversation.ts', 'a2ui/src/approvals.ts', 'a2ui-data/src/index.ts'];
  for (const file of files) expect([file, await waysIn(`export * from ${JSON.stringify(resolve(PACKAGES, file))};`)]).toEqual([file, []]);
  // What it looks for is found where it stands.
  expect(await waysIn('export const open = (dialog, film) => { dialog.showModal(); film.requestFullscreen(); dialog.popover = "auto"; };')).toEqual(['showModal', 'requestFullscreen', 'popover']);
});
