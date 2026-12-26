# Recipe: add an island to a server-rendered page

Template: minimal. An island is the interactive part of a page that Rust has already rendered; the rest of the page sends no JavaScript.

Example: a `Toggle` island on the minimal app's About page (`admin/src/about/app.tsx`), which has no island yet. `forma add island Toggle --page about --write` does sections 1 and 2 with a small island to make into yours (without `--write`, it prints the diff); where the page has another shape, it prints the code to place by hand.

## 1. The island component

```tsx
import { h, mount, activateIslands, createSignal } from '@getforma/core';

type ToggleProps = { open: boolean };

function Toggle(props: ToggleProps) {
  const [open, setOpen] = createSignal(props.open);
  return (
    <section aria-label="Details">
      <button type="button" onClick={() => setOpen(!open())}>Details</button>
      <p>{() => (open() ? 'Rendered by Rust, made interactive here.' : '')}</p>
    </section>
  );
}
```

Rules the compiler enforces:
- A signal's default is a literal or a prop (BUILD-501).
- Signal reads in JSX are functions: `{() => open()}`, never `{open()}`.
- Lists use `createList(...)`, never `.map()` in JSX (BUILD-701).
- The island's body before `return` holds signals and handlers only, because Rust renders it: a timer, `localStorage`, `onMount`, or a `createEffect` that sets or calls something is BUILD-610 there. Code that runs in the browser on load goes in an element's `ref`, which may set signals, `<section ref={() => { setOpen(localStorage.getItem('open') === 'yes'); }}>`, or at the top level of the page file.
- An attribute takes a signal read as it is, `aria-pressed={() => pressed()}`, and nothing computed: a ternary, a template string or a call there is BUILD-610, and so is a comparison or `!` of a signal that starts from a prop. Keep the attribute's own value in a signal, `createSignal('false')`, and set it in the handler. Text may be a ternary, as above.
- No HTML strings or inline scripts: pages run under a strict CSP with Trusted Types.

## 2. Use it in the page and register it

```tsx
function About() {
  return (
    <main class="page">
      <h1>About this app</h1>
      <Toggle open={false} />
    </main>
  );
}

await activateIslands({ Toggle });
mount(() => About(), '#app');
```

- Register with an object literal, `activateIslands({ Toggle })`, in the page file before `mount`.
- On a native-router page, register without `await`: `activateIslands({ Toggle });`, as that template's own pages do. With `await` there, `forma check` reports BUILD-611.
- An island's inputs are literals, the page's own props (`<Counter count={props.count} />` in the home page) or a list row's fields (section 4). Give each island its own props type; reusing the page's type makes every page field a required island input (BUILD-610 "missing declared island input").
- build.ts and `src/main.rs` do not change: the page is already in `entryPoints`, `routes` and `ssrEntryPoints`, and the page's Rust props are unchanged.

An npm widget that touches the DOM cannot render on the server (BUILD-401): wrap it, `browserOnly(Impl) as (props: Props) => HTMLElement` (3.2.0's types need the cast, TS2786 without it), and register it as an island, see [islands](islands#browser-only-components-browseronly), whose example leaves the cast out. Never use `browserOnly` just to silence a BUILD code.

## 3. Check, then done

1. In `admin/`, `forma check`; fix each finding at its file:line (`forma explain <CODE>`).
2. In `admin/`, `forma verify full` must exit 0.

The served HTML of `/about` now holds `data-forma-component="Toggle"`, and the page loads its own script. More: [islands](islands#getting-props-to-the-island) and [island-state](island-state).

## 4. A list whose rows open or are selected

Make each row an island with its own boolean. Comparing a signal with a row's field (`open() === item.id`) is BUILD-610.

```jsx
type Item = { id: number; q: string; a: string };

function Row(props: { q: string; a: string }) {
  const [open, setOpen] = createSignal(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open())}>{props.q}</button>
      {createShow(() => open(), () => <p>{props.a}</p>)}
    </div>
  );
}

function Faq(props: { items: Item[] }) {
  return <ul>{createList(() => props.items, i => i.id, i => (<li><Row q={i.q} a={i.a} /></li>) as HTMLElement)}</ul>;
}
```

Register `Row` (`activateIslands({ Row })`) and not `Faq`, which has no state. For one open row at a time, keep the open row's close function in a module-level `let` and call it before opening another.
