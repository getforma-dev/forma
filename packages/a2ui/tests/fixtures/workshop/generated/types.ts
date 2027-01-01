// Generated from catalog.ts by @getforma/a2ui/build. Do not edit.

import type { Handlers } from '@getforma/a2ui';
import type { AccessibilityAttributes, Action, ChildList, ComponentId, DataBinding, DynamicBoolean, DynamicString, FunctionCall, Metadata } from '@getforma/a2ui';

/** What it means for the reader. */
export type Tone = 'plain' | 'good' | 'warn' | 'bad';

/** The whole screen: a heading and what stands under it. */
export type PageComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Page';
  /** The heading of the screen. */
  title: DynamicString;
  /** What stands under the heading, from the top down. */
  children: ChildList;
};

/** A part of the screen with a heading of its own. */
export type GroupComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Group';
  /** The heading of the part. */
  title?: DynamicString;
  /** What is in it. */
  children: ChildList;
  /** Puts what is in it side by side. */
  across?: boolean;
};

/** A sentence for the reader. */
export type NoteComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Note';
  /** The sentence. */
  text: DynamicString;
  tone?: Tone;
};

/** One figure or word with its name, such as "Waiting" and "4". */
export type FactComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Fact';
  /** What it is. */
  label: DynamicString;
  /** The figure or the word. */
  value: DynamicString;
  tone?: Tone;
};

/** The repair jobs, one in a row. */
export type JobTableComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'JobTable';
  /** The jobs, in the order to show them. */
  jobs: { id: string; bike: string; owner: string; status: 'waiting' | 'in_work' | 'ready' | 'collected'; due?: string; price?: number }[] | DataBinding | FunctionCall;
  /** The id of the job that is open. */
  selected?: DynamicString;
  /** Raised when a person presses a row, after `selected` is written. */
  open?: Action;
};

/** A line that a person types. */
export type FieldComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Field';
  /** What to type. */
  label: DynamicString;
  /** What was typed. */
  value: DynamicString;
  /** What is typed there. */
  kind?: 'line' | 'phone' | 'email';
};

/** Lets a person choose one of a few. */
export type ChoiceComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Choice';
  /** The question. */
  label: DynamicString;
  /** What there is to choose from. */
  options: { value: string; label: string }[];
  /** The value of the chosen one. */
  chosen: DynamicString;
};

/** Something that is on or off. */
export type SwitchComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Switch';
  /** What it turns on. */
  label: DynamicString;
  /** Whether it is on. */
  on: DynamicBoolean;
};

/** A button for one of the things the workshop does. */
export type CommandComponent = {
  id: ComponentId;
  /** The catalog ID for this component, overriding any surface-level default catalogId. */
  '@catalogId'?: string;
  '@accessibility'?: AccessibilityAttributes;
  /** Optional component-level metadata for vendor extensions. */
  '@metadata'?: Metadata;
  component: 'Command';
  /** What the button says. */
  label: DynamicString;
  /** What the workshop does when it is pressed. */
  does: 'book_repair' | 'mark_ready' | 'call_owner' | 'print_ticket' | 'add_part';
  /** How much it stands out. */
  look?: 'main' | 'plain' | 'danger';
  /** Raised when a person presses the button. */
  run: Action;
};

/** The whole screen: a heading and what stands under it. */
export interface PageProps {
  /** The heading of the screen. */
  title?: string;
  /** What stands under the heading, from the top down. */
  children: string;
  domId: string;
}
export type PageHandlers = Handlers<PageProps, { title: string }, never>;

/** A part of the screen with a heading of its own. */
export interface GroupProps {
  /** The heading of the part. */
  title?: string;
  /** What is in it. */
  children: string;
  /** Puts what is in it side by side. */
  across: boolean;
  domId: string;
}
export type GroupHandlers = Handlers<GroupProps, { title: string }, never>;

/** A sentence for the reader. */
export interface NoteProps {
  /** The sentence. */
  text?: string;
  tone: 'plain' | 'good' | 'warn' | 'bad';
  domId: string;
}
export type NoteHandlers = Handlers<NoteProps, { text: string }, never>;

/** One figure or word with its name, such as "Waiting" and "4". */
export interface FactProps {
  /** What it is. */
  label?: string;
  /** The figure or the word. */
  value?: string;
  tone: 'plain' | 'good' | 'warn' | 'bad';
  domId: string;
}
export type FactHandlers = Handlers<FactProps, { label: string; value: string }, never>;

/** The repair jobs, one in a row. */
export interface JobTableProps {
  /** The jobs, in the order to show them. */
  jobs: { id: string; bike?: string; owner?: string; status?: 'waiting' | 'in_work' | 'ready' | 'collected'; due?: string; price?: number; current: boolean; state?: 'Waiting' | 'In work' | 'Ready' | 'Collected' }[];
  /** The id of the job that is open. */
  selected?: string;
  /** Raised when a person presses a row, after `selected` is written. */
  open: boolean;
  domId: string;
}
export type JobTableHandlers = Handlers<JobTableProps, { jobs: { id: string; bike?: string; owner?: string; status?: 'waiting' | 'in_work' | 'ready' | 'collected'; due?: string; price?: number }[]; selected: string }, 'open'>;

/** A line that a person types. */
export interface FieldProps {
  /** What to type. */
  label?: string;
  /** What was typed. */
  value?: string;
  /** What is typed there. */
  kind: 'line' | 'phone' | 'email';
  /** Worked out from the others. */
  type: 'text' | 'tel' | 'email';
  domId: string;
}
export type FieldHandlers = Handlers<FieldProps, { label: string; value: string }, never>;

/** Lets a person choose one of a few. */
export interface ChoiceProps {
  /** The question. */
  label?: string;
  /** What there is to choose from. */
  options: { value: string; label: string; picked: boolean }[];
  /** The value of the chosen one. */
  chosen?: string;
  domId: string;
}
export type ChoiceHandlers = Handlers<ChoiceProps, { label: string; chosen: string }, never>;

/** Something that is on or off. */
export interface SwitchProps {
  /** What it turns on. */
  label?: string;
  /** Whether it is on. */
  on: boolean;
  domId: string;
}
export type SwitchHandlers = Handlers<SwitchProps, { label: string; on: boolean }, never>;

/** A button for one of the things the workshop does. */
export interface CommandProps {
  /** What the button says. */
  label?: string;
  /** What the workshop does when it is pressed. */
  does: 'book_repair' | 'mark_ready' | 'call_owner' | 'print_ticket' | 'add_part';
  /** How much it stands out. */
  look: 'main' | 'plain' | 'danger';
  /** Raised when a person presses the button. */
  run: boolean;
  domId: string;
}
export type CommandHandlers = Handlers<CommandProps, { label: string }, 'run'>;
