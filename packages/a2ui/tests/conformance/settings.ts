// The validation settings a case names, as CONFORMANCE.md "Rules for a case with no mark" reads them.
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import * as engine from '../../src/engine.js';
import type { Fields } from './suites.js';

/**
 * FORMA-477 exports the presets and FORMA-554 makes the processor follow them. Until then the engine has no settings:
 * the processor does what upstream's permissive column says, and a case that expects more of it is pending.
 */
const { STRICT_VALIDATION, PERMISSIVE_VALIDATION } = engine as unknown as Record<string, Fields | undefined>;

export function settingsFor(rules: Rules | undefined): { validation?: Fields } {
  const preset = rules === 'permissive' ? PERMISSIVE_VALIDATION : STRICT_VALIDATION;
  if (preset === undefined) return {};
  if (rules !== 'streaming') return { validation: preset };
  return { validation: { ...preset, allowDanglingReferences: true, allowOrphanComponents: true, allowMissingRoot: true } };
}

/** The preset of one row, for a case that is about the settings and nothing else. */
export function requirePreset(name: 'STRICT_VALIDATION' | 'PERMISSIVE_VALIDATION'): Fields {
  const preset = { STRICT_VALIDATION, PERMISSIVE_VALIDATION }[name];
  if (preset === undefined) throw new Error(`the engine does not export ${name} yet`);
  return preset;
}
