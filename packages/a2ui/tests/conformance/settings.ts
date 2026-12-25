// The validation settings a case names, as CONFORMANCE.md "Rules for a case with no mark" reads them.
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import { PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from '../../src/engine.js';

export function settingsFor(rules: Rules | undefined): ValidationConfig {
  if (rules === 'permissive') return PERMISSIVE_VALIDATION;
  if (rules !== 'streaming') return STRICT_VALIDATION;
  return { ...STRICT_VALIDATION, allowDanglingReferences: true, allowOrphanComponents: true, allowMissingRoot: true };
}
