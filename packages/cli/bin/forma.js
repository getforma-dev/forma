#!/usr/bin/env node
// Generated from src/launcher.ts. Run npm run build:launcher after editing its sources.

// src/launcher.ts
import { realpathSync as realpathSync2 } from "node:fs";
import path2 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// src/core/install-recovery.ts
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
function fileExists(file) {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}
function readNpmJson(file, cap) {
  let fd;
  try {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.size === 0 || st.size > cap) return null;
    const bytes = Buffer.alloc(st.size);
    for (let offset = 0; offset < bytes.length; ) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) return null;
      offset += count;
    }
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
function npmInstallOwner(target) {
  const pkg = path.join(target, "node_modules", "@getforma", "cli");
  const installed = readNpmJson(path.join(pkg, "package.json"), 1024 * 1024)?.version;
  const lockCap = 16 * 1024 * 1024;
  let owner;
  let recorded = false;
  for (let dir = target, depth = 0; depth < 32 && dir !== path.dirname(dir); dir = path.dirname(dir), depth++) {
    if (!lstatSync(path.join(dir, "package.json"), { throwIfNoEntry: false })?.isFile()) continue;
    const key = path.relative(dir, pkg).split(path.sep).join("/");
    const modules = path.join(dir, "node_modules");
    const hidden = lstatSync(modules, { throwIfNoEntry: false })?.isDirectory() ? readNpmJson(path.join(modules, ".package-lock.json"), lockCap)?.packages?.[key] : null;
    const shrinkwrap = path.join(dir, "npm-shrinkwrap.json");
    const lock = fileExists(shrinkwrap) ? shrinkwrap : path.join(dir, "package-lock.json");
    const packages = readNpmJson(lock, lockCap)?.packages;
    if (!hidden && !packages?.[key]) continue;
    recorded = true;
    const record = packages ? packages[key] : hidden;
    if (!record || typeof installed === "string" && record.version !== installed) continue;
    if (dir === target && hidden && (!installed || hidden.version === installed)) return dir;
    if (owner) return null;
    owner = dir;
  }
  return owner ?? (recorded ? null : target);
}
function otherInstaller(dir) {
  const has = (...names) => names.some((name) => fileExists(path.join(dir, name)));
  const npm = has("package-lock.json", "npm-shrinkwrap.json");
  if (npm && has("node_modules/.package-lock.json")) return null;
  if (has("pnpm-lock.yaml") && (!npm || has("node_modules/.modules.yaml"))) return "pnpm";
  return has("yarn.lock") && (!npm || has("node_modules/.yarn-integrity", "node_modules/.yarn-state.yml")) ? "yarn" : null;
}
function isYarn1(dir) {
  if ([".yarnrc.yml", "node_modules/.yarn-state.yml"].some((name) => fileExists(path.join(dir, name)))) return false;
  let pinned;
  try {
    pinned = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).packageManager;
  } catch {
  }
  if (typeof pinned === "string" && /^yarn@(?![01]\.)/.test(pinned)) return false;
  return readFileSync(path.join(dir, "yarn.lock"), "utf8").includes("# yarn lockfile v1");
}
var launchDirectory;
try {
  launchDirectory = process.cwd();
} catch {
}
function installRecovery(moduleURL) {
  const fallback = {
    message: "part of @getforma/cli's install is missing or broken; run npm ci --include=dev in the folder whose node_modules holds it",
    next: ["npm ci --include=dev"]
  };
  try {
    const modules = path.resolve(path.dirname(fileURLToPath(moduleURL)), "../../..");
    const store = modules.indexOf(path.join(path.sep, "node_modules", ".pnpm") + path.sep);
    const local = store < 0 ? path.dirname(modules) : modules.slice(0, store);
    if (path.basename(modules) !== "node_modules" || !fileExists(path.join(local, "package.json"))) return fallback;
    const other = store >= 0 ? "pnpm" : otherInstaller(local);
    const target = other === null ? npmInstallOwner(local) : local;
    if (!target) return {
      message: "npm's installation records disagree about which project should restore this copy of @getforma/cli",
      next: ["Check which npm project should own this CLI and use its intended lockfile to restore the dependencies"]
    };
    if (!launchDirectory) return fallback;
    const cwd = realpathSync.native(launchDirectory);
    let folder = path.relative(cwd, target).split(path.sep).join("/") || ".";
    if (folder.startsWith("-")) folder = "./" + folder;
    return recoveryIn(target, folder, other);
  } catch {
    return fallback;
  }
}
function recoveryIn(target, folder, other) {
  const locked = ["package-lock.json", "npm-shrinkwrap.json"].some((name) => fileExists(path.join(target, name)));
  const message = "part of @getforma/cli's install is missing or broken; reinstall the dependencies of the npm project that owns it";
  const portable = !path.isAbsolute(folder) && /^[\p{L}\p{M}\p{N} ._/'(),+-]+$/u.test(folder);
  const prefix = !portable || folder === "." ? "." : `"${folder}"`;
  const npm = `npm --prefix ${prefix}`;
  const next = [];
  if (!portable) next.push(`Open the ${other === null ? "npm " : ""}project that owns this install in your terminal`);
  const modules = path.join(target, "node_modules");
  if (lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) {
    next.push(`node -e "fs.unlinkSync(process.argv[1])" ${prefix === "." ? '"node_modules"' : `"${folder}/node_modules"`}`);
  }
  if (other !== null) {
    const flags = other === "pnpm" ? " --force --prod=false" : isYarn1(target) ? " --check-files --production=false" : "";
    next.push(`${other} ${other === "pnpm" ? "--dir" : "--cwd"} ${prefix} install${flags}`);
    return { message: message.replace("npm project", "project"), next };
  }
  if (!locked) next.push(`${npm} install --package-lock-only --package-lock=true --include=dev`);
  next.push(`${npm} ci --include=dev`);
  return { message, next };
}

// src/launcher.ts
function mainLauncher() {
  if (import.meta.main === false) return null;
  try {
    const file = realpathSync2.native(fileURLToPath2(import.meta.url));
    if (path2.basename(file) !== "forma.js" || path2.basename(path2.dirname(file)) !== "bin") return null;
    if (import.meta.main !== true && realpathSync2.native(process.argv[1]) !== file) return null;
    return pathToFileURL(file);
  } catch {
    return null;
  }
}
var launcher = mainLauncher();
if (launcher) {
  const args = process.argv.slice(2);
  let run;
  try {
    ({ run } = await import(new URL("../dist/cli.js", launcher).href));
  } catch {
  }
  if (typeof run === "function") {
    process.exitCode = await run(args);
  } else {
    const code = "CLI-003";
    const meaning = "No app, or no install";
    const node = process.versions.node;
    const old = Number(node.split(".")[0]) < 22;
    const { message, next } = old ? { message: `@getforma/cli needs Node.js 22 or later; this is Node.js ${node}`, next: ["Install Node.js 22 or later, then run the command again"] } : installRecovery(launcher);
    const json = args.some((arg) => arg === "--json" || arg.startsWith("--json="));
    const out = json ? process.stdout : process.stderr;
    out.on("error", () => {
    });
    out.write(json ? `${JSON.stringify({ schema: "forma-refusal/1", ok: false, code, meaning, message, next })}
` : `forma: ${code} ${meaning}: ${message}
${next.map((line) => `next: ${line}
`).join("")}`);
    process.exitCode = 3;
  }
}
export {
  installRecovery
};
