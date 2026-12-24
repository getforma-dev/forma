// The settings of the message processor: one for each rule that upstream's strict and permissive modes and Forma's own default answer differently.
import { MAX_NESTING } from './limits.js';

/**
 * What the processor lets through. The first four and `maxDepth` are upstream's. What has no setting here is refused
 * with any settings: a message that breaks the protocol's schema or the table of a component it knows, one id twice in
 * a message, a parent or child that the catalog does not allow, a catalog the page does not have, and every cap of
 * engine/limits.ts.
 */
export interface ValidationConfig {
  /** A component type or a function that its catalog does not have. */
  readonly allowUnknownElements: boolean;
  /** A child that has not arrived. */
  readonly allowDanglingReferences: boolean;
  /** A component that cannot be reached from the root. As upstream has it, `allowMissingRoot` lets it through too. */
  readonly allowOrphanComponents: boolean;
  /** Components without a root. */
  readonly allowMissingRoot: boolean;
  /** A component that is inside itself. */
  readonly allowCycles: boolean;
  /** Whether `complete()` reports what is still unresolved. */
  readonly requireComplete: boolean;
  /** A message of a kind this version does not know. It is ignored, with a warning. */
  readonly allowUnknownMessages: boolean;
  /** A property that this version does not know, outside the components. It is ignored, with a warning. */
  readonly allowUnknownProperties: boolean;
  /** How many levels below a component others may sit. More than 50 is read as 50. */
  readonly maxDepth: number;
}

/** The default. The tree may still be arriving, and everything else must be right. */
export const FORMA_VALIDATION: ValidationConfig = Object.freeze({
  allowUnknownElements: false, allowDanglingReferences: true, allowOrphanComponents: true, allowMissingRoot: true,
  allowCycles: false, requireComplete: true, allowUnknownMessages: true, allowUnknownProperties: true, maxDepth: MAX_NESTING,
});

/** What upstream's processor does without a validation config. What it lets through is drawn as a fallback, or fails when it runs. */
export const PERMISSIVE_VALIDATION: ValidationConfig = Object.freeze({
  ...FORMA_VALIDATION, allowUnknownElements: true, allowCycles: true, requireComplete: false, allowUnknownMessages: false,
});

/** Upstream's strict settings: after every message the tree must be complete. */
export const STRICT_VALIDATION: ValidationConfig = Object.freeze({
  allowUnknownElements: false, allowDanglingReferences: false, allowOrphanComponents: false, allowMissingRoot: false,
  allowCycles: false, requireComplete: true, allowUnknownMessages: false, allowUnknownProperties: false, maxDepth: MAX_NESTING,
});

/** The whole settings for a part of them. A rule that is left out is strict, and no setting moves the cap on depth up. */
export function settingsOf(config: Partial<ValidationConfig>): ValidationConfig {
  // Written so that what is no number is the cap too.
  const { maxDepth = MAX_NESTING } = config;
  return { ...STRICT_VALIDATION, ...config, maxDepth: maxDepth < MAX_NESTING ? maxDepth : MAX_NESTING };
}
