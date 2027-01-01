// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import type { Handlers, PageLocale } from '@getforma/a2ui';
import type { AccessibilityAttributes, Action, Child, ComponentId, DataBinding, DynamicNumber, DynamicString, FunctionCall, Metadata } from '@getforma/a2ui';

/** How far a collection is: what came in, of what is needed. */
export type GoalComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Goal';
  /** What is collected for, such as "A new roof". */
  label: DynamicString;
  /** What came in so far. */
  raised: DynamicNumber;
  /** What is needed. */
  target: number;
  /** What is counted: money, or hours of work that members give. */
  unit?: 'euros' | 'hours';
  /** What the person is about to give. */
  amount?: DynamicNumber;
  /** Raised when a person presses the button. */
  give?: Action;
  /** One component under the bar, such as a Text that thanks the last giver. */
  note?: Child;
  /** The last gifts, the newest first. */
  gifts?: { id: string; name: string; amount: number }[] | DataBinding | FunctionCall;
};

/** How far a collection is: what came in, of what is needed. */
export interface GoalProps {
  /** What is collected for, such as "A new roof". */
  label?: string;
  /** What came in so far. */
  raised?: number;
  /** What is needed. */
  target: number;
  /** What is counted: money, or hours of work that members give. */
  unit: 'euros' | 'hours';
  /** What the person is about to give. */
  amount?: number;
  /** Raised when a person presses the button. */
  give: boolean;
  /** One component under the bar, such as a Text that thanks the last giver. */
  note: string;
  /** The last gifts, the newest first. */
  gifts: { id: string; name?: string; amount?: number }[];
  /** Worked out from the others. */
  step: number;
  /** Worked out from the others. */
  filled: number;
  domId: string;
}
export type GoalHandlers = Handlers<GoalProps, { label: string; raised: number; amount: number; gifts: { id: string; name?: string; amount?: number }[] }, 'give'>;
export interface GoalDerive {
  filled: (props: GoalProps, row: undefined, page: PageLocale) => number;
}
