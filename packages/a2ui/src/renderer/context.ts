// What one instance draws with.
import { createEffect, createSignal, on, untrack } from '@getforma/core';
import { resolveAction } from '../engine/action.js';
import { newBudget, resolveDynamic, type Evaluation, type Read, type Scope } from '../engine/dynamic.js';
import { A2uiError, reportOf } from '../engine/errors.js';
import { evaluateChecks } from '../engine/functions.js';
import { readAt } from '../engine/data-model.js';
import { copyJson, isObject, type Json } from '../engine/json.js';
import { MAX_TEXT } from '../engine/limits.js';
import { resolvePath } from '../engine/pointer.js';
import type { ComponentModel } from '../engine/surface.js';
import type { ValidationResult } from '../generated/types.js';
import { childOf, childrenOf } from './children.js';
import { openDialog } from './dialog.js';
import { DoubleClicks, happensElsewhere } from './double-click.js';
import type { Held, References, View } from './kernel.js';
import { wordsFor, type Messages } from './messages.js';
import { tracked } from './tracked.js';
import type { Count, RenderContext, WritableBinding } from './types.js';

/** Keeps the components it is given drawn. The kernel's own, handed in because the kernel makes the contexts. */
export type Place = (view: View, parent: Held, property: string, references: References) => Node;

function asItIs<T>(value: unknown, count: Count): T {
  if (typeof value === 'string') count(value.length);
  return value as T;
}

