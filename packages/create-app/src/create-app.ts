/**
 * `createApp()`: the scaffolder as a library, for callers with no terminal,
 * such as `forma new` and coding agents. The `create-app` bin is a thin shell
 * around it, so both create the same tree.
 *
 * It never prompts and never prints. Every input is an option; a refusal is a
 * thrown `CreateAppError` whose `code` names the reason, and success returns
 * the same object `create-app --json` prints.
 *
 * Verified by: tests/agent.test.ts > "createApp() creates the same tree as the bin"
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  NEVER_COPY,
  applicationName,
  TEMPLATES,
  placeCargoLockRoot,
  replacePlaceholders,
  restoreGitignores,
  validateProjectName,
} from './scaffold';

/** The `schema` value of every result. A breaking change to the shape bumps it. */
export const CREATE_APP_RESULT_SCHEMA = 'forma-create-app/1';

/** The templates `createApp()` accepts. */
export const CREATE_APP_TEMPLATES: readonly string[] = TEMPLATES;

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface CreateAppOptions {
  /** Project name: the directory and the crate name. Validated as the CLI does. */
  name: string;
  /** One of `CREATE_APP_TEMPLATES`. */
  template: string;
  /** Directory the project is created in. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Validate and report what would be created, writing nothing. */
  dryRun?: boolean;
  /** Package manager the `next` steps name. Defaults to the one running this process. */
  packageManager?: PackageManager;
  /** Progress messages for a person, e.g. "Scaffolding project...". Never called with results. */
  log?: (message: string) => void;
}

/** One command to run after scaffolding, in the directory it must run in. */
export interface CreateAppNextStep {
  /** Absolute directory to run `command` in. */
  cwd: string;
  command: string;
}

export interface CreateAppResult {
  schema: typeof CREATE_APP_RESULT_SCHEMA;
  /** Absolute path of the project directory. */
  dir: string;
  template: string;
  versions: {
    /** Version of @getforma/create-app that made the project. */
    createApp: string;
    /** Locked version of each @getforma package `admin/package.json` names. */
    npm: Record<string, string>;
    /** Locked version of each forma-* crate in `Cargo.lock`. */
    crates: Record<string, string>;
  };
  /** Every file in the project (or that would be, on a dry run), relative, POSIX-separated, sorted; `.git/` excluded. */
  files: string[];
  /** What to run next, in order. */
  next: CreateAppNextStep[];
}

export type CreateAppErrorCode = 'INVALID_NAME' | 'INVALID_TEMPLATE' | 'TEMPLATE_MISSING' | 'DESTINATION_EXISTS';

/** A refusal: nothing was written. */
export class CreateAppError extends Error {
  readonly code: CreateAppErrorCode;
  constructor(code: CreateAppErrorCode, message: string) {
    super(message);
    this.name = 'CreateAppError';
    this.code = code;
  }
}

/** The package manager this process was started by, from npm's user agent. */
export function detectPackageManager(): PackageManager {
  const ua = process.env.npm_config_user_agent ?? '';
  if (ua.startsWith('pnpm')) return 'pnpm';
  if (ua.startsWith('yarn')) return 'yarn';
  if (ua.startsWith('bun')) return 'bun';
  return 'npm';
}

const packageRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function ownVersion(): string {
  return JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
}

