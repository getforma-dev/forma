/**
 * Forma DOM - browserOnly(): the browser-only marker (DR-1, L-1)
 *
 * Wraps a component that renders in the browser alone. `@getforma/compiler`
 * (0.3.7 and later) recognises `const X = browserOnly(Impl)` by name and emits
 * X as a registered island whose server output is its empty host element with
 * its declared props; the browser activates it like any island and renders the
 * component there. One name, so a search finds every use.
 */

/** What JSX accepts from a component: an HTML element, a fragment, or `null` for nothing. */
type Rendered = HTMLElement | DocumentFragment | null;

/**
 * A browser-only component. Called with props, it renders `Impl`, as in a
 * client-rendered tree; registered in `activateIslands`, it is called with the
 * compiler-bound projected props and renders `Impl` from those props. `R` is
 * what either call returns.
 *
 * An alias, not an interface: the package does not export this name, and a
 * project that emits declarations can write out only an alias (TS4023).
 *
 * `E['el']` is an `HTMLElement`, spelled so that two things compile. With
 * `el: HTMLElement`, TypeScript refuses `browserOnly(Impl) as typeof Impl`, which
 * Forma 3.2.0 needed, when `Impl` returns a canvas and has a prop such as
 * `data: number[]` (TS2352). With `<E extends HTMLElement>(el: E, …)`, a callback
 * prop beside `{...props}` of type `any` loses its parameter types (TS7006).
 */
export type BrowserOnlyComponent<P, R = unknown> = {
  (props: P): R;
  <E extends { el: HTMLElement }>(el: E['el'], props: Record<string, unknown> | null): R;
};

/**
 * Mark a component as rendering in the browser alone.
 *
 * ```ts
 * import { activateIslands, browserOnly } from '@getforma/core';
 *
 * // chart.tsx: declared once, at the top level of a module.
 * export const Chart = browserOnly((props: { title: string }) => <canvas aria-label={props.title} />);
 *
 * // The page renders <Chart title="Sales" /> where the chart goes; the server
 * // sends its empty host and the matching declared head-state occurrence.
 * // The entry registers it under the name it is rendered with:
 * activateIslands({ Chart });
 * ```
 *
 * `activateIslands` finds the host empty and renders the component in its
 * place, with its validated declared props. Called as a component, in
 * a client-rendered page, it renders `component(props)`. Where there is no
 * document (Node rendering), it renders nothing: the subtree is the browser's.
 *
 * Verified by: src/dom/__tests__/browser-only.test.ts
 *
 * TypeScript accepts it as a JSX tag, with the same props, when `component`
 * returns an HTML element, a fragment or `null`. One that returns anything else
 * can still be registered; its result stays `unknown`, which JSX refuses.
 *
 * Verified by: src/dom/__tests__/browser-only.typecheck.tsx
 */
export function browserOnly<P extends object | null | undefined>(
  component: (props: Exclude<P, null | undefined>) => Rendered,
): BrowserOnlyComponent<Exclude<P, null | undefined>, Rendered>;
// In both, `P` admits `undefined` and `null` for a component whose props can be left
// out, such as `(props?: Props) => …`. With `P extends object` alone, TypeScript
// would infer nothing there, and the tag would take any prop.
//
// The result here is `unknown` spelled out. If it said `unknown`, TypeScript would
// pick this overload for a result typed `any`, and JSX would refuse the tag. A
// project without `strict` needs `void` too, to register one that returns nothing.
export function browserOnly<P extends object | null | undefined>(
  component: (props: Exclude<P, null | undefined>) => {} | null | undefined | void,
): BrowserOnlyComponent<Exclude<P, null | undefined>>;
export function browserOnly<P extends object>(
  component: (props: P) => unknown,
): BrowserOnlyComponent<P> {
  function rendered(this: unknown, first?: unknown, second?: unknown): unknown {
    if (typeof document === 'undefined') return null;
    // Legacy direct two-argument calls remain accepted here. Compiled SSR
    // registration wrappers invoke the component with one projected argument.
    if (arguments.length >= 2 && typeof Element !== 'undefined' && first instanceof Element) {
      return component((second ?? {}) as P);
    }
    return component(first as P);
  }
  return rendered as BrowserOnlyComponent<P>;
}
