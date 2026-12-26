// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import type { Handlers, PageLocale } from '@getforma/a2ui';
import type { AccessibilityAttributes, Action, ComponentId, DataBinding, DynamicBoolean, DynamicString, FunctionCall, Metadata } from '@getforma/a2ui';

/** The relative weight of this component within a Row or Column. */
export type Weight = number;

/** A table that the application placed. */
export type Dataset = {
  /** The columns, in order. */
  columns: { key: string; label: string; kind?: 'text' | 'number' | 'date'; unit?: string; sorted?: 'none' | 'ascending' | 'descending' }[];
  /** The rows, in the order to show them. */
  rows: { key: string; name?: string; cells: { value?: number; text?: string }[] }[];
  /** How many rows there are in all, when these are the first of more. */
  total?: number;
  /** When the data was read. */
  asOf?: string;
  /** Where it is from, in a few words. */
  source?: string;
};

/** One number that matters, with its name and its change from the period before. */
export type FigureComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Figure';
  /** What the number is, in a few words. */
  label: DynamicString;
  /** Bind it to a figure under /app. */
  figure: { value: number; text?: string; unit?: string; previous?: number; period?: string; good?: 'up' | 'down' | 'neither'; asOf?: string } | DataBinding | FunctionCall;
  weight?: Weight;
};

/** Rows and columns of data that the application placed. */
export type TableComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Table';
  /** What is shown, in a few words. */
  title: DynamicString;
  /** Bind it to a table under /app. */
  data: Dataset | DataBinding | FunctionCall;
  /** The key of the column to sort by. */
  sortBy?: DynamicString;
  /** Whether the largest is to come first. */
  descending?: DynamicBoolean;
  /** Raised after a press on a heading. */
  sort?: Action;
  /** Raised by the button under the rows, which is there while `total` says that there are more. */
  more?: Action;
  weight?: Weight;
};

/** One number that matters, with its name and its change from the period before. */
export interface FigureProps {
  /** What the number is, in a few words. */
  label?: string;
  /** Bind it to a figure under /app. */
  figure: { value?: number; text?: string; unit?: string; previous?: number; period?: string; good: 'up' | 'down' | 'neither'; asOf?: string };
  weight?: number;
  /** Worked out from the others. */
  said: string;
  /** Worked out from the others. */
  change: string;
  /** Worked out from the others. */
  below: string;
  /** Worked out from the others. */
  rest: string;
  /** Worked out from the others. */
  dir: string;
  /** Worked out from the others. */
  unit: string;
  /** Worked out from the others. */
  direction: string;
  /** Worked out from the others. */
  tone: string;
  /** Worked out from the others. */
  read: string;
  /** Worked out from the others. */
  lang: string;
  domId: string;
}
export type FigureHandlers = Handlers<FigureProps, { label: string; figure: { value?: number; text?: string; unit?: string; previous?: number; period?: string; good: 'up' | 'down' | 'neither'; asOf?: string } }, never>;
export interface FigureDerive {
  said: (props: FigureProps, row: undefined, page: PageLocale) => string;
  change: (props: FigureProps, row: undefined, page: PageLocale) => string;
  below: (props: FigureProps, row: undefined, page: PageLocale) => string;
  rest: (props: FigureProps, row: undefined, page: PageLocale) => string;
  dir: (props: FigureProps, row: undefined, page: PageLocale) => string;
  unit: (props: FigureProps, row: undefined, page: PageLocale) => string;
  direction: (props: FigureProps, row: undefined, page: PageLocale) => string;
  tone: (props: FigureProps, row: undefined, page: PageLocale) => string;
  read: (props: FigureProps, row: undefined, page: PageLocale) => string;
  lang: (props: FigureProps, row: undefined, page: PageLocale) => string;
}

/** Rows and columns of data that the application placed. */
export interface TableProps {
  /** What is shown, in a few words. */
  title?: string;
  /** Bind it to a table under /app. */
  data: { columns: { key: string; label?: string; kind: 'text' | 'number' | 'date'; unit?: string; sorted: 'none' | 'ascending' | 'descending' }[]; rows: { key: string; name?: string; cells: { key: string; value?: number; text?: string; said: string }[]; said: string }[]; total?: number; asOf?: string; source?: string };
  /** The key of the column to sort by. */
  sortBy?: string;
  /** Whether the largest is to come first. */
  descending: boolean;
  /** Raised after a press on a heading. */
  sort: boolean;
  /** Raised by the button under the rows, which is there while `total` says that there are more. */
  more: boolean;
  weight?: number;
  /** Worked out from the others. */
  places: string;
  /** Worked out from the others. */
  count: string;
  /** Worked out from the others. */
  offer: string;
  /** Worked out from the others. */
  whole: boolean;
  /** Worked out from the others. */
  hint: string;
  /** Worked out from the others. */
  read: string;
  /** Worked out from the others. */
  lang: string;
  domId: string;
}
export type TableHandlers = Handlers<TableProps, { title: string; data: { columns: { key: string; label?: string; kind: 'text' | 'number' | 'date'; unit?: string; sorted: 'none' | 'ascending' | 'descending' }[]; rows: { key: string; name?: string; cells: { key: string; value?: number; text?: string }[] }[]; total?: number; asOf?: string; source?: string }; sortBy: string; descending: boolean }, 'sort' | 'more'>;
export interface TableDerive {
  'data.rows.said': (props: TableProps, row: TableProps['data']['rows'][number], page: PageLocale) => string;
  'data.rows.cells.said': (props: TableProps, row: TableProps['data']['rows'][number]['cells'][number], page: PageLocale) => string;
  places: (props: TableProps, row: undefined, page: PageLocale) => string;
  count: (props: TableProps, row: undefined, page: PageLocale) => string;
  offer: (props: TableProps, row: undefined, page: PageLocale) => string;
  whole: (props: TableProps, row: undefined, page: PageLocale) => boolean;
  hint: (props: TableProps, row: undefined, page: PageLocale) => string;
  read: (props: TableProps, row: undefined, page: PageLocale) => string;
  lang: (props: TableProps, row: undefined, page: PageLocale) => string;
}
