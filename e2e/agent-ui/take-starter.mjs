// Before the first release: the starter `agent-surface` for a person, as docs/agent-ui/quickstart.md has it.
// `node <this clone>/e2e/agent-ui/take-starter.mjs <name>`, in a folder outside of the clone, makes the application
// `<name>` there, and beside it `archives`: the packages and crates of this clone, packed as a registry will have
// them. With the first release `create-app` offers the starter, and this file goes (FORMA-537).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateProjectName } from '../../packages/create-app/src/scaffold.ts';
import { takeStarter } from './starter.mjs';

const [name, ...rest] = process.argv.slice(2);
const wrong = name === undefined || rest.length > 0 ? 'Give one name for the application, as in: take-starter.mjs tip-calculator'
  : validateProjectName(name) ?? (existsSync(join(process.cwd(), name)) ? `There is a folder ${name} here already.` : null);
if (wrong) {
  console.error(wrong);
  process.exit(2);
}
try {
  const { app } = takeStarter(name, process.cwd());
  console.log(`The starter is in ${app}.`);
} catch (error) {
  // What a command printed is the reason, and the lines of this file are not.
  console.error(String(error.stderr ?? '').trim() || error.message);
  process.exit(1);
}
