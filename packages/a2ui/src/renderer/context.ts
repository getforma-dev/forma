// What one instance draws with.
import { createEffect, createSignal, on, untrack } from '@getforma/core';
import { resolveAction } from '../engine/action.js';
import { newBudget, resolveDynamic, type Read, type Scope } from '../engine/dynamic.js';
import { reportOf } from '../engine/errors.js';
import type { ComponentModel } from '../engine/surface.js';
import { childOf, childrenOf } from './children.js';
import type { Held, Reference, View } from './kernel.js';
import { tracked } from './tracked.js';
import type { RenderContext } from './types.js';

/** Keeps the components it is given drawn. The kernel's own, handed in because the kernel makes the contexts. */
export type Place = (view: View, parent: Held, property: string, references: () => readonly Reference[]) => Node;

export class Context implements RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: Scope;
  private readonly model: ComponentModel;

  constructor(private readonly view: View, private readonly instance: Held, private readonly place: Place) {
    this.surfaceId = view.surface.id;
    this.componentId = instance.componentId;
    this.scope = instance.scope;
    this.model = view.surface.component(instance.componentId);
  }

  prop<T>(name: string, as: (value: unknown) => T = value => value as T): () => T | undefined {
    return tracked(this.view, this.instance, read => as(this.resolve(this.model.property(name), read)));
  }

  has(name: string): () => boolean {
    return tracked(this.view, this.instance, () => this.model.has(name)) as () => boolean;
  }

  child(name: string): Node {
    return this.place(this.view, this.instance, name, childOf(this.view, this.instance, name));
  }

  children(name: string): Node {
    return this.place(this.view, this.instance, name, childrenOf(this.view, this.instance, name));
  }

  rows<T>(source: () => readonly T[]): () => readonly T[] {
    const [rows, setRows] = createSignal(source());
    const write = (): void => setRows(() => source());
    createEffect(on(source, () => this.view.commit(write), { defer: true }));
    return rows;
  }

  action(name: string): (event?: Event) => void {
    const { view: { surface }, instance, model, componentId, scope } = this;
    // Resolved and dispatched before it returns, so that whatever it opens still counts as the person's own doing.
    return event => untrack(() => {
      try {
        const property = model.property(name);
        if (instance.released || property === undefined) return;
        const isUserActivated = event?.isTrusted === true;
        const action = resolveAction(property, componentId, { surface, scope, read: path => surface.dataModel.get(path), isUserActivated, inAction: true, budget: newBudget() });
        if (action !== undefined) surface.dispatch(action);
      } catch (error) {
        surface.report(reportOf(error, componentId));
      }
    });
  }

  domId(part = ''): string {
    // The way from the root, because one component may stand in several places, for the same row too.
    const steps = [part];
    for (let at: Held | undefined = this.instance; at !== undefined; at = at.parent) steps.unshift(at.property, at.componentId + at.suffix);
    return [this.view.idPrefix, ...steps].map(encodeURIComponent).join(':');
  }

  private resolve(value: unknown, read: Read): unknown {
    if (typeof value !== 'object') return value;
    return resolveDynamic(value, {
      surface: this.view.surface, scope: this.scope, read, isUserActivated: false, inAction: false, budget: newBudget(),
      failed: error => this.view.report(error, this.instance),
    });
  }
}
