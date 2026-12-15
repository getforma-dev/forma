// The island that forma add writes: what `add page --island` puts in a new
// page, and `add island` in one that is there.

/** A name an island may have: PascalCase, as the plan's section 10 bounds it. */
const ISLAND = /^[A-Z][A-Za-z0-9]{0,40}$/;

export function isIslandName(name: string): boolean {
  return ISLAND.test(name);
}

/** Whether JavaScript has the name for something that the build needs: a component of that name is none to it (BUILD-610). The others, such as Map and Date, build. */
export function isTakenByJavaScript(name: string): boolean {
  return name === 'Promise';
}

/** The island component, without a line after it. `createSignal` is the page's own name for it. */
export function islandLines(name: string, createSignal = 'createSignal'): string[] {
  return [
    `type ${name}Props = { open: boolean };`,
    '',
    `function ${name}(props: ${name}Props) {`,
    `  const [open, setOpen] = ${createSignal}(props.open);`,
    '  return (',
    `    <section aria-label="${name}">`,
    `      <button type="button" onClick={() => setOpen(!open())}>${name}</button>`,
    "      <p>{() => (open() ? 'Open' : 'Closed')}</p>",
    '    </section>',
    '  );',
    '}',
  ];
}

/** The island in a page. */
export function islandUse(name: string): string {
  return `<${name} open={false} />`;
}

/** The line that registers the page's islands. */
export function activateLine(name: string, opts: { activateIslands?: string; awaited: boolean }): string {
  return `${opts.awaited ? 'await ' : ''}${opts.activateIslands ?? 'activateIslands'}({ ${name} });`;
}
