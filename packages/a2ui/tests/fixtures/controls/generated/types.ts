// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import type { Handlers, PageLocale } from '@getforma/a2ui';
import type { AccessibilityAttributes, Checks, Child, ChildList, ComponentId, DataBinding, DynamicBoolean, DynamicNumber, DynamicString, DynamicStringList, FunctionCall, Metadata } from '@getforma/a2ui';

/** A line of text that a person can change. */
export type EntryComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  /** A list of validation check rules to perform on the component. */
  '@checks'?: Checks;
  component: 'Entry';
  /** What to enter. */
  label: DynamicString;
  /** What was entered. */
  value: DynamicString;
  /** Hides what is typed. */
  secret?: boolean;
};

/** A question with one line for its answer. */
export type QuestionComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  /** A list of validation check rules to perform on the component. */
  '@checks'?: Checks;
  component: 'Question';
  /** What is asked. */
  question: DynamicString;
  /** What was answered. */
  answer?: DynamicString;
};

/** A number that a person can change. */
export type AmountComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Amount';
  /** What to enter. */
  label: DynamicString;
  /** What was entered. */
  value: DynamicNumber;
};

/** A number that a person picks on a scale. */
export type LevelComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Level';
  /** What to pick. */
  label: DynamicString;
  /** What was picked. */
  value: DynamicNumber;
  /** Where the scale starts. */
  min?: number;
  /** Where it ends. */
  max?: number;
  /** How many steps it has. */
  steps?: number;
};

/** Where something was read. */
export type ReferenceComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Reference';
  /** What was read. */
  name: DynamicString;
  /** Where it is. */
  link?: DynamicString;
  /** Whether there is a name. */
  named?: DynamicBoolean;
  /** The name once more. */
  copy?: DynamicString;
};

/** A film and a sound. */
export type PlayerComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Player';
  /** Where the film is. */
  film: DynamicString;
  /** A picture to show before it starts. */
  still?: DynamicString;
  /** Where the sound is. */
  sound: DynamicString;
  /** Whether the Tab key passes them by. */
  skipped?: boolean;
};

/** Parts of a form, one shown at a time. */
export type SectionsComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Sections';
  /** The parts, in order. */
  sections: { title: DynamicString; child: Child }[];
};

/** Parts of a form, one below the other. */
export type PanelsComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Panels';
  /** The parts, in order. */
  panels: { id: string; title: DynamicString; body: Child; notes?: ChildList }[];
  /** What stands under all of them. */
  footer?: Child[];
};

/** A part of a form that opens over the others. */
export type PopupComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Popup';
  /** What the button that opens it says. */
  title: DynamicString;
  /** What is in it. */
  content: Child;
};

/** A picture, and smaller ones to choose from. */
export type PhotoComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Photo';
  /** Where the picture is. */
  source: DynamicString;
  /** What it shows. */
  words?: DynamicString;
  /** The smaller ones. */
  others?: { id: string; source: string }[] | DataBinding | FunctionCall;
};

/** Everything about one order. */
export type SheetComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Sheet';
  /** What was ordered. */
  title: DynamicString;
  /** What it is. */
  kind?: 'order';
  /** What it is weighed in. */
  unit?: 'kg';
  /** How many. */
  count?: number | DataBinding | FunctionCall;
  /** What it costs. */
  price?: DynamicNumber;
  /** How big it is. */
  size?: ('small' | 'large') | DataBinding | FunctionCall;
  /** How to colour it. */
  tone?: 'good' | 'bad' | 'plain';
  /** Whether it is paid. */
  paid?: DynamicBoolean;
  /** Whether the lines are shown. */
  open?: boolean;
  /** Words to find it by. */
  tags?: DynamicStringList;
  /** Who bought it. */
  buyer?: { name: string; age?: number } | DataBinding | FunctionCall;
  /** What is in it. */
  lines?: { id: string; text?: string; amount: number; tone?: 'good' | 'bad' | 'plain'; sent?: boolean; by?: { name: string; tone?: 'good' | 'bad' }; seal?: 'sealed'; marks?: number[]; steps?: { text: string }[] }[] | DataBinding | FunctionCall;
};

/** A line of text that a person can change. */
export interface EntryProps {
  /** What to enter. */
  label?: string;
  /** What was entered. */
  value?: string;
  /** Hides what is typed. */
  secret: boolean;
  /** Worked out from the others. */
  type: 'password' | 'text';
  /** Worked out from the others. */
  length: number;
  invalid: boolean;
  error: string;
  hint: string;
  domId: string;
}
export type EntryHandlers = Handlers<EntryProps, { label: string; value: string }, never>;
export interface EntryDerive {
  length: (props: EntryProps, row: undefined, page: PageLocale) => number;
}

/** A question with one line for its answer. */
export interface QuestionProps {
  /** What is asked. */
  question?: string;
  /** What was answered. */
  answer?: string;
  /** Worked out from the others. */
  needs: string;
  invalid: boolean;
  error: string;
  hint: string;
  domId: string;
}
export type QuestionHandlers = Handlers<QuestionProps, { question: string; answer: string }, never>;
export interface QuestionDerive {
  needs: (props: QuestionProps, row: undefined, page: PageLocale) => string;
}

