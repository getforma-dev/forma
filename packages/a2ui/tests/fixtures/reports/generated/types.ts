// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import type { Handlers, PageLocale } from '@getforma/a2ui';
import type { AccessibilityAttributes, Action, Checks, ComponentId, DataBinding, DynamicString, DynamicStringList, DynamicValue, FunctionCall, Metadata } from '@getforma/a2ui';

/** What a figure means for the reader. */
export type Tone = 'good' | 'bad' | 'plain';

/** A table of figures, one row for each thing compared. */
export type SummaryTableComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'SummaryTable';
  /** The heading above the table. */
  title: DynamicString;
  /** The rows, in the order to show them. */
  rows: { id: string; label: string; total: number; tone?: 'good' | 'bad' | 'plain'; change?: { percent: number; direction: 'up' | 'down' | 'flat' } }[] | DataBinding | FunctionCall;
  /** When the figures were read. */
  asOf?: string | DataBinding | FunctionCall;
  /** The id of the selected row. */
  selected?: DynamicString;
  /** Raised when a person presses a row, after `selected` is written. */
  select?: Action;
};

/** Lets a person choose one or more periods to compare. */
export type PeriodPickerComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  /** A list of validation check rules to perform on the component. */
  '@checks'?: Checks;
  component: 'PeriodPicker';
  /** The question above the periods. */
  label?: DynamicString;
  /** Whether a person can choose more than one. */
  mode?: 'one' | 'several';
  /** The periods to choose from. */
  periods: { name: string; from: string; to?: string }[];
  /** The names of the chosen periods. */
  chosen: DynamicStringList;
  /** How many periods can be chosen at most. */
  most?: number;
  /** Shows a field that finds a period by its name. */
  searchable?: boolean;
  tone: Tone;
  /** Raised by the button under the periods. */
  apply: Action;
};

/** A line over time, drawn on a canvas. */
export type TrendComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Trend';
  /** The points, as the charting library takes them. */
  points: DynamicValue;
  tone: Tone;
};

/** A table of figures, one row for each thing compared. */
export interface SummaryTableProps {
  /** The heading above the table. */
  title?: string;
  /** The rows, in the order to show them. */
  rows: { id: string; label?: string; total?: number; tone: 'good' | 'bad' | 'plain'; change: { percent?: number; direction?: 'up' | 'down' | 'flat' }; current: boolean }[];
  /** When the figures were read. */
  asOf?: string;
  /** The id of the selected row. */
  selected?: string;
  /** Raised when a person presses a row, after `selected` is written. */
  select: boolean;
  domId: string;
}
export type SummaryTableHandlers = Handlers<SummaryTableProps, { title: string; rows: { id: string; label?: string; total?: number; tone: 'good' | 'bad' | 'plain'; change: { percent?: number; direction?: 'up' | 'down' | 'flat' } }[]; asOf: string; selected: string }, 'select'>;

/** Lets a person choose one or more periods to compare. */
export interface PeriodPickerProps {
  /** The question above the periods. */
  label?: string;
  /** Whether a person can choose more than one. */
  mode: 'one' | 'several';
  /** The periods to choose from. */
  periods: { name: string; from: string; to?: string; picked: boolean; mark: 'on' | 'off'; hidden: boolean }[];
  /** The names of the chosen periods. */
  chosen: string[];
  /** How many periods can be chosen at most. */
  most: number;
  /** Shows a field that finds a period by its name. */
  searchable: boolean;
  tone: 'good' | 'bad' | 'plain';
  /** Raised by the button under the periods. */
  apply: boolean;
  /** State of the page. */
  search: string;
  /** Worked out from the others. */
  kind: 'radio' | 'checkbox';
  invalid: boolean;
  error: string;
  hint: string;
  domId: string;
}
export type PeriodPickerHandlers = Handlers<PeriodPickerProps, { label: string; chosen: string[]; search: string }, 'apply'>;
export interface PeriodPickerDerive {
  'periods.hidden': (props: PeriodPickerProps, row: PeriodPickerProps['periods'][number], page: PageLocale) => boolean;
}
