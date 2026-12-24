import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { A2UI_PROTOCOL_VERSION } from '../src/index.js';

const SCHEMA = resolve(__dirname, '../../../spec/vendor/a2ui/upstream/specification/v1_0/json/agent_to_renderer.json');

it('declares the protocol version every vendored message schema requires', () => {
  const { $defs } = JSON.parse(readFileSync(SCHEMA, 'utf8')) as { $defs: Record<string, { properties?: { version?: { const?: string } } }> };
  const versions = Object.entries($defs).filter(([name]) => name.endsWith('Message')).map(([, message]) => message.properties?.version?.const);
  expect(versions).toHaveLength(6);
  expect(new Set(versions)).toEqual(new Set([A2UI_PROTOCOL_VERSION]));
});