export class Context implements RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: Scope;
  private readonly model: ComponentModel;
  private readonly clicks = new DoubleClicks();

  constructor(private readonly view: View, private readonly instance: Held, private readonly place: Place) {
    this.surfaceId = view.surface.id;
    this.componentId = instance.componentId;
    this.scope = instance.scope;
    this.model = view.surface.component(instance.componentId);
  }

  prop<T>(name: string, as: (value: unknown, count: Count) => T = asItIs): () => T | undefined {
    return this.property(name, as);
  }

  bind<T>(name: string, as: (value: unknown, count: Count) => T = asItIs): WritableBinding<T> {
    const { view: { surface }, instance, model } = this;
    const [held, hold] = createSignal<{ readonly value: unknown } | undefined>(undefined);
    /** Whether something was written that `held` does not show. */
    let behind = false;
    const inData = (): unknown => untrack(() => this.resolve(model.property(name), path => surface.dataModel.get(path), () => {}));
    /** What the view gets for a value of the data. */
    const shown = (value: unknown): unknown => untrack(() => as(value, () => {}));
    return {
      value: this.property(name, as, held),
      set: value => untrack(() => {
        const property = model.property(name);
        if (instance.released) return false;
        if (!isObject(property) || typeof property['@path'] !== 'string') {
          if (process.env.NODE_ENV !== 'production') this.report({ code: 'DATA_ERROR', level: 'warning', path: `/${name}`, message: `Component "${this.componentId}": "${name}" is not bound to a path, so what a person enters there is lost.` });
          return false;
        }
        try {
          // Data is JSON, which has no NaN. That is what an empty or a half typed number field gives.
          surface.dataModel.set(resolvePath(property['@path'], this.scope.path), typeof value === 'number' && !Number.isFinite(value) ? null : value as Json);
          behind = true;
          return true;
        } catch (error) {
          this.view.report(error, instance);
          return false;
        }
      }),
      editing(on, text) {
        const value = inData();
        if (text !== undefined && !reads(shown(value), text)) return false;
        const late = behind && text === undefined;
        behind = false;
        // A copy, because the data is changed in place.
        hold(on ? { value: copyJson(value) } : undefined);
        return late;
      },
    };
  }

  checks(): () => readonly ValidationResult[] {
    const { messages } = this;
    const results = this.counted((read, count) => {
      const evaluation = this.evaluation(read);
      /** The package's own sentences, each with what a person is told in its place. Why a rule could not be worked out is for the report. */
      const ours = new Map([[wordsFor('email').text, wordsFor('email', messages).text]]);
      const failed = (error: unknown): void => {
        ours.set(reportOf(error).message, wordsFor('unchecked', messages).text);
        evaluation.failed?.(error);
      };
      const { validationResults } = evaluateChecks(this.model.property('@checks'), { ...evaluation, failed });
      return validationResults.map(result => {
        const { message = '' } = result;
        const said = ours.get(message);
        count((said ?? message).length);
        return said === undefined ? result : { ...result, message: said };
      });
    });
    // Without an answer nothing was checked, and that is no reason to let a person go on.
    return () => results() ?? UNCHECKED;
  }

  has(name: string): () => boolean {
    return tracked(this.view, this.instance, () => this.model.has(name)) as () => boolean;
  }

  awaited(name: string): () => boolean {
    const isThere = this.prop(name, value => value !== undefined && value !== null);
    return () => isThere() !== true && !this.view.surface.isSettled(this.componentId);
  }

  child(name: string, now = propertyAt(this.model, name)): Node {
    return this.place(this.view, this.instance, name, childOf(this.instance, now));
  }

  children(name: string, now = propertyAt(this.model, name)): Node {
    return this.place(this.view, this.instance, name, childrenOf(this.view, this.instance, now));
  }

  rows<T>(source: () => T): () => T {
    const [rows, setRows] = createSignal(source());
    const write = (): void => setRows(() => source());
    createEffect(on(source, () => this.view.commit(write), { defer: true }));
    return rows;
  }

  action(name: string): (event?: Event, how?: 'once') => void {
    const { view: { surface }, instance, model, componentId, scope } = this;
    // Resolved and dispatched before it returns, so that whatever it opens still counts as the person's own doing.
    return (event, how) => untrack(() => {
      try {
        const property = model.property(name);
        if (instance.released || property === undefined) return;
        const isOnce = how === 'once' && happensElsewhere(property, surface);
        if (isOnce && this.clicks.repeats(event, property)) return;
        const isUserActivated = event?.isTrusted === true;
        const action = resolveAction(property, componentId, { surface, scope, read: path => surface.dataModel.get(path), isUserActivated, inAction: true, budget: newBudget() });
        if (action !== undefined) surface.dispatch(action);
        if (isOnce) this.clicks.ran(event, property);
      } catch (error) {
        surface.report(reportOf(error, componentId));
      }
    });
  }

  openDialog(dialog: HTMLDialogElement | null): void {
    if (dialog === null) return;
    // It leaves the component's element, and is still the component's.
    this.view.owners.set(dialog, this.instance);
    openDialog(this.instance, dialog);
  }

  media(address: unknown): string | undefined {
    return this.view.media(address);
  }

  get messages(): Messages | undefined {
    return this.view.messages;
  }

  adopting(): boolean {
    return this.view.adopting();
  }

  report(report: Parameters<RenderContext['report']>[0]): void {
    const { view: { surface }, componentId } = this;
    // As in View.report: whoever listens may answer with a message, and the drawing has to be done by then.
    queueMicrotask(() => surface.report({ ...report, origin: 'message', componentId }));
  }

  domId(part = ''): string {
    // The way from the root, because one component may stand in several places, for the same row too.
    const steps = [part];
    for (let at: Held | undefined = this.instance; at !== undefined; at = at.parent) steps.unshift(at.property, at.componentId + at.suffix);
    // A path may hold half of a character, which cannot be encoded.
    return [this.view.idPrefix, ...steps].map(step => encodeURIComponent(step.replace(/\p{Surrogate}/gu, '\ufffd'))).join(':');
  }

  /** A getter for a property. `held` may put another value in its place. */
  private property<T>(name: string, as: (value: unknown, count: Count) => T, held?: () => { readonly value: unknown } | undefined): () => T | undefined {
    return this.counted((read, count, again) => {
      // What the calls in it make counts while they make it. Then only what is handed on does.
      const { value } = held?.() ?? { value: this.resolve(this.model.property(name), read, count) };
      again();
      return as(value, count);
    });
  }

  /** A getter whose texts count against what the surface draws for as long as they are its value. `again` starts the count anew. */
  private counted<T>(compute: (read: Read, count: Count, again: () => void) => T): () => T | undefined {
    const { view, instance } = this;
    let held = 0;
    const hold = (characters: number): void => {
      view.characters += characters - held;
      instance.characters += characters - held;
      held = characters;
    };
    const count: Count = characters => {
      hold(held + characters);
      if (view.characters <= MAX_TEXT) return;
      // What is refused is not drawn, so it takes no room from the others.
      hold(0);
      throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `Surface "${this.surfaceId}" draws more than ${MAX_TEXT} characters of text. The rest is left out.`);
    };
    return tracked(view, instance, read => {
      hold(0);
      return compute(read, count, () => hold(0));
    });
  }

  private resolve(value: unknown, read: Read, made: Count): unknown {
    return typeof value === 'object' ? resolveDynamic(value, { ...this.evaluation(read), made }) : value;
  }

  private evaluation(read: Read): Evaluation {
    const { view, instance, scope } = this;
    return { surface: view.surface, scope, read, isUserActivated: false, inAction: false, budget: view.budget, failed: error => view.report(error, instance) };
  }
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** Whether a field that shows this says `text`. A field never shows a yes or no as a text, so that one is no matter. */
const reads = (shown: unknown, text: string): boolean => typeof shown === 'boolean' || ((typeof shown === 'string' || typeof shown === 'number') && String(shown) === text);

const UNCHECKED: readonly ValidationResult[] = [{ valid: false, severity: 'error' }];

/** A tracked getter for a property as it was sent, or for what is in it: `tabs/0/child`. */
function propertyAt(model: ComponentModel, name: string): () => unknown {
  const [property = '', ...way] = name.split('/');
  return () => readAt(model.property(property) as Json, way);
}
