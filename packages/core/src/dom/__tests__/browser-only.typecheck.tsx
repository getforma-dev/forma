/**
 * Compile-only contract for a browserOnly() component in JSX (#319); nothing
 * here runs. TypeScript accepts it as a tag when the component it wraps returns
 * what JSX accepts, and checks its props. `npm run typecheck` reads this file.
 */
import { activateIslands, browserOnly, createErrorBoundary, createPortal, h } from '../../index';

type Props = { title: string; points?: number };
type Component = (props: Props) => HTMLElement;
// What an untyped chart library is to TypeScript.
declare const library: any;

function browserOnlyContracts(): void {
  const Chart = browserOnly((props: Props) => <canvas aria-label={props.title} />);
  const Clock = browserOnly(() => <time />);
  const Optional = browserOnly((props: { on: boolean }) => (props.on ? <b /> : null));
  const Typed = browserOnly<Props>((props) => <canvas aria-label={props.title} />);
  const Guarded = browserOnly((props: Props) => createErrorBoundary(() => library.render(props), () => h('p', null, props.title)));
  const Untyped = browserOnly((props: Props) => library.render(props));
  const UntypedResult = browserOnly<Props>((props) => library.render(props));
  const Imported = browserOnly(library);
  const Tree = browserOnly((props: { depth: number }) => <ul>{props.depth ? <Tree depth={props.depth - 1} /> : null}</ul>);
  // One that renders itself through h() compiles without a written return type, as on 3.2.0.
  function branch(props: { depth?: number }) {
    return h('ul', null, props.depth ? h(Branch, { depth: props.depth - 1 }) : null);
  }
  const Branch = browserOnly(branch);
  void (<main><Chart title="Sales" /><Chart title="Costs" points={3} /><Clock /><Optional on /></main>);
  void (<main><Typed title="Sales" /><Guarded title="Sales" /><Untyped title="Sales" /></main>);
  void (<main><UntypedResult title="Sales" /><Imported title="Sales" /><Tree depth={2} /><Branch /></main>);
  void activateIslands({ Chart, Clock, Optional, Typed, Guarded, Untyped, UntypedResult, Imported, Tree, Branch });

  // Props are checked.
  // @ts-expect-error title is a string
  void (<Chart title={42} />);
  // @ts-expect-error title is required
  void (<Chart />);
  // @ts-expect-error Chart has no such prop
  void (<Chart title="Sales" colour="red" />);
  // @ts-expect-error title is a string here too
  void (<Typed title={42} />);
  // @ts-expect-error props are an object
  browserOnly((title: string) => <canvas aria-label={title} />);

  // So is what it renders: JSX refuses these as it does without browserOnly().
  // They can still be registered, since activation takes them.
  const Effect = browserOnly((props: Props) => { document.title = props.title; });
  const Text = browserOnly((props: Props) => props.title);
  const Dialog = browserOnly((props: Props) => createPortal(() => h('dialog', null, props.title)));
  // @ts-expect-error it returns nothing
  void (<Effect title="Sales" />);
  // @ts-expect-error it returns a string
  void (<Text title="Sales" />);
  // @ts-expect-error it returns the portal's comment
  void (<Dialog title="Sales" />);
  void activateIslands({ Effect, Text, Dialog });

  // Called directly it is null where there is no document, so the type says so.
  const rendered: HTMLElement | DocumentFragment | null = Chart({ title: 'Sales' });
  void rendered;
  // @ts-expect-error the result can be null
  void Chart({ title: 'Sales' }).textContent;

  // Forma 3.2.0 needed a cast to render one. The documented one still compiles, whatever the component returns.
  const CastChart = browserOnly((props: Props) => <canvas aria-label={props.title} />) as Component;
  const CastEffect = browserOnly((props: Props) => { document.title = props.title; }) as Component;
  const CastDialog = browserOnly((props: Props) => createPortal(() => h('dialog', null, props.title))) as Component;
  const CastGuarded = browserOnly((props: Props) => createErrorBoundary(() => library.render(props), () => h('p', null, props.title))) as Component;
  const CastNothing = browserOnly((props: Props) => { document.title = props.title; return null; }) as Component;
  void (<main><CastChart title="Sales" /><CastEffect title="Sales" /><CastDialog title="Sales" /></main>);
  // So does a cast to a canvas, from a component that returns one and from JSX.
  type Drawn = (props: { series: number[] }) => HTMLCanvasElement;
  const draw: Drawn = (props) => Object.assign(document.createElement('canvas'), { width: props.series.length });
  const CastCanvas = browserOnly(draw) as Drawn;
  const CastJsx = browserOnly((props: { series: number[] }) => <canvas width={props.series.length} />) as Drawn;
  void (<main><CastGuarded title="Sales" /><CastNothing title="Sales" /><CastCanvas series={[1, 2]} /></main>);
  void (<CastJsx series={[1, 2]} />);
  void activateIslands({ CastChart, CastEffect, CastDialog, CastGuarded, CastNothing, CastCanvas, CastJsx });
}
void browserOnlyContracts;
