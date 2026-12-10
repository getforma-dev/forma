#!/usr/bin/env node
import prompts from 'prompts';
import * as fs from 'node:fs';
import { isatty } from 'node:tty';
import { TEMPLATE_INFO, TEMPLATES, validateProjectName } from './scaffold';
import { CreateAppError, createApp, detectPackageManager } from './create-app';

// ── Colored output helpers ─────────────────────────────────────────────

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

// ── Main ───────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  // --help / -h
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
${bold('create-forma-app')} — Scaffold a full-stack Forma application

${bold('Usage:')}
  npx @getforma/create-app ${cyan('[project-name]')} ${dim('[options]')}

${bold('Options:')}
  --template ${cyan('<name>')}  Template to use (${TEMPLATES.join(', ')})
  --help, -h         Show this help message
  --version, -v      Show version
  --dry-run          Preview without creating files
  --json             Print one JSON result to stdout (forma-create-app/1);
                     human-readable text goes to stderr

${bold('Templates:')}
${TEMPLATES.map((t) => `  ${cyan(t.padEnd(9))}  ${TEMPLATE_INFO[t]!.description}`).join('\n')}

${bold('Examples:')}
  npx @getforma/create-app my-app
  npx @getforma/create-app my-app --template dashboard
  npx @getforma/create-app my-app --template minimal
`);
    process.exit(0);
  }

  // --version / -v
  if (args.includes('--version') || args.includes('-v')) {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(pkg.version);
    process.exit(0);
  }

  const isDryRun = args.includes('--dry-run');
  // --json: stdout carries exactly one JSON result; everything a person would
  // read, prompts included, goes to stderr.
  // Verified by: tests/agent.test.ts > "--json prints one forma-create-app/1 result on stdout and the human text on stderr"
  const json = args.includes('--json');
  const say = json ? console.error : console.log;
  const promptOut = json ? { stdout: process.stderr } : {};

  // Parse --template flag. The value is consumed by index so that a project
  // name equal to the template name (`create-app minimal --template minimal`)
  // is still recognised as the project name.
  const templateArgIdx = args.indexOf('--template');
  let templateArg: string | null = null;
  if (templateArgIdx !== -1) {
    const value = args[templateArgIdx + 1];
    if (value === undefined || value.startsWith('--')) {
      console.error(`--template needs a value. Available: ${TEMPLATES.join(', ')}`);
      process.exit(1);
    }
    if (!TEMPLATES.includes(value)) {
      console.error(`Invalid template "${value}". Available: ${TEMPLATES.join(', ')}`);
      process.exit(1);
    }
    templateArg = value;
  }

  // ── Project name ──

  say();
  say(bold('  Forma') + dim(' — Create a new full-stack application'));
  say();

  const templateValueIdx = templateArgIdx === -1 ? -1 : templateArgIdx + 1;
  const positional = args.filter(
    (a, i) => !a.startsWith('--') && i !== templateValueIdx,
  );

  // Without a terminal nobody can answer a prompt, and an agent's open stdin
  // would leave it waiting forever. Name every missing input and exit 2.
  // Verified by: tests/agent.test.ts > "exits 2 naming the missing flags when stdin is not a TTY, instead of prompting"
  if (!isatty(0)) {
    const missing: string[] = [];
    if (!positional[0]) missing.push('<project-name> (the first argument)');
    if (!templateArg) missing.push(`--template <${TEMPLATES.join('|')}>`);
    if (missing.length) {
      console.error(
        `Missing ${missing.join(' and ')}. stdin is not a terminal, so create-app cannot ask for ${missing.length > 1 ? 'them' : 'it'}.\n` +
          `Pass every input as an argument, e.g. create-app my-app --template minimal`,
      );
      process.exit(2);
    }
  }

  const projectName =
    positional[0] ||
    (await prompts({ type: 'text', name: 'value', message: 'Project name?', ...promptOut })).value;

  const nameError = validateProjectName(projectName ?? '');
  if (nameError) {
    console.error(nameError);
    process.exit(1);
  }

  // ── Template selection ──

  const template = templateArg
    ? templateArg
    : (await prompts({
        type: 'select',
        name: 'template',
        message: 'Template?',
        choices: TEMPLATES.map((t) => ({
          title: TEMPLATE_INFO[t]!.title,
          description: TEMPLATE_INFO[t]!.description,
          value: t,
        })),
        ...promptOut,
      })).template;

  if (!template || !TEMPLATES.includes(template)) {
    console.error('Template selection required.');
    process.exit(1);
  }

  // ── Scaffold ──

  const pm = detectPackageManager();
  let result;
  try {
    result = await createApp({
      name: projectName,
      template,
      dryRun: isDryRun,
      packageManager: pm,
      log: (message) => {
        say();
        say(dim(`  ${message}`));
      },
    });
  } catch (err) {
    if (!(err instanceof CreateAppError)) throw err;
    console.error(err.code === 'DESTINATION_EXISTS' ? `\n  ${err.message}\n` : err.message);
    process.exit(1);
  }

  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

  if (isDryRun) {
    say(`${dim('[dry-run]')} Would create ${cyan(projectName)} with template: ${cyan(template)}`);
    return;
  }

  // ── Success output ──

  const runCmd = pm === 'npm' ? 'npm run' : pm;

  say();
  say(green('  ✓') + bold(` Created ${projectName}`));
  say();
  say(dim('  Next steps:'));
  say();
  say(`  ${cyan('cd')} ${projectName}`);
  say();
  say(dim('  # Build the frontend'));
  say(`  ${cyan('cd')} admin`);
  // `npm ci` installs exactly admin/package-lock.json and never writes it; a
  // plain `npm install` may rewrite the shipped lockfile (npm 10 and 11 both
  // rewrite the dashboard's), leaving an untouched project modified.
  // Verified by: tests/scaffold.test.ts > "tells an npm user to install with npm ci, which leaves the shipped lockfile as it is"
  if (pm === 'npm') {
    say(`  ${cyan('npm')} ci`);
  } else {
    say(dim(`  # ${pm} does not read package-lock.json; \`npm ci\` installs the tested versions`));
    say(`  ${cyan(pm)} install`);
  }
  say(`  ${cyan(runCmd)} build`);
  say(`  ${cyan('cd')} ..`);
  say();
  say(dim('  # Start the Rust server'));
  say(`  ${cyan('cargo')} run`);
  say();
  say(dim(`  Open ${cyan('http://localhost:3000')}`));
  say();

  if (template === 'dashboard') {
    say(dim('  This dashboard demonstrates:'));
    say(dim('  • 4 pages with createShow routing + History API (no router library)'));
    say(dim('  • 8 Rust JSON API routes — unauthenticated, localhost-only by default'));
    say(dim('  • createFetch, createSignal, createShow, createComputed, createList, createEffect'));
    say(dim('  • Hand-rolled SVG chart, command palette (Cmd+K), Tailwind CSS v4'));
    say();
  } else if (template === 'native-router') {
    say(dim('  Native navigation is enabled by the generated group bootstrap.'));
    say(dim('  The layout counter persists between Home and About; links also work without JavaScript.'));
    say(dim('  Rebuild admin/ and restart the Rust server after source changes.'));
    say();
  } else {
    say(dim('  Server-side rendering:'));
    say(dim(`  • ${runCmd} build:ssr  in admin/ — the server then renders the page from IR`));
    say();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
