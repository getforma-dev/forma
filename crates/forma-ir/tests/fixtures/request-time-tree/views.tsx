// The components of the request-time tree tests (FORMA-509). Each is compiled to a module of its own by emit.mjs.
// A child position is a string setting placed as text: the server's caller names its slot, and fills it.
import { createList, createShow, createSignal, h } from '@getforma/core';

export function Card(props: { child: string }) {
  return <div class="card">{props.child}</div>;
}

export function Column(props: { children: string; align: string }) {
  return <div class="column" data-align={() => props.align}>{props.children}</div>;
}

export function List(props: { children: string }) {
  return <div class="list">{props.children}</div>;
}

export function Row(props: { children: string }) {
  return <div class="row">{props.children}</div>;
}

export function Label(props: { text: string }) {
  return <span class="label">{() => props.text}</span>;
}

// A child position in each row of the component's own keyed list, inside a part that comes and goes.
export function Tabs(props: { tabs: { key: string; title: string; open: boolean; child: string }[] }) {
  return (
    <div class="tabs">
      <div role="tablist" data-control="">
        {createList(() => props.tabs, tab => tab.key, tab => <button type="button" role="tab">{() => tab.title}</button>)}
      </div>
      {createList(() => props.tabs, tab => tab.key, tab => <div>{createShow(() => tab.open, () => <div role="tabpanel">{tab.child}</div>)}</div>)}
    </div>
  );
}

// The control is not the root: what a caller says about the control goes on the element with the mark.
export function Field(props: { label: string; value: string }) {
  return <label class="field"><span>{() => props.label}</span><input data-control="" value={() => props.value} /></label>;
}

// A child position where a browser reads text and keeps no element.
export function Note(props: { child: string }) {
  return <label class="note"><textarea>{props.child}</textarea></label>;
}

// A child position in each branch of a conditional, and a setting with a default, which the module holds as a constant.
export function Panel(props: { open: boolean; child: string; empty: string; title?: string }) {
  const [title] = createSignal(props.title ?? 'Untitled');
  return (
    <section class="panel">
      <h2>{() => title()}</h2>
      {createShow(() => props.open, () => <div class="body">{props.child}</div>, () => <div class="empty">{props.empty}</div>)}
    </section>
  );
}
