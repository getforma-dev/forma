// How forma add's one planner speaks to each of its two doors: the shell's
// `forma add`, which has flags and may write, and the MCP tool scaffold,
// which has arguments and writes nothing.

export interface Door {
  /** An argument by its name. */
  arg(name: string): string;
  /** An argument with a value, as an example. */
  example(name: string, value: string): string;
  /** What is added, as the subject of a sentence. */
  subject(kind: 'page' | 'island'): string;
  /** The next line of a usage refusal. */
  help: string[];
  /** The next line of a refusal that prints the code to place. */
  place: string;
  /** Keep the requested route if it is free. Pass null when it too is taken. */
  otherName(route: string | null): string;
  /** The next line where a refusal's snippet is cut: the shell line that prints all of it. */
  whole(command: string): string;
  /** What lists the app's pages. */
  info: string;
  /** What becomes of the characters that the diff shows by name. */
  trueBytes: string;
}

export const SHELL: Door = {
  arg: (name) => `--${name}`,
  example: (name, value) => `--${name} ${value}`,
  subject: (kind) => `forma add ${kind}`,
  help: ['forma add --help'],
  place: 'Place the printed snippet by hand, then run forma check and forma verify full',
  otherName: (route) => route === null
    ? 'Pick another page name and an unused route: forma add page <name> --route <route>'
    : `Pick another page name: forma add page <name> --route ${route}`,
  whole: (command) => `Run ${command} without --json: it prints the whole snippet, to place by hand`,
  info: 'forma info',
  trueBytes: '--write keeps the true bytes',
};

export const TOOL: Door = {
  arg: (name) => name,
  example: (_name, value) => value,
  subject: (kind) => (kind === 'page' ? 'a page' : 'an island'),
  help: ['call scaffold with the arguments its inputSchema in tools/list names'],
  place: 'Place the snippet with your own edit tool, then call check',
  otherName: (route) => route === null
    ? 'Pick another page name and an unused route, then call scaffold again'
    : 'Pick another page name, then call scaffold again',
  // forma is no command on PATH for an agent of this door: the app's CLI, run as the server's instructions name it (mcp.ts shellLineFor).
  whole: (command) => `In your shell in admin/, run npx --offline --no-install @getforma/cli ${command.replace(/^forma /, '')}: it prints the whole snippet, to place by hand`,
  info: 'info',
  trueBytes: 'leave those as they are in the file',
};
