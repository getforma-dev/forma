// What one instance draws with.
import { newBudget, resolveDynamic, type Read, type Scope } from '../engine/dynamic.js';
import type { ComponentModel } from '../engine/surface.js';
import { act } from './action.js';
import { childOf, childrenOf } from './children.js';
import type { Instance, Reference, View } from './kernel.js';
import { tracked } from './tracked.js';
import type { RenderContext } from './types.js';

/** Keeps the components it is given drawn. The kernel's own, handed in because the kernel makes the contexts. */
export type Place = (view: View, parent: Instance, name: string, references: () => readonly Reference[]) => Node;

export class Context implements RenderContext {
  readonly surfaceId: string;
  readonly componentId: string;
  readonly scope: Scope;
  private readonly model: ComponentModel;

  constructor(private readonly view: View, private readonly instance: Instance, private readonly place: Place) {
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

  action(name: string): (event?: Event) => void {
    return event => { if (!this.instance.released) act(this.view.surface, this.componentId, this.scope, name, event); };
  }

  domId(part = ''): string {
    return [this.view.idPrefix, this.componentId, this.scope.path, this.instance.suffix, part].map(encodeURIComponent).join(':');
  }

  private resolve(value: unknown, read: Read): unknown {
    if (typeof value !== 'object') return value;
    return resolveDynamic(value, {
      surface: this.view.surface, scope: this.scope, read, isUserActivated: false, inAction: false, budget: newBudget(),
      failed: error => this.view.report(error, this.instance),
    });
  }
}