function listTree(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTree(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** The files a copy of `templateDir` holds, before anything is copied. */
function plannedFiles(templateDir: string): string[] {
  return listTree(templateDir)
    .filter((rel) => !rel.split('/').some((segment) => NEVER_COPY.has(segment)))
    .map((rel) => rel.replace(/(^|\/)_(gitignore|npmrc)$/, '$1.$2'));
}

function readVersions(templateDir: string): CreateAppResult['versions'] {
  const npm: Record<string, string> = {};
  const admin = path.join(templateDir, 'admin');
  const manifest = JSON.parse(fs.readFileSync(path.join(admin, 'package.json'), 'utf8'));
  const lockPath = path.join(admin, 'package-lock.json');
  const lock = fs.existsSync(lockPath) ? JSON.parse(fs.readFileSync(lockPath, 'utf8')) : {};
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    .filter((n) => n.startsWith('@getforma/'))
    .sort();
  for (const n of names) {
    const spec: string = manifest.dependencies?.[n] ?? manifest.devDependencies?.[n];
    npm[n] = lock.packages?.[`node_modules/${n}`]?.version ?? spec.replace(/^=/, '');
  }

  const crates: Record<string, string> = {};
  const cargoLock = path.join(templateDir, 'Cargo.lock');
  if (fs.existsSync(cargoLock)) {
    const text = fs.readFileSync(cargoLock, 'utf8');
    for (const m of text.matchAll(/^\[\[package\]\]\r?\nname = "(forma-[^"]+)"\r?\nversion = "([^"]+)"/gm)) {
      crates[m[1]!] = m[2]!;
    }
  }
  return { createApp: ownVersion(), npm, crates: Object.fromEntries(Object.entries(crates).sort()) };
}

function nextSteps(dir: string, pm: PackageManager): CreateAppNextStep[] {
  const admin = path.join(dir, 'admin');
  // `npm ci` installs admin/package-lock.json exactly and never rewrites it;
  // other managers do not read that lockfile, so they install.
  return [
    { cwd: admin, command: pm === 'npm' ? 'npm ci' : `${pm} install` },
    // `run` for every manager: bare `bun build` is bun's bundler, not the script.
    { cwd: admin, command: `${pm} run build` },
    { cwd: dir, command: 'cargo run' },
  ];
}

/**
 * Create a Forma app. Never prompts. Throws `CreateAppError` (with nothing
 * written) for a bad name, an unknown template or an existing destination.
 */
export async function createApp(options: CreateAppOptions): Promise<CreateAppResult> {
  const { name, template } = options;

  const nameError = validateProjectName(name ?? '');
  if (nameError) throw new CreateAppError('INVALID_NAME', nameError);
  if (!TEMPLATES.includes(template)) {
    throw new CreateAppError('INVALID_TEMPLATE', `Invalid template "${template}". Available: ${TEMPLATES.join(', ')}`);
  }

  const dest = path.resolve(options.cwd ?? process.cwd(), name);
  // lstat, not existsSync: existsSync follows symlinks and so reports false
  // for a dangling one, which would then make cpSync write through the link.
  // Verified by: tests/scaffold.test.ts > "refuses to scaffold onto a dangling symlink"
  try {
    fs.lstatSync(dest);
    throw new CreateAppError('DESTINATION_EXISTS', `${dest} already exists.`);
  } catch (err) {
    if (err instanceof CreateAppError) throw err;
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  const templateDir = path.join(packageRoot, 'templates', template);
  if (!fs.existsSync(templateDir)) {
    throw new CreateAppError('TEMPLATE_MISSING', `Template "${template}" not found at ${templateDir}`);
  }

  const result = (files: string[]): CreateAppResult => ({
    schema: CREATE_APP_RESULT_SCHEMA,
    dir: dest,
    template,
    versions: readVersions(templateDir),
    files: [...files].sort(),
    next: nextSteps(dest, options.packageManager ?? detectPackageManager()),
  });

  if (options.dryRun) return result(plannedFiles(templateDir));

  options.log?.('Scaffolding project...');

  try {
    fs.cpSync(templateDir, dest, {
      recursive: true,
      errorOnExist: true,
      force: false,
      dereference: false,
      filter: (src) => !NEVER_COPY.has(path.basename(src)),
    });

    restoreGitignores(dest);

    // Replace ALL placeholder variants. The one with underscores is the crate's:
    // whoever takes a crate from this repository by git has Cargo read every
    // manifest in it, and braces are no name for a package (FORMA-612).
    // Verified by: scripts/agent-ui-git-dependency.test.mjs > "Cargo says nothing of a template to whoever takes a crate from this repository by git"
    replacePlaceholders(dest, {
      __PROJECT_NAME__: name,
      '{{PROJECT_NAME}}': name,
      '{{APP_NAME}}': applicationName(name),
      '{{project-name}}': name,
    });

    // The crate's own Cargo.lock entry was just renamed; put it back where
    // cargo sorts it, so the first `cargo run` leaves the lockfile untouched.
    placeCargoLockRoot(path.join(dest, 'Cargo.lock'), name);
  } catch (err) {
    // Never leave a half-written project behind: the next run would refuse to
    // start because the directory now exists.
    fs.rmSync(dest, { recursive: true, force: true });
    throw err;
  }

  // ── Git init ──

  try {
    execSync('git init', { cwd: dest, stdio: 'ignore' });
    execSync('git add -A', { cwd: dest, stdio: 'ignore' });
    execSync('git commit -m "Initial commit from create-forma-app"', { cwd: dest, stdio: 'ignore' });
  } catch {
    // git missing, or no commit identity configured — the project is complete
    // either way, so this is not worth failing the scaffold over.
  }

  return result(listTree(dest).filter((f) => !f.startsWith('.git/')));
}