/** A number that a person can change. */
export interface AmountProps {
  /** What to enter. */
  label?: string;
  /** What was entered. */
  value?: number;
  /** Worked out from the others. */
  given: boolean;
  domId: string;
}
export type AmountHandlers = Handlers<AmountProps, { label: string; value: number }, never>;
export interface AmountDerive {
  given: (props: AmountProps, row: undefined, page: PageLocale) => boolean;
}

/** A number that a person picks on a scale. */
export interface LevelProps {
  /** What to pick. */
  label?: string;
  /** What was picked. */
  value?: number;
  /** Where the scale starts. */
  min: number;
  /** Where it ends. */
  max: number;
  /** How many steps it has. */
  steps?: number;
  /** Worked out from the others. */
  step: string;
  domId: string;
}
export type LevelHandlers = Handlers<LevelProps, { label: string; value: number }, never>;
export interface LevelDerive {
  step: (props: LevelProps, row: undefined, page: PageLocale) => string;
}

/** Where something was read. */
export interface ReferenceProps {
  /** What was read. */
  name?: string;
  /** Where it is. */
  link?: string;
  /** Whether there is a name. */
  named: boolean;
  /** The name once more. */
  copy?: string;
  domId: string;
}
export type ReferenceHandlers = Handlers<ReferenceProps, { name: string; link: string; named: boolean; copy: string }, never>;

/** A film and a sound. */
export interface PlayerProps {
  /** Where the film is. */
  film?: string;
  /** A picture to show before it starts. */
  still?: string;
  /** Where the sound is. */
  sound?: string;
  /** Whether the Tab key passes them by. */
  skipped: boolean;
  /** Worked out from the others. */
  stop: number;
  domId: string;
}
export type PlayerHandlers = Handlers<PlayerProps, { film: string; still: string; sound: string }, never>;

/** Parts of a form, one shown at a time. */
export interface SectionsProps {
  /** The parts, in order. */
  sections: { key: string; title?: string; child: string; selected: boolean }[];
  /** State of the page. */
  open: string;
  domId: string;
}
export type SectionsHandlers = Handlers<SectionsProps, { open: string }, never>;

/** Parts of a form, one below the other. */
export interface PanelsProps {
  /** The parts, in order. */
  panels: { id: string; title?: string; body: string; notes: string }[];
  /** What stands under all of them. */
  footer: string;
  domId: string;
}
export type PanelsHandlers = Handlers<PanelsProps, {}, never>;

/** A part of a form that opens over the others. */
export interface PopupProps {
  /** What the button that opens it says. */
  title?: string;
  /** What is in it. */
  content: string;
  /** State of the page. */
  open: boolean;
  domId: string;
}
export type PopupHandlers = Handlers<PopupProps, { title: string; open: boolean }, never>;

/** A picture, and smaller ones to choose from. */
export interface PhotoProps {
  /** Where the picture is. */
  source?: string;
  /** What it shows. */
  words?: string;
  /** The smaller ones. */
  others: { id: string; source?: string }[];
  domId: string;
}
export type PhotoHandlers = Handlers<PhotoProps, { source: string; words: string; others: { id: string; source?: string }[] }, never>;

/** Everything about one order. */
export interface SheetProps {
  /** What was ordered. */
  title?: string;
  /** What it is. */
  kind?: 'order';
  /** What it is weighed in. */
  unit: 'kg';
  /** How many. */
  count?: number;
  /** What it costs. */
  price?: number;
  /** How big it is. */
  size?: 'small' | 'large';
  /** How to colour it. */
  tone: 'good' | 'bad' | 'plain';
  /** Whether it is paid. */
  paid: boolean;
  /** Whether the lines are shown. */
  open: boolean;
  /** Words to find it by. */
  tags: string[];
  /** Who bought it. */
  buyer: { name?: string; age?: number };
  /** What is in it. */
  lines: { id: string; text?: string; amount?: number; tone: 'good' | 'bad' | 'plain'; sent: boolean; by: { name?: string; tone: 'good' | 'bad' }; seal?: 'sealed'; marks: number[]; steps: { key: string; text?: string }[]; tagged: boolean; shade: number; long: boolean }[];
  domId: string;
}
export type SheetHandlers = Handlers<SheetProps, { title: string; count: number; price: number; size: 'small' | 'large'; paid: boolean; tags: string[]; buyer: { name?: string; age?: number }; lines: { id: string; text?: string; amount?: number; tone: 'good' | 'bad' | 'plain'; sent: boolean; by: { name?: string; tone: 'good' | 'bad' }; seal?: 'sealed'; marks: number[]; steps: { key: string; text?: string }[] }[] }, never>;
export interface SheetDerive {
  'lines.long': (props: SheetProps, row: SheetProps['lines'][number], page: PageLocale) => boolean;
}
