// Finds every component Claude can use: plugin skills, commands, agents, workflows and MCP servers,
// user and project skills/agents/commands, synced account skills, and Claude Code built-ins.
// Names follow Claude Code's own scheme ("plugin:skill", "plugin:agent", "mcp__plugin_<p>_<server>").

import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { asList, parseFrontmatter } from "./frontmatter.mjs";
import { safeId, str } from "./safe.mjs";

// "marketplaces" holds clones of every added marketplace, installed or not: never indexed.
const SKIP_DIRS = new Set([".git", "node_modules", ".trash", "data", "store", ".in_use", "dist", "coverage", "marketplaces"]);
const MAX_PLUGIN_DEPTH = 7;

/** Reads at most `max` bytes: frontmatter sits at the top, and a hostile 60 MB file stays cheap. */
export const MAX_MARKDOWN_BYTES = 256 * 1024;
export const MAX_JSON_BYTES = 1024 * 1024;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
/**
 * Reads the head of a regular file. Opens without blocking and checks the type first, so a
 * symlink to /dev/zero, a FIFO or a terminal is skipped instead of hanging or filling memory.
 */
export const readHead = (p, max = MAX_MARKDOWN_BYTES) => {
  let fd;
  try {
    fd = openSync(p, constants.O_RDONLY | NONBLOCK);
    if (!fstatSync(fd).isFile()) return undefined;
    const buf = Buffer.alloc(max);
    let n = 0;
    while (n < max) {
      const k = readSync(fd, buf, n, max - n, n);
      if (k <= 0) break;
      n += k;
    }
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
};
/** A JSON file of at most 1 MB (a larger one is ignored), parsed; undefined if anything is off. */
const readJson = (p) => {
  const t = readHead(p, MAX_JSON_BYTES + 1);
  if (t === undefined || Buffer.byteLength(t) > MAX_JSON_BYTES) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const mtime = (p) => {
  try {
    return statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};
const list = (p) => {
  try {
    return readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Where to look. Overridable for tests: {claudeHome, cwd, builtinsFile}. */
export function defaultRoots(env = process.env) {
  return {
    claudeHome: env.CONDUCTOR_CLAUDE_HOME || env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    cwd: env.CLAUDE_PROJECT_DIR || process.cwd(),
    projectDir: env.CLAUDE_PROJECT_DIR || undefined,
  };
}

/** The home folder the project walk stops at: the parent of a ".claude" config folder, else the OS home. */
const homeOf = (claudeHome) => (basename(claudeHome) === ".claude" ? dirname(claudeHome) : homedir());

/** Claude Code's managed (administrator) settings file for this platform. */
export function managedSettingsFile(platform = process.platform) {
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode/managed-settings.json";
  if (platform === "win32") return "C:\\ProgramData\\ClaudeCode\\managed-settings.json";
  return "/etc/claude-code/managed-settings.json";
}

/** Plugin root folders (they hold .claude-plugin/plugin.json) under a directory. */
export function findPluginRoots(dir, depth = 0, out = []) {
  if (depth > MAX_PLUGIN_DEPTH || !isDir(dir)) return out;
  if (existsSync(join(dir, ".claude-plugin", "plugin.json"))) {
    out.push(dir);
    return out; // A plugin's own folders are not searched for more plugins.
  }
  for (const e of list(dir)) {
    if (e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) findPluginRoots(join(dir, e.name), depth + 1, out);
  }
  return out;
}

function entry(base) {
  return {
    description: "",
    whenToUse: "",
    triggers: [],
    argHint: "",
    keywords: [],
    aliases: [],
    modelInvocable: true,
    userInvocable: true,
    ...base,
  };
}

function fromMarkdown(path, kind, id, extra = {}) {
  const text = readHead(path);
  if (text === undefined) return undefined;
  const { data } = parseFrontmatter(text);
  const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : undefined;
  return entry({
    id,
    kind,
    path,
    frontName: name,
    description: str(data.description).trim(),
    whenToUse: str(data.when_to_use ?? data["when-to-use"]).trim(),
    triggers: asList(data.triggers),
    argHint: str(data["argument-hint"]).trim(),
    modelInvocable: data["disable-model-invocation"] !== true,
    userInvocable: data["user-invocable"] !== false,
    ...extra,
  });
}

/** Skill folders directly inside a skills directory (each with SKILL.md). */
function skillDirs(dir) {
  return list(dir)
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "SKILL.md")))
    .map((e) => join(dir, e.name));
}

/**
 * A path a plugin manifest gives, if it stays inside the plugin: relative, no "..", and its real
 * location (symlinks resolved) under the plugin's real root. Anything else is ignored.
 */
export function insidePlugin(root, value) {
  if (typeof value !== "string" || !value || isAbsolute(value) || value.split(/[\\/]/).includes("..")) return undefined;
  const p = resolve(root, value);
  try {
    const real = realpathSync(p);
    const rootReal = realpathSync(root);
    const rel = relative(rootReal, real);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)) ? p : undefined;
  } catch {
    return undefined; // missing: nothing to read anyway
  }
}

