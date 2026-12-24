// Metadata: what an extension of the standard adds to a surface, a component or an action. It is kept as it was sent, and only its keys are held to a rule.
import { check } from '../../../shared/check.js';
import { A2UI_SCHEMA, METADATA } from '../generated/schema.js';
import type { Metadata } from '../generated/types.js';
import { A2uiError, describeIssue } from './errors.js';
import { copyJson, isObject, own } from './json.js';

/** A copy of what an application attaches to an action. Throws VALIDATION_FAILED for anything but `extensions` whose keys are identifiers. A message is held to the same table by `checkMessage`. */
export function metadataFor(metadata: unknown, componentId: string): Metadata {
  const [issue] = check(A2UI_SCHEMA, METADATA, metadata);
  if (issue !== undefined) throw new A2uiError('VALIDATION_FAILED', describeIssue(issue, `/metadata${issue.path}`), { path: `/metadata${issue.path}`, componentId });
  return copyJson(metadata) as Metadata;
}

/**
 * One of Forma's own extensions: `dev_getforma_<name>`, when it is an object of version 1. The prefix is Forma's alone.
 * Any other version is ignored, as a peer ignores an extension that it does not know.
 */
export function formaExtension(metadata: Metadata | undefined, name: string): Readonly<Record<string, unknown>> | undefined {
  const extension = own(metadata?.extensions ?? {}, `dev_getforma_${name}`);
  return isObject(extension) && extension.version === 1 ? extension : undefined;
}
