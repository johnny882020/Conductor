// Finds every component Claude can use: plugin skills, commands, agents, workflows and MCP servers,
// user and project skills/agents/commands, synced account skills, and Claude Code built-ins.
// Names follow Claude Code's own scheme ("plugin:skill", "plugin:agent", "mcp__plugin_<p>_<server>").

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { asList, parseFrontmatter } from "./frontmatter.mjs";

const SKIP_DIRS = new Set([".git", "node_modules", ".trash", "data", "store", ".in_use", "dist", "coverage"]);
const MAX_PLUGIN_DEPTH = 7;

const readText = (p) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
/** Reads at most `max` bytes: frontmatter sits at the top, and a hostile 60 MB file stays cheap. */
export const MAX_MARKDOWN_BYTES = 256 * 1024;
const readHead = (p, max = MAX_MARKDOWN_BYTES) => {
  let fd;
  try {
    fd = openSync(p, "r");
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, 0);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
};
const readJson = (p) => {
  const t = readText(p);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
};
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
    claudeHome: env.CONDUCTOR_CLAUDE_HOME || join(homedir(), ".claude"),
    cwd: env.CLAUDE_PROJECT_DIR || process.cwd(),
  };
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
    description: String(data.description ?? "").trim(),
    whenToUse: String(data.when_to_use ?? data["when-to-use"] ?? "").trim(),
    triggers: asList(data.triggers),
    argHint: String(data["argument-hint"] ?? "").trim(),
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

function pathsFrom(root, value, fallback) {
  const items = value === undefined ? [] : Array.isArray(value) ? value : [value];
  const paths = items.filter((x) => typeof x === "string").map((x) => resolve(root, x));
  return { paths, replaceDefault: items.length > 0, fallback: join(root, fallback) };
}

function workflowDescription(path) {
  const t = readHead(path, 16 * 1024) ?? "";
  const m = /description\s*:\s*(['"`])([\s\S]*?)\1/.exec(t);
  return m ? m[2].trim() : "";
}

/** Everything one plugin contributes. */
export function scanPlugin(root) {
  const manifest = readJson(join(root, ".claude-plugin", "plugin.json")) ?? {};
  const plugin = typeof manifest.name === "string" && manifest.name ? manifest.name : basename(root);
  const keywords = asList(manifest.keywords).slice(0, 20);
  const pluginDescription = String(manifest.description ?? "").trim();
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
  if (typeof manifest.mcpServers === "string") collect(readJson(resolve(root, manifest.mcpServers)));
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
  return { plugin, root, version: String(manifest.version ?? ""), updated: mtime(join(root, ".claude-plugin", "plugin.json")), entries: out };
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
    const described = new Map((manifest?.skills ?? []).map((s) => [s.skillId ?? s.name, s]));
    for (const d of skillDirs(dir)) {
      const name = basename(d);
      const e = fromMarkdown(join(d, "SKILL.md"), "skill", `anthropic-skills:${name}`, { plugin: "anthropic-skills" });
      if (!e) continue;
      if (!e.description && described.get(name)?.description) e.description = String(described.get(name).description);
      out.push(e);
    }
  }
  return out;
}

/** Project folders from cwd up to (not including) the home directory. */
function projectFolders(cwd, home) {
  const dirs = [];
  let d = resolve(cwd);
  const stop = resolve(home);
  for (let i = 0; i < 12; i++) {
    if (d === stop) break;
    if (isDir(join(d, ".claude"))) dirs.push(join(d, ".claude"));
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
 * Discovers every component. Duplicate plugin copies (several versions or synced buckets) keep the
 * highest version, or the most recently updated one when versions are equal or missing. Returns entries plus a per-source count for `conductor doctor`.
 */
export function discover({ claudeHome, cwd, builtinsFile } = defaultRoots()) {
  const counts = {};
  const add = (label, n) => (counts[label] = (counts[label] ?? 0) + n);
  const byPlugin = new Map();
  for (const root of findPluginRoots(join(claudeHome, "plugins"))) {
    const p = scanPlugin(root);
    const prev = byPlugin.get(p.plugin);
    if (!prev || newer(p, prev)) byPlugin.set(p.plugin, p);
  }
  const entries = [];
  for (const p of [...byPlugin.values()].sort((a, b) => a.plugin.localeCompare(b.plugin))) {
    entries.push(...p.entries);
    add("plugins", 1);
  }
  add("plugin components", entries.length);
  const user = scanClaudeFolder(claudeHome, "user");
  entries.push(...user);
  add("user components", user.length);
  const synced = scanSyncedSkills(claudeHome);
  entries.push(...synced);
  add("account skills", synced.length);
  for (const dir of projectFolders(cwd, dirname(claudeHome))) {
    const proj = scanClaudeFolder(dir, "project");
    entries.push(...proj);
    add("project components", proj.length);
  }
  if (builtinsFile) {
    const b = loadBuiltins(builtinsFile);
    entries.push(...b);
    add("built-ins", b.length);
  }
  // First occurrence of an id wins (user and project entries come after plugins; ids differ anyway).
  const seen = new Set();
  const unique = entries.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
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
