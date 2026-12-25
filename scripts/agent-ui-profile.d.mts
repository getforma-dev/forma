// Types for agent-ui-profile.mjs, for the conformance harnesses in packages/ and e2e/.
export type Side = 'engine' | 'renderer' | 'validator' | 'reader' | 'producer';
/** How strictly a case checks messages. Absent for a suite where no message is checked. */
export type Rules = 'strict' | 'streaming' | 'permissive';
export type Answer =
  | { answer: 'run'; rules?: Rules; feature: string; ticket: string }
  | { answer: 'later'; feature: string; ticket: string; reason: string; reopens: string }
  | { answer: 'declined'; feature: string; reason: string; reopens: string };
export interface SuiteEntry {
  /** Relative to the standard's `upstream/` folder. */
  path: string;
  owner: string;
  gate: string;
  cases: string[];
}
export type Outcome = 'passed' | 'failed' | 'skipped';
/** Suite path to case name to outcome. */
export type Outcomes = Record<string, Record<string, Outcome>>;
/** Ticket to suite path to case names. */
export type Pending = Record<string, Record<string, string[]>>;

/** The suites a side loads. */
export function suitesFor(side: Side): SuiteEntry[];
/** What should happen with this case on this side. Throws on a suite or a case it does not know. */
export function answerFor(side: Side, suite: string, name: string): Answer;
/** Every unexplained failure or skip and every stale pending entry, as sentences. `suites` limits the check to a part of the side. */
export function judgeRun(side: Side, outcomes: Outcomes, pending?: Pending, options?: { suites?: string[] }): string[];
/** Every case the side runs, by the ticket that makes it pass. */
export function firstPending(side: Side): Pending;