function pathsFrom(root, value, fallback) {
  const items = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const paths = items.map((x) => insidePlugin(root, x)).filter(Boolean);
  return { paths, replaceDefault: items.length > 0, fallback: join(root, fallback) };
}

function workflowDescription(path) {
  const t = readHead(path, 16 * 1024) ?? "";
  const m = /description\s*:\s*(['"`])([\s\S]*?)\1/.exec(t);
  return m ? m[2].trim() : "";
}

/** Everything one plugin contributes. */
export function scanPlugin(root) {
  const raw = readJson(join(root, ".claude-plugin", "plugin.json"));
  const manifest = isObject(raw) ? raw : {};
  const plugin = safeId(typeof manifest.name === "string" && manifest.name ? manifest.name : basename(root)) || "plugin";
  const keywords = asList(manifest.keywords).slice(0, 20);
  const pluginDescription = str(manifest.description).trim();
  const common = { plugin, keywords, pluginDescription };
  const out = [];

  // Skills: plugin.json "skills" adds to the default skills/ folder.
  const skillSpec = pathsFrom(root, manifest.skills, "skills");
  const skillFolders = new Set(skillDirs(skillSpec.fallback));
  for (const p of skillSpec.paths) {
    if (existsSync(join(p, "SKILL.md"))) skillFolders.add(p);
    else for (const d of skillDirs(p)) skillFolders.add(d);
  }
  for (const dir of [...skillFolders].sort()) {
    const dirName = basename(dir);
    const e = fromMarkdown(join(dir, "SKILL.md"), "skill", `${plugin}:${dirName}`, common);
    if (!e) continue;
    if (e.frontName && e.frontName !== dirName) e.aliases.push(`${plugin}:${e.frontName}`);
    out.push(e);
  }

  // Commands, agents, workflows: a plugin.json path replaces the default folder.
  const kinds = [
    ["commands", "command", ".md"],
    ["agents", "agent", ".md"],
    ["workflows", "workflow", ".js"],
  ];
  for (const [key, kind, ext] of kinds) {
    const spec = pathsFrom(root, manifest[key], key);
    const sources = spec.replaceDefault ? spec.paths : [spec.fallback];
    const files = [];
    for (const s of sources) {
      if (extname(s) === ext && existsSync(s)) files.push(s);
      else for (const f of list(s)) if (f.isFile() && extname(f.name) === ext) files.push(join(s, f.name));
    }
    for (const f of files.sort()) {
      const base = basename(f, ext);
      if (kind === "workflow") {
        out.push(entry({ id: `${plugin}:${base}`, kind, path: f, description: workflowDescription(f), ...common }));
        continue;
      }
      const e = fromMarkdown(f, kind, `${plugin}:${base}`, common);
      if (!e) continue;
      if (kind === "agent" && e.frontName && e.frontName !== base) {
        e.aliases.push(`${plugin}:${base}`);
        e.id = `${plugin}:${e.frontName}`;
      }
      out.push(e);
    }
  }

  // MCP servers: .mcp.json, mcp.json, or plugin.json mcpServers (object or path).
  const servers = new Set();
  const collect = (obj) => {
    const map = obj && typeof obj === "object" ? obj.mcpServers ?? obj : undefined;
    if (map && typeof map === "object" && !Array.isArray(map)) for (const k of Object.keys(map)) servers.add(k);
  };
  for (const f of [".mcp.json", "mcp.json"]) collect(readJson(join(root, f)));
  if (typeof manifest.mcpServers === "string") {
    const p = insidePlugin(root, manifest.mcpServers);
    if (p) collect(readJson(p));
  }
  else if (manifest.mcpServers && typeof manifest.mcpServers === "object") collect({ mcpServers: manifest.mcpServers });
  for (const s of [...servers].sort()) {
    out.push(
      entry({
        id: `mcp__plugin_${plugin}_${s}`,
        kind: "mcp",
        path: root,
        description: `${s.replace(/[-_]/g, " ")} tools (MCP server from the ${plugin} plugin)`,
        modelInvocable: true,
        userInvocable: false,
        ...common,
      }),
    );
  }
  return { plugin, root, version: str(manifest.version), updated: mtime(join(root, ".claude-plugin", "plugin.json")), entries: out };
}

/** Skills, agents and commands in a plain .claude folder (user or project). */
function scanClaudeFolder(dir, scope) {
  const out = [];
  const skills = join(dir, "skills");
  for (const d of skillDirs(skills)) {
    const name = basename(d);
    const e = fromMarkdown(join(d, "SKILL.md"), "skill", name, { plugin: scope });
    if (!e) continue;
    if (e.frontName && e.frontName !== name) e.aliases.push(e.frontName);
    out.push(e);
  }
  for (const [sub, kind] of [
    ["agents", "agent"],
    ["commands", "command"],
  ]) {
    for (const f of list(join(dir, sub))) {
      if (!f.isFile() || extname(f.name) !== ".md") continue;
      const base = basename(f.name, ".md");
      const e = fromMarkdown(join(dir, sub, f.name), kind, base, { plugin: scope });
      if (!e) continue;
      if (kind === "agent" && e.frontName) e.id = e.frontName;
      out.push(e);
    }
  }
  return out;
}

/** Account skills synced from claude.ai, listed as "anthropic-skills:<name>". */
function scanSyncedSkills(claudeHome) {
  const out = [];
  const base = join(claudeHome, "skills", "synced");
  for (const bucket of list(base)) {
    if (!bucket.isDirectory()) continue;
    const dir = join(base, bucket.name);
    const manifest = readJson(join(dir, "manifest.json"));
    const listed = Array.isArray(manifest?.skills) ? manifest.skills.filter(isObject) : [];
    const described = new Map(listed.map((s) => [str(s.skillId ?? s.name), s]));
    for (const d of skillDirs(dir)) {
      const name = basename(d);
      const e = fromMarkdown(join(d, "SKILL.md"), "skill", `anthropic-skills:${name}`, { plugin: "anthropic-skills" });
      if (!e) continue;
      if (!e.description && described.get(name)?.description) e.description = str(described.get(name).description);
      out.push(e);
    }
  }
  return out;
}

/**
 * Whether a .claude folder above the working directory belongs to this user or to root. Outside
 * the home directory the walk can reach a shared folder such as /tmp, where any local user can
 * create .claude: a folder that another user owns is not read.
 */
function ownFolder(p) {
  const me = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (me === undefined) return true; // Windows: no uids
  try {
    const { uid } = lstatSync(p);
    return uid === me || uid === 0;
  } catch {
    return false;
  }
}

/** Project folders from cwd up to (not including) the home directory. */
function projectFolders(cwd, home) {
  const dirs = [];
  let d = resolve(cwd);
  const start = d;
  const stop = resolve(home);
  for (let i = 0; i < 12; i++) {
    if (d === stop) break;
    const folder = join(d, ".claude");
    if (isDir(folder) && (d === start || ownFolder(folder))) dirs.push(folder);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return dirs;
}

/** Built-in components that have no file on disk. */
export function loadBuiltins(file) {
  const data = readJson(file);
  return (Array.isArray(data) ? data : []).map((b) => entry({ plugin: "built-in", ...b, triggers: asList(b.triggers), keywords: asList(b.keywords) }));
}

/** Compares dotted versions numerically ("2.10.0" > "2.9.1"); non-numeric parts compare as text. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/);
  const pb = String(b).split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    const c = Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : x.localeCompare(y);
    if (c) return Math.sign(c);
  }
  return 0;
}

/** Which of two copies of a plugin to keep: the higher version, else the more recently updated. */
function newer(a, b) {
  if (a.version && b.version) {
    const c = compareVersions(a.version, b.version);
    if (c) return c > 0;
  }
  return a.updated > b.updated;
}

/**
 * The plugin roots Claude Code has installed. With an installed-plugins registry, only its install
 * paths (plus the account-synced buckets); without one, every plugin under ~/.claude/plugins except
 * marketplace clones. Each root carries its "name@marketplace" key when it is known.
 */
export function installedPluginRoots(claudeHome, cwd = process.cwd()) {
  const pluginsDir = join(claudeHome, "plugins");
  const registry = readJson(join(pluginsDir, "installed_plugins.json"));
  const known = new Map(); // root -> key
  if (isObject(registry) && isObject(registry.plugins)) {
    for (const [key, v] of Object.entries(registry.plugins)) {
      for (const inst of Array.isArray(v) ? v : [v]) {
        if (!isObject(inst) || typeof inst.installPath !== "string" || !inScope(inst, cwd)) continue;
        if (existsSync(join(inst.installPath, ".claude-plugin", "plugin.json"))) known.set(resolve(inst.installPath), key);
      }
    }
    for (const r of findPluginRoots(join(pluginsDir, "synced"))) if (!known.has(resolve(r))) known.set(resolve(r), undefined);
    return [...known].map(([root, key]) => ({ root, key }));
  }
  return findPluginRoots(pluginsDir).map((root) => {
    const rel = relative(join(pluginsDir, "cache"), root).split(sep);
    const key = rel.length >= 2 && rel[0] !== ".." ? `${rel[1]}@${rel[0]}` : undefined; // cache/<marketplace>/<plugin>/<version>
    return { root, key };
  });
}

/** A project- or local-scoped install counts only inside its own project (the working folder or below). */
function inScope(inst, cwd) {
  if (inst.scope !== "project" && inst.scope !== "local") return true;
  if (typeof inst.projectPath !== "string" || !inst.projectPath) return false;
  const rel = relative(resolve(inst.projectPath), resolve(cwd));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Plugin keys ("name@marketplace") that Claude Code's settings disable, merged in Claude Code's
 * precedence order (later wins): user settings, then each project folder from the outermost to the
 * working folder (settings.json, then settings.local.json), then managed settings. Project folders
 * are those of CLAUDE_PROJECT_DIR and of the walk up from the working folder, owned by this user or
 * root. A --settings file given on the command line is not visible to a hook.
 */
export function disabledPlugins(claudeHome, cwd, { projectDir, managedFile = managedSettingsFile() } = {}) {
  const merged = {};
  const take = (f) => {
    const s = readJson(f);
    if (isObject(s) && isObject(s.enabledPlugins)) Object.assign(merged, s.enabledPlugins);
  };
  take(join(claudeHome, "settings.json"));
  const folders = new Set(projectFolders(cwd, homeOf(claudeHome)));
  if (projectDir) for (const f of projectFolders(projectDir, homeOf(claudeHome))) folders.add(f);
  for (const f of [...folders].sort((a, b) => a.length - b.length)) {
    take(join(f, "settings.json"));
    take(join(f, "settings.local.json"));
  }
  if (managedFile) take(managedFile);
  const keys = new Set(Object.entries(merged).filter(([, v]) => v === false).map(([k]) => k));
  const enabledNames = new Set(Object.entries(merged).filter(([, v]) => v === true).map(([k]) => k.split("@")[0]));
  // Plugins found without a registry key (account-synced copies) are matched by name.
  const names = new Set([...keys].map((k) => k.split("@")[0]).filter((n) => !enabledNames.has(n)));
  return Object.assign(keys, { names });
}

/** Runs one source's scan; a hostile or broken source is skipped instead of stopping discovery. */
const guarded = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

/**
 * Discovers every component. Duplicate plugin copies (several versions or synced buckets) keep the
 * highest version, or the most recently updated one when versions are equal or missing. Returns entries plus a per-source count for `conductor doctor`.
 */
export function discover({ claudeHome, cwd, builtinsFile, projectDir, managedFile } = defaultRoots()) {
  const counts = {};
  const add = (label, n) => (counts[label] = (counts[label] ?? 0) + n);
  const byPlugin = new Map();
  const off = guarded(() => disabledPlugins(claudeHome, cwd, { projectDir, ...(managedFile !== undefined ? { managedFile } : {}) }), Object.assign(new Set(), { names: new Set() }));
  for (const { root, key } of guarded(() => installedPluginRoots(claudeHome, cwd), [])) {
    if (key && off.has(key)) continue;
    const p = guarded(() => scanPlugin(root), undefined);
    if (!p) continue;
    if (!key && off.names.has(p.plugin)) continue;
    const prev = byPlugin.get(p.plugin);
    if (!prev || newer(p, prev)) byPlugin.set(p.plugin, p);
  }
  const entries = [];
  for (const p of [...byPlugin.values()].sort((a, b) => a.plugin.localeCompare(b.plugin))) {
    entries.push(...p.entries);
    add("plugins", 1);
  }
  add("plugin components", entries.length);
  const user = guarded(() => scanClaudeFolder(claudeHome, "user"), []);
  entries.push(...user);
  add("user components", user.length);
  const synced = guarded(() => scanSyncedSkills(claudeHome), []);
  entries.push(...synced);
  add("account skills", synced.length);
  for (const dir of guarded(() => projectFolders(cwd, homeOf(claudeHome)), [])) {
    const proj = guarded(() => scanClaudeFolder(dir, "project"), []);
    entries.push(...proj);
    add("project components", proj.length);
  }
  if (builtinsFile) {
    const b = loadBuiltins(builtinsFile);
    entries.push(...b);
    add("built-ins", b.length);
  }
  // Ids and aliases come from untrusted names: keep them to safe characters and length.
  for (const e of entries) {
    e.id = safeId(e.id);
    e.aliases = e.aliases.map(safeId).filter(Boolean);
    if (e.frontName !== undefined) e.frontName = safeId(e.frontName);
  }
  // First occurrence of an id wins (user and project entries come after plugins; ids differ anyway).
  const seen = new Set();
  const unique = entries.filter((e) => e.id && (seen.has(e.id) ? false : (seen.add(e.id), true)));
  return { entries: unique, counts, plugins: [...byPlugin.keys()].sort() };
}

/** A cheap fingerprint of everything discovery reads: changes when any component changes. */
export function fingerprint(entries) {
  let h = 2166136261;
  for (const e of entries) {
    const s = `${e.id}|${e.path ? mtime(e.path) : 0}`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  }
  return `${entries.length}-${h.toString(16)}`;
}
