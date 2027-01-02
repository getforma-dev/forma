// What one instance draws with.
import { createEffect, createSignal, on, untrack } from '@getforma/core';
import { resolveAction } from '../engine/action.js';
import { LATE, newBudget, resolveDynamic, type Budget, type Evaluation, type Read, type Scope } from '../engine/dynamic.js';
import { A2uiError, reportOf } from '../engine/errors.js';
import { evaluateChecks, spend } from '../engine/functions.js';
import { readAt } from '../engine/data-model.js';
import { copyJson, isObject, jsonEquals, type Json } from '../engine/json.js';
import { isLong, resolvePath } from '../engine/pointer.js';
import type { ComponentModel } from '../engine/surface.js';
import type { ValidationResult } from '../generated/types.js';
import { FullError } from './bounds.js';
import { childOf, childrenOf } from './children.js';
import { openDialog } from './dialog.js';
import { DoubleClicks, happensElsewhere } from './double-click.js';
import type { Held, References, View } from './kernel.js';
import { wordsFor, type Messages } from './messages.js';
import { tracked } from './tracked.js';
import type { Count, PageLocale, RenderContext, WritableBinding } from './types.js';

/** Keeps the components it is given drawn. The kernel's own, handed in because the kernel makes the contexts. */
export type Place = (view: View, parent: Held, property: string, references: References) => Node;

/** A start for DOM ids that nothing else on the page has. */
export const byChance = (): string => crypto.getRandomValues(new Uint32Array(3)).join('-');

/**
 * What the DOM ids of an instance start with, or those of the view: the way from the root, because one component may
 * stand in several places, for the same row too. The way repeats the id and the row of everything around the instance,
 * so one that would get long is a number of the view instead, and what is inside goes on from there.
 */
function wayOf(view: View, instance?: Held): string {
  if (instance === undefined) {
    if (view.way === undefined) {
      const way = isLong(view.idPrefix) ? view.idPrefix : `${step(view.idPrefix)}:`;
      // The next surface may have such a long id too, so this one is told apart by chance.
      view.way = isLong(way) ? `a2ui~${byChance()}:` : way;
    }
    return view.way;
  }
  if (instance.way === undefined) {
    const { parent, property, componentId, suffix } = instance;
    const around = wayOf(view, parent);
    const way = `${around}${step(property)}:${step(componentId + suffix)}:`;
    // No way that is written out has a number there: what follows the start is the property that holds the root, which is "".
    instance.way = isLong(way) ? `${wayOf(view)}${view.numbered += 1}:` : way;
  }
  return instance.way;
}

/** One step of a DOM id. A path may hold half of a character, which cannot be encoded. */
const step = (text: string): string => encodeURIComponent(text.replace(/\p{Surrogate}/gu, '\ufffd'));

function asItIs<T>(value: unknown, count: Count): T {
  if (typeof value === 'string') count(value.length);
  return value as T;
}

