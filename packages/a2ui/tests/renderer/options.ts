// How strictly a test's processor judges messages. The renderer must stand what upstream's permissive settings let through.
import type { Rules } from '../../../../scripts/agent-ui-profile.mjs';
import { PERMISSIVE_VALIDATION, STRICT_VALIDATION, type ValidationConfig } from '../../src/engine.js';

export const optionsFor = (rules: Rules | undefined): { validation: ValidationConfig } => ({ validation: rules === 'strict' ? STRICT_VALIDATION : PERMISSIVE_VALIDATION });
