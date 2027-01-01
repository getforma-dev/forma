// What a server leaves in the place of a component that it has no view of: the empty, hidden box that a page
// describes with `h('div', { hidden: true })` while it takes over (docs/design/agent-ui/SSR.md, section 2).
// `emit.mjs` beside it compiles this to `src/ssr/box.ir`, which the crate holds.
import { h } from '@getforma/core';

export function Box() {
  return <div hidden></div>;
}
