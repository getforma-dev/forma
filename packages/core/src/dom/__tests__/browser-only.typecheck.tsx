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

  // So are the props of a component that can do without them.
  type Style = { tone?: string };
  const Preset = browserOnly(({ tone = 'info' }: Style = {}) => <i title={tone} />);
  const Maybe = browserOnly((props?: Style) => <i title={props?.tone} />);
  const Nullable = browserOnly((props: Style | null) => <i title={props?.tone} />);
  const Sample = browserOnly((props: Props = { title: 'Sales' }) => <canvas aria-label={props.title} />);
  const Quiet = browserOnly((props: Props = { title: 'Sales' }) => { document.title = props.title; });
  const Bare = browserOnly((props: {}) => <b>{Object.keys(props).length}</b>);
  void (<main><Preset /><Preset tone="warn" /><Maybe tone="warn" /><Nullable tone="warn" /><Sample title="Costs" /><Bare /></main>);
  void activateIslands({ Preset, Maybe, Nullable, Sample, Quiet, Bare });
  // @ts-expect-error tone is a string
  void (<Preset tone={42} />);
  // @ts-expect-error Preset has no such prop
  void (<Preset colour="red" />);
  // @ts-expect-error tone is a string here too
  void (<Maybe tone={42} />);
  // @ts-expect-error and here
  void (<Nullable tone={42} />);
  // @ts-expect-error title is required, as it is without browserOnly()
  void (<Sample />);
  // @ts-expect-error Bare has no props
  void (<Bare title="Sales" />);
  // Inside one, props are never undefined, so a direct call passes them.
  const Named = browserOnly<Style | undefined>((props) => <i title={props.tone} />);
  // @ts-expect-error props are missing
  void Named(undefined);

  // A callback prop keeps its parameter types beside untyped props.
  const Axis = browserOnly((props: { label: (n: number) => string }) => <ol><li>{props.label(1)}</li></ol>);
  void (<Axis label={(n) => n.toFixed(2)} {...library} />);
  // @ts-expect-error a number has no such method
  void (<Axis label={(n) => n.toUpperCase()} {...library} />);

  // The props of a generic component are not inferred, so name them.
  const Rows = browserOnly(<T,>(props: { items?: T[] }) => <ul>{props.items?.length}</ul>);
  const Lines = browserOnly<{ items: string[] }>(<T,>(props: { items: T[] }) => <ul>{props.items.length}</ul>);
  void (<main><Rows items={['a']} /><Lines items={['a']} /></main>);
  void activateIslands({ Axis, Rows, Lines });
  // @ts-expect-error items are strings
  void (<Lines items={[42]} />);

  // A test can stand in for browserOnly itself.
  const standIn: typeof browserOnly = (component) => component as any;
  void standIn;

  // What it renders is checked too: JSX refuses these as it does without browserOnly().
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
