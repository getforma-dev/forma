import type { Binding } from '@babel/traverse';

/**
 * True for a binding that nothing in its own module reassigns. It does not ask
 * Babel's `binding.constant`: since @babel/traverse 7.29.16 that is false on
 * every named or default import, whose value the other module may change.
 */
export function neverReassigned(binding: Binding | undefined): binding is Binding {
  return binding !== undefined && binding.constantViolations.length === 0;
}
