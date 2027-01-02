#!/usr/bin/env node
// Generated from src/launcher.ts. Run npm run build:launcher after editing its sources.

// src/launcher.ts
import { realpathSync as realpathSync3 } from "node:fs";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// src/core/install-recovery.ts
import { closeSync, constants, fstatSync, lstatSync as lstatSync2, openSync, readFileSync, readSync, realpathSync as realpathSync2, statSync as statSync2 } from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// src/core/install-links.ts
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
function isLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}
function moduleLinks(npmDir) {
  const modules = path.join(npmDir, "node_modules");
  if (isLink(modules)) return ["node_modules"];
  let names = [];
  try {
    names = readdirSync(modules);
  } catch {
  }
  return names.filter((name) => name.startsWith("@") && isLink(path.join(modules, name))).sort().map((name) => `node_modules/${name}`);
}
var plain = (file) => file.replace(/[^\p{L}\p{M}\p{N} _@.,/~+-]/gu, (c) => c.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));
function unlinkCommand(links) {
  const quoted = links.map((link) => `'${plain(link)}'`);
  return `node -e "${quoted.length === 1 ? `fs.unlinkSync(${quoted[0]})` : `[${quoted.join(", ")}].forEach((link) => fs.unlinkSync(link))`}"`;
}
function linksNote(links, admin, gives = "the next line gives this app") {
  const names = links.map((link, i) => i === 0 ? `${admin ? "admin/" : ""}${plain(link)}` : plain(path.posix.basename(link)));
  const last = names.pop();
  const are = names.length === 0 ? `${last} is a link to another folder` : `${names.join(", ")} and ${last} are links to other folders`;
  return `${are}, and ${gives} an install of its own`;
}
function isOutside(root, dir) {
  const rel = path.relative(root, dir);
  return rel.split(path.sep)[0] === ".." || path.isAbsolute(rel);
}
function hasCargoToml(dir) {
  try {
    return statSync(path.join(dir, "Cargo.toml")).isFile();
  } catch {
    return false;
  }
}
function isAdmin(npmDir) {
  return path.basename(npmDir) === "admin" && hasCargoToml(path.dirname(npmDir));
}
function adminLinked(npmDir) {
  if (!isLink(npmDir) || !isAdmin(npmDir)) return false;
  try {
    const root = realpathSync.native(path.dirname(npmDir));
    const real = realpathSync.native(npmDir);
    const holder = path.dirname(real);
    return isOutside(root, real) && isOutside(holder, root) && hasCargoToml(holder);
  } catch {
    return false;
  }
}
var ADMIN_LINKED = "admin/ is a link to another folder, and an install there would change that folder, not this app";
var ADMIN_LINKED_NEXT = "Replace the link admin/ with a folder of the app's own, or run forma in the checkout that it leads to";