export class Context implements RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: Scope;
  readonly phrasing: boolean | undefined;
  readonly verbatim: boolean | undefined;
  private readonly model: ComponentModel;
  private readonly clicks = new DoubleClicks();

  constructor(private readonly view: View, private readonly instance: Held, private readonly place: Place) {
    this.surfaceId = view.surface.id;
    this.componentId = instance.componentId;
    this.scope = instance.scope;
    this.phrasing = instance.parent?.phrasing;
    this.verbatim = view.verbatim;
    this.model = view.surface.component(instance.componentId);
  }

  prop<T>(name: string, as: (value: unknown, count: Count) => T = asItIs, rows?: boolean): () => T | undefined {
    return this.property(name, as, undefined, rows);
  }

  bind<T>(name: string, as: (value: unknown, count: Count) => T = asItIs, rows?: boolean): WritableBinding<T> {
    const { view, instance, model } = this;
    const { surface } = view;
    const [held, hold] = createSignal<{ readonly value: unknown } | undefined>(undefined);
    /** Whether something was written that `held` does not show. */
    let behind = false;
    // With a budget of its own: what a person has just typed may have used up that of the drawing, and a handler must not throw.
    const inData = (): unknown => untrack(() => this.resolve(model.property(name), path => surface.dataModel.get(path), newBudget(), () => {}));
    /** What the view gets for a value of the data. */
    const shown = (value: unknown): unknown => untrack(() => as(value, () => {}));
    /** Where a path of this component is in the data. A row may have moved. */
    const placeOf = (path: string): string => resolvePath(path, this.scope.path);
    /** What `set` wrote last. */
    let written: Words | undefined;
    const typing: Typing = {
      words: undefined,
      place: () => untrack(() => typing.words && placeOf(typing.words.path)),
      keep: () => untrack(() => {
        const { words } = typing;
        if (words === undefined || instance.released) return;
        try {
          surface.dataModel.set(placeOf(words.path), words.value);
        } catch (error) {
          this.view.report(error, instance);
        }
      }),
      stands: () => typing.words !== undefined && jsonEquals(surface.dataModel.get(placeOf(typing.words.path)) ?? null, typing.words.value),
    };
    return {
      value: this.property(name, as, held, rows),
      set: value => untrack(() => {
        written = typing.words = undefined;
        const property = model.property(name);
        if (instance.released) return false;
        if (!isObject(property) || typeof property['@path'] !== 'string') {
          if (process.env.NODE_ENV !== 'production') this.report({ code: 'DATA_ERROR', level: 'warning', path: `/${name}`, message: `Component "${this.componentId}": "${name}" is not bound to a path, so what a person enters there is lost.` });
          return false;
        }
        try {
          // Data is JSON, which has no NaN. That is what an empty or a half typed number field gives.
          const words = { path: property['@path'], value: typeof value === 'number' && !Number.isFinite(value) ? null : value as Json };
          const place = placeOf(words.path);
          surface.dataModel.set(place, words.value);
          written = words;
          // The person changed the same data elsewhere, on a touch screen without leaving the field. The later one counts.
          for (const other of view.typing) if (other.place() === place) other.words = undefined;
          behind = true;
          return true;
        } catch (error) {
          this.view.report(error, instance);
          return false;
        }
      }),
      editing(on, text) {
        if (on) {
          view.typing.add(typing);
          typing.words = text === undefined ? undefined : written;
        } else {
          typing.keep();
          typing.words = undefined;
          view.typing.delete(typing);
        }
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
    const results = this.counted((read, budget, count) => {
      const evaluation = this.evaluation(read, budget);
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
        // A result is something to keep, whatever it says, and so is each member that the standard does not name.
        count((said ?? message).length + Math.max(1, Object.keys(result).length - 3));
        return said === undefined ? result : { ...result, message: said };
      });
    });
    // Without an answer nothing was checked, and that is no reason to let a person go on.
    return () => results() ?? UNCHECKED;
  }

  asks(name: string, sentence: string): boolean {
    const { model } = this;
    const rules = model.property('@checks');
    return Array.isArray(rules) && rules.some(rule => isObject(rule) && rule.message === sentence && isObject(rule.condition)
      && (rule.condition['@call'] === 'required' || jsonEquals(rule.condition, model.property(name))));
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
    const { view: { surface, typing }, instance, model, componentId, scope } = this;
    // Resolved and dispatched before it returns, so that whatever it opens still counts as the person's own doing.
    return (event, how) => untrack(() => {
      try {
        const property = model.property(name);
        if (instance.released || property === undefined) return;
        const isOnce = how === 'once' && happensElsewhere(property, surface);
        if (isOnce && this.clicks.repeats(event, property)) return;
        // A key, and a press on a touch screen, leave the person in the field. The words there go with it.
        for (const each of typing) each.keep();
        const isUserActivated = event?.isTrusted === true;
        const action = resolveAction(property, componentId, { surface, scope, read: path => surface.dataModel.get(path), isUserActivated, inAction: true, budget: newBudget() });
        // They are sent now, so what the agent answers counts. So does what a function of the page wrote in their place.
        for (const each of typing) if (action !== undefined || !each.stands()) each.words = undefined;
        if (action !== undefined) surface.dispatch(action);
        if (isOnce) this.clicks.ran(event, property);
      } catch (error) {
        // A function that still waits for its file. The press is lost, as one is before a page has taken over.
        if (error !== LATE) surface.report(reportOf(error, componentId));
      }
    });
  }

  openDialog(dialog: HTMLDialogElement | null, pressed?: Element): void {
    if (dialog === null) return;
    // It leaves the component's element, and is still the component's.
    this.view.owners.set(dialog, this.instance);
    openDialog(this.instance, dialog, pressed);
  }

  media(address: unknown): string | undefined {
    return this.view.media(address);
  }

  get messages(): Messages | undefined {
    return this.view.messages;
  }

  get page(): PageLocale {
    return this.view.surface.environment;
  }

  adopting(): boolean {
    return this.view.adopting();
  }

  report(report: Parameters<RenderContext['report']>[0]): void {
    const { view: { surface }, componentId } = this;
    // As in View.report: whoever listens may answer with a message, and the drawing has to be done by then.
    queueMicrotask(() => surface.report({ ...report, origin: 'message', componentId }));
  }

  text(value: unknown): string {
    return this.view.text(value);
  }

  domId(part = ''): string {
    return wayOf(this.view, this.instance) + step(part);
  }

  /** A getter for a property. `held` may put another value in its place. */
  private property<T>(name: string, as: (value: unknown, count: Count) => T, held?: () => { readonly value: unknown } | undefined, rows?: boolean): () => T | undefined {
    return this.counted((read, budget, count, drop) => {
      // What the calls in it make counts while they make it. Then only what is handed on does.
      const { value } = held?.() ?? { value: this.resolve(this.model.property(name), read, budget, count, rows) };
      drop();
      return as(value, count);
    });
  }

  /**
   * A getter whose texts and rows count against what the surface holds for as long as they are its value. `drop` starts
   * the count anew. What does not fit is left out whole, and holds nothing.
   */
  private counted<T>(compute: (read: Read, budget: Budget, count: Count, drop: () => void) => T): () => T | undefined {
    const { view, instance } = this;
    const { bounds } = view;
    let characters = 0;
    let rows = 0;
    /** Of the run under way. */
    let budget: Budget;
    // Most settings hold a short text and no list, in thousands of rows: nothing here is done for a count of nothing.
    /** Gives back what was counted. An instance that has left gave everything back by itself. */
    const drop = (): void => {
      if (characters !== 0 && !instance.released) bounds.take('characters', -characters, instance.holds);
      characters = 0;
      if (rows !== 0 && !instance.released) bounds.take('rows', -rows, instance.holds);
      rows = 0;
    };
    const count: Count = (more, values = 0, lists = 0) => {
      // What is looked at is work of this drawing, whether it is kept or not. One value alone is not counted: there are
      // no more of those than settings.
      if (values !== 0) spend(budget, 'values', values);
      if (more !== 0) {
        bounds.take('characters', more, instance.holds);
        characters += more;
      }
      if (lists !== 0) {
        bounds.take('rows', lists, instance.holds);
        rows += lists;
      }
    };
    const getter = tracked(view, instance, (read, own) => {
      budget = own;
      const before = characters;
      const lists = rows;
      drop();
      try {
        return compute(read, budget, count, drop);
      } catch (error) {
        // What is refused is not drawn, so it takes no room from the others.
        drop();
        throw error;
      } finally {
        if (characters < before || rows < lists) bounds.freed();
      }
    });
    // One that ends before its instance gives its texts and rows back too.
    const { release } = getter;
    getter.release = () => {
      drop();
      release?.();
    };
    return getter;
  }

  private resolve(value: unknown, read: Read, budget: Budget, made: Count, rows?: boolean): unknown {
    // Every row of a template may be sent the same thousand options. Its length says how many rows `as` will count, so
    // where they find no room nothing is made of them first: no data is read, and the drawing has its work for the others.
    if (rows && Array.isArray(value)) made(0, 0, value.length);
    return typeof value === 'object' ? resolveDynamic(value, { ...this.evaluation(read, budget), made }) : value;
  }

  private evaluation(read: Read, budget: Budget): Evaluation {
    const { view, instance, scope } = this;
    return {
      surface: view.surface, scope, read, isUserActivated: false, inAction: false, budget, computed: view.computed,
      failed(error) {
        // A function that waits for the page. Whoever asked for it reads this, and so computes again when the page has taken over.
        if (error === LATE) return void view.adopting();
        // One binding that fails stands for nothing, and the others go on. But when the surface is full, or this drawing
        // has done all the work that it may, the setting is left out as a whole: half of it would say something else.
        if (error instanceof FullError || budget.input < 0 || budget.values < 0) throw error;
        view.report(error, instance);
      },
    };
  }
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** What a person entered, and the path that it was written to, as the agent wrote that. */
interface Words {
  readonly path: string;
  readonly value: Json;
}

/** A setting that a person is typing in. */
export interface Typing {
  /** What they typed since their last action on the surface. */
  words: Words | undefined;
  /** Where in the data they belong now. */
  place(): string | undefined;
  /** Writes it once more. Where no update has come since, that changes nothing. */
  keep(): void;
  /** Whether the data still says it. */
  stands(): boolean;
}

/** Whether a field that shows this says `text`. A field never shows a yes or no as a text, so that one is no matter. */
const reads = (shown: unknown, text: string): boolean => typeof shown === 'boolean' || ((typeof shown === 'string' || typeof shown === 'number') && String(shown) === text);

const UNCHECKED: readonly ValidationResult[] = [{ valid: false, severity: 'error' }];

/** A tracked getter for a property as it was sent, or for what is in it: `tabs/0/child`. */
function propertyAt(model: ComponentModel, name: string): () => unknown {
  const [property = '', ...way] = name.split('/');
  return () => readAt(model.property(property) as Json, way);
}
