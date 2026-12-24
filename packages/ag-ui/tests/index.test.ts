import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { AG_UI_PROTOCOL_VERSION } from '../src/index.js';

it('declares the protocol version of the vendored specification', () => {
  const provenance = JSON.parse(readFileSync(new URL('../../../spec/vendor/ag-ui/PROVENANCE.json', import.meta.url), 'utf8')) as { standard: string };
  expect(`AG-UI ${AG_UI_PROTOCOL_VERSION}`).toBe(provenance.standard);
});