// src/core/install-recovery.ts
function fileExists(file) {
  return statSync2(file, { throwIfNoEntry: false })?.isFile() === true;
}
function readNpmJson(file, cap) {
  let fd;
  try {
    if (!lstatSync2(file, { throwIfNoEntry: false })?.isFile()) return null;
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
function npmInstallOwner(target, linked) {
  const pkg = path2.join(target, "node_modules", "@getforma", "cli");
  const installed = linked ? void 0 : readNpmJson(path2.join(pkg, "package.json"), 1024 * 1024)?.version;
  const lockCap = 16 * 1024 * 1024;
  let owner;
  let recorded = false;
  for (let dir = target, depth = 0; depth < 32 && dir !== path2.dirname(dir); dir = path2.dirname(dir), depth++) {
    if (!lstatSync2(path2.join(dir, "package.json"), { throwIfNoEntry: false })?.isFile()) continue;
    const key = path2.relative(dir, pkg).split(path2.sep).join("/");
    const modules = path2.join(dir, "node_modules");
    const hidden = lstatSync2(modules, { throwIfNoEntry: false })?.isDirectory() ? readNpmJson(path2.join(modules, ".package-lock.json"), lockCap)?.packages?.[key] : null;
    const shrinkwrap = path2.join(dir, "npm-shrinkwrap.json");
    const lock = fileExists(shrinkwrap) ? shrinkwrap : path2.join(dir, "package-lock.json");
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
var INSTALL_RECORDS = { npm: [".package-lock.json"], pnpm: [".modules.yaml"], yarn: [".yarn-integrity", ".yarn-state.yml"] };
function plugAndPlay(dir) {
  const has = (name) => fileExists(path2.join(dir, name));
  return has(".pnp.cjs") && has("yarn.lock") && !Object.values(INSTALL_RECORDS).flat().some((name) => has(`node_modules/${name}`));
}
function otherInstaller(dir) {
  if (plugAndPlay(dir)) return "yarn";
  const has = (...names) => names.some((name) => fileExists(path2.join(dir, name)));
  const npm = has("package-lock.json", "npm-shrinkwrap.json");
  if (npm && has("node_modules/.package-lock.json")) return null;
  if (has("pnpm-lock.yaml") && (!npm || has("node_modules/.modules.yaml"))) return "pnpm";
  return has("yarn.lock") && (!npm || has("node_modules/.yarn-integrity", "node_modules/.yarn-state.yml")) ? "yarn" : null;
}
function isYarn1(dir) {
  if (plugAndPlay(dir) || [".yarnrc.yml", "node_modules/.yarn-state.yml"].some((name) => fileExists(path2.join(dir, name)))) return false;
  let pinned;
  try {
    pinned = JSON.parse(readFileSync(path2.join(dir, "package.json"), "utf8")).packageManager;
  } catch {
  }
  if (typeof pinned === "string" && /^yarn@(?![01]\.)/.test(pinned)) return false;
  return readFileSync(path2.join(dir, "yarn.lock"), "utf8").includes("# yarn lockfile v1");
}
var launchDirectory;
try {
  launchDirectory = process.cwd();
} catch {
}
function startedFrom(pkg) {
  const folders = [];
  if (launchDirectory) {
    for (let dir = launchDirectory, below = ""; dir !== below; below = dir, dir = path2.dirname(dir)) folders.push(dir, path2.join(dir, "admin"));
  }
  if (process.argv[1]) folders.push(path2.resolve(process.argv[1], "../../../../.."));
  return folders.find((dir) => realPath(path2.join(dir, "node_modules", "@getforma", "cli")) === pkg) ?? null;
}
function realPath(file) {
  try {
    return realpathSync2.native(file);
  } catch {
    return file;
  }
}
var BROKEN = "part of @getforma/cli's install is missing or broken";
function installRecovery(moduleURL) {
  const fallback = {
    message: `${BROKEN}; run npm ci --include=dev in the folder whose node_modules holds it`,
    next: ["npm ci --include=dev"]
  };
  try {
    const modules = path2.resolve(path2.dirname(fileURLToPath(moduleURL)), "../../..");
    const store = modules.indexOf(path2.join(path2.sep, "node_modules", ".pnpm") + path2.sep);
    let local = store < 0 ? path2.dirname(modules) : modules.slice(0, store);
    const pkg = realPath(path2.resolve(path2.dirname(fileURLToPath(moduleURL)), ".."));
    const app = startedFrom(pkg);
    if (app !== null && adminLinked(app)) return { message: `${BROKEN}; ${ADMIN_LINKED}`, next: [ADMIN_LINKED_NEXT] };
    const home = app === null ? null : realPath(app);
    const linked = home !== null && isOutside(home, pkg) && isOutside(local, home);
    if (linked) local = home;
    else if (path2.basename(modules) !== "node_modules") return fallback;
    if (!fileExists(path2.join(local, "package.json"))) return fallback;
    const other = store >= 0 && !linked ? "pnpm" : otherInstaller(local);
    const target = other === null ? npmInstallOwner(local, linked) : local;
    if (!target) return {
      message: "npm's installation records disagree about which project should restore this copy of @getforma/cli",
      next: ["Check which npm project should own this CLI and use its intended lockfile to restore the dependencies"]
    };
    if (!launchDirectory) return fallback;
    const cwd = realpathSync2.native(launchDirectory);
    let folder = path2.relative(cwd, target).split(path2.sep).join("/") || ".";
    if (folder.startsWith("-")) folder = "./" + folder;
    return recoveryIn(target, folder, other, local);
  } catch {
    return fallback;
  }
}
function recoveryIn(target, folder, other, local) {
  const locked = ["package-lock.json", "npm-shrinkwrap.json"].some((name) => fileExists(path2.join(target, name)));
  const portable = !path2.isAbsolute(folder) && /^[\p{L}\p{M}\p{N} ._/'(),+-]+$/u.test(folder);
  const prefix = !portable || folder === "." ? "." : `"${folder}"`;
  const npm = `npm --prefix ${prefix}`;
  const next = [];
  if (!portable) next.push(`Open the ${other === null ? "npm " : ""}project that owns this install in your terminal`);
  const links = [.../* @__PURE__ */ new Set([target, local])].flatMap((dir) => {
    const from = [prefix === "." ? "" : folder, path2.relative(target, dir).split(path2.sep).join("/")].filter(Boolean);
    return moduleLinks(dir).map((link) => [...from, link].join("/"));
  });
  if (links.length === 1 && links[0].endsWith("node_modules")) next.push(`node -e "fs.unlinkSync(process.argv[1])" "${links[0]}"`);
  else if (links.length) next.push(unlinkCommand(links));
  const message = `${BROKEN}; ${links.length ? linksNote(links, false, "the next lines give this app") : `reinstall the dependencies of the ${other === null ? "npm " : ""}project that owns it`}`;
  if (other !== null) {
    if (plugAndPlay(target)) next.push("Set nodeLinker: node-modules in that project's .yarnrc.yml");
    const flags = other === "pnpm" ? " --force --prod=false" : isYarn1(target) ? " --check-files --production=false" : "";
    next.push(`${other} ${other === "pnpm" ? "--dir" : "--cwd"} ${prefix} install${flags}`);
    return { message, next };
  }
  if (!locked) next.push(`${npm} install --package-lock-only --package-lock=true --include=dev`);
  next.push(`${npm} ci --include=dev`);
  return { message, next };
}

// src/launcher.ts
function mainLauncher() {
  if (import.meta.main === false) return null;
  try {
    const file = realpathSync3.native(fileURLToPath2(import.meta.url));
    if (path3.basename(file) !== "forma.js" || path3.basename(path3.dirname(file)) !== "bin") return null;
    if (import.meta.main !== true && realpathSync3.native(process.argv[1]) !== file) return null;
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
