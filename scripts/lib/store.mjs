// The private data store: where Conductor keeps its index and what it learns, and the only code
// that writes there. Every folder is checked to be a real directory owned by this user (0700),
// every file is private (0600), temp files get random names and exclusive creation, and appends
// never follow a symlink. Nothing is ever kept in a shared folder such as /tmp.

import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Claude Code's data folder for this plugin: ~/.claude/plugins/data/<id>, id "conductor@conductor" with non-[\w-] as "-". */
export const PLUGIN_DATA_ID = "conductor-conductor";

const uid = () => (typeof process.getuid === "function" ? process.getuid() : undefined);
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * Where Conductor keeps its data. Hooks get CLAUDE_PLUGIN_DATA from Claude Code; skills pass it to
 * the CLI as CONDUCTOR_DATA. Run by hand, the CLI uses Claude Code's folder for the plugin when it
 * exists, else a per-user state folder. Never a shared temp folder.
 */
export function dataDir(env = process.env, home = homedir()) {
  if (env.CLAUDE_PLUGIN_DATA) return env.CLAUDE_PLUGIN_DATA;
  if (env.CONDUCTOR_DATA) return env.CONDUCTOR_DATA;
  const claudeHome = env.CONDUCTOR_CLAUDE_HOME || env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const pluginData = join(claudeHome, "plugins", "data", PLUGIN_DATA_ID);
  if (existsSync(pluginData)) return pluginData;
  return join(env.XDG_STATE_HOME || join(home, ".local", "state"), "conductor");
}

export class UnsafeDataDir extends Error {}

/**
 * Makes `dir` (and parents) and checks it: a real directory, not a symlink, owned by this user.
 * Tightens it to 0700 and its files to 0600, which also repairs folders made by older versions.
 * Throws UnsafeDataDir for a folder someone else owns or a symlink planted in its place.
 */
export function ensurePrivateDir(dir) {
  // lstat first: a symlink (even a dangling one, where mkdir would fail with an ordinary error)
  // or a file in the folder's place is refused outright, never tolerated.
  let pre;
  try {
    pre = lstatSync(dir);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (pre && !pre.isDirectory()) throw new UnsafeDataDir(`Conductor's data folder ${dir} is not a real directory.`);
  if (!pre) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory()) throw new UnsafeDataDir(`Conductor's data folder ${dir} is not a real directory.`);
  const me = uid();
  if (me === undefined) return dir; // Windows: no uids; the folder lives under the user's profile.
  if (st.uid !== me) throw new UnsafeDataDir(`Conductor's data folder ${dir} belongs to another user; refusing to use it.`);
  if ((st.mode & 0o777) !== 0o700) chmodSync(dir, 0o700);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    try {
      const s = lstatSync(p);
      if (s.isSymbolicLink() || s.uid !== me) continue; // never chmod through a link or someone else's file
      const want = s.isDirectory() ? 0o700 : 0o600;
      if ((s.mode & 0o777) !== want) chmodSync(p, want);
    } catch {
      /* gone meanwhile */
    }
  }
  return dir;
}

function checkOwnFile(fd, file) {
  const st = fstatSync(fd);
  const me = uid();
  if (!st.isFile() || (me !== undefined && st.uid !== me)) throw new UnsafeDataDir(`Refusing to write ${file}: not a regular file of this user.`);
}

/** Writes text atomically and privately: random temp name, exclusive create (never follows a link), rename. */
export function writePrivate(file, text) {
  const tmp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
  try {
    writeSync(fd, text);
  } catch (e) {
    closeSync(fd);
    try {
      unlinkSync(tmp);
    } catch {
      /* best effort */
    }
    throw e;
  }
  closeSync(fd);
  renameSync(tmp, file);
}

export const writeJsonPrivate = (file, data, space) => writePrivate(file, JSON.stringify(data, null, space));

/** Appends privately: creates 0600 if missing, never follows a symlink, refuses files of other users. */
export function appendPrivate(file, text) {
  const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | NOFOLLOW, 0o600);
  try {
    checkOwnFile(fd, file);
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/**
 * Claims a one-time marker: true for the first caller only, even when several processes race
 * (exclusive create). Used so that one prompt's first use of a component is learned exactly once.
 */
export function claimOnce(file) {
  try {
    closeSync(openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600));
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}
