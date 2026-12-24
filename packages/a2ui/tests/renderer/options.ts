// How strictly a test's processor judges messages. The renderer must stand what upstream's permissive settings let through.
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import * as engine from '../../src/engine.js';

/** FORMA-477 exports the presets and FORMA-554 makes the processor follow them. Until then there is nothing to set. */
const { STRICT_VALIDATION, PERMISSIVE_VALIDATION } = engine as unknown as Record<string, object | undefined>;

export function optionsFor(rules: Rules | undefined): { validation?: object } {
  const validation = rules === 'strict' ? STRICT_VALIDATION : PERMISSIVE_VALIDATION;
  return validation === undefined ? {} : { validation };
}
