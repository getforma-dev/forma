/** The look of the panel, inside its own shadow root. No rule of the page reaches it, and none of these leaves it. */
export const STYLE = `
:host { all: initial; color-scheme: light dark; }
* { box-sizing: border-box; font: inherit; color: inherit; }
[hidden] { display: none !important; }
.whole {
  --line: color-mix(in oklab, CanvasText 22%, Canvas); --edge: color-mix(in oklab, CanvasText 55%, Canvas); --quiet: color-mix(in oklab, CanvasText 72%, Canvas);
  --soft: color-mix(in oklab, CanvasText 7%, Canvas); --bad: light-dark(#a3201a, #ffb4ab); --chosen: light-dark(#dbe5ff, #26365f);
  position: fixed; inset-inline: 0; inset-block-end: 0; z-index: 2147483647; pointer-events: none; display: flex; flex-direction: column; align-items: start;
  font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: CanvasText; text-align: start; direction: ltr;
}
.whole > * { pointer-events: auto; }
button, select, input { min-block-size: 24px; }
button, select { border: 1px solid var(--edge); border-radius: 4px; background: Canvas; padding: 2px 8px; cursor: pointer; }
button:hover { background: var(--soft); }
button:disabled { border-style: dashed; color: var(--quiet); cursor: default; }
:focus-visible { outline: 2px solid CanvasText; outline-offset: -2px; }
.open { margin: 8px; box-shadow: 0 1px 6px rgb(0 0 0 / .3); }
.panel { inline-size: 100%; block-size: 44vh; display: flex; flex-direction: column; background: Canvas; border-block-start: 2px solid var(--edge); }
.panel[data-size=tall] { block-size: 88vh; }
.bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 4px 8px; border-block-end: 1px solid var(--line); }
.tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-inline-end: auto; }
.tabs button { border-color: transparent; border-block-end: 2px solid transparent; border-radius: 0; }
.tabs [aria-selected=true] { border-block-end-color: CanvasText; font-weight: 700; }
.tab { flex: 1; min-block-size: 0; display: flex; flex-direction: column; }
.tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 4px 8px; border-block-end: 1px solid var(--line); }
.tools:not(:has(> :not(:empty))) { display: none; }
.tools + p { padding: 0 8px 6px; }
.split { flex: 1; min-block-size: 0; display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
.side { overflow: auto; padding: 8px 12px; border-inline-start: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; }
.side > * { flex: none; }
.side > button { align-self: start; }
@media (max-width: 700px) { .split { grid-template: minmax(0, 1fr) minmax(0, 1fr) / minmax(0, 1fr); } .side { border-inline-start: 0; border-block-start: 1px solid var(--line); } }
h2 { margin: 0; font-weight: 700; overflow-wrap: anywhere; }
p { margin: 0; max-inline-size: 90ch; overflow-wrap: anywhere; }
label { display: flex; gap: 6px; align-items: center; }
.list { overflow: auto; position: relative; block-size: 100%; min-block-size: 0; }
.side .list { block-size: auto; max-block-size: 60vh; border: 1px solid var(--line); }
.room { position: relative; min-inline-size: 100%; }
.row { position: absolute; inset-inline: 0; display: flex; gap: 12px; align-items: center; padding-inline: 8px; white-space: pre; overflow: clip; cursor: default; }
.row > span { flex: none; max-inline-size: 60ch; overflow: hidden; text-overflow: ellipsis; unicode-bidi: isolate; }
.row > span:last-child { flex: 1; max-inline-size: none; min-inline-size: 0; }
.row:hover { background: var(--soft); }
.row[aria-selected=true] { background: var(--chosen); }
.list:focus-visible .row[aria-selected=true] { outline: 1px solid CanvasText; outline-offset: -1px; }
.row[data-mark=bad] { color: var(--bad); }
.row[data-mark=quiet] { color: var(--quiet); }
.table { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 16px; margin: 0; }
.table dt { color: var(--quiet); } .table dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.none { padding: 12px; color: var(--quiet); }
iframe { inline-size: 100%; block-size: 100%; border: 0; border-inline-start: 1px solid var(--line); background: Canvas; }
@media (forced-colors: active) { .row[aria-selected=true], .tabs [aria-selected=true] { forced-color-adjust: none; background: Highlight; color: HighlightText; } }
@media print { .whole { display: none; } }
`;
