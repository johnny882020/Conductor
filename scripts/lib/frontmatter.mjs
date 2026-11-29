// A small reader for the YAML frontmatter used by SKILL.md, agent and command files.
// It covers what those files use: scalars, single- and double-quoted strings (also over several
// lines), block scalars (| and >), inline lists [a, b], and "- item" lists. Nested maps are kept
// as raw text, since routing never needs them. No dependencies, never throws.

/** Splits "---\n<yaml>\n---\n<body>" into its parts. Returns {data: {}, body} when there is none. */
export function splitFrontmatter(text) {
  const src = String(text ?? "").replace(/^﻿/, "");
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { yaml: "", body: src };
  return { yaml: m[1], body: src.slice(m[0].length) };
}

function unquote(raw) {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v
      .slice(1, -1)
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function scalar(raw) {
  const v = raw.trim();
  if (v === "") return "";
  if (v.startsWith('"') || v.startsWith("'")) return unquote(v);
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null" || v === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return splitInlineList(inner).map((x) => scalar(x));
  }
  // Strip a trailing comment ("value # note"), but not a '#' inside a word. A linear scan: the
  // regex /\s+#.*$/ backtracks quadratically on long runs of spaces.
  return stripComment(v);
}

function stripComment(v) {
  for (let i = v.indexOf("#"); i > 0; i = v.indexOf("#", i + 1)) {
    if (v[i - 1] === " " || v[i - 1] === "\t") {
      let j = i - 1;
      while (j > 0 && (v[j - 1] === " " || v[j - 1] === "\t")) j--;
      return v.slice(0, j);
    }
  }
  return v;
}

/** "- item" → "item"; undefined when the line is not a list item. Linear, no backtracking regex. */
function listItem(line) {
  let i = 0;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  if (line[i] !== "-") return undefined;
  const next = line[i + 1];
  if (next !== " " && next !== "\t") return undefined;
  i += 1;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  return line.slice(i);
}
const isListItem = (line) => listItem(line) !== undefined;

function splitInlineList(s) {
  const out = [];
  let cur = "";
  let q = "";
  for (const ch of s) {
    if (q) {
      cur += ch;
      if (ch === q) q = "";
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const indentOf = (line) => /^ */.exec(line)[0].length;

/** Parses the top-level keys of a YAML frontmatter block. */
/** Longest frontmatter line read; longer lines are cut. Routing never needs more. */
export const MAX_LINE_CHARS = 8192;
/** A quoted value may continue over at most this many lines or characters. */
export const MAX_QUOTED_LINES = 200;
export const MAX_VALUE_CHARS = 16384;

export function parseYaml(yaml) {
  const lines = String(yaml ?? "")
    .split(/\r?\n/)
    .map((l) => (l.length > MAX_LINE_CHARS ? l.slice(0, MAX_LINE_CHARS) : l));
  const data = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = /^([A-Za-z_][\w.-]*)\s*:(.*)$/.exec(line);
    if (!m || indentOf(line) > 0) {
      i++;
      continue;
    }
    const key = m[1];
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      i++;
      continue;
    }
    const rest = m[2];
    const trimmed = rest.trim();
    // Block scalar: | or > with optional chomping/indent indicators.
    if (/^[|>][+-]?\d*$/.test(trimmed)) {
      const folded = trimmed.startsWith(">");
      const block = [];
      i++;
      while (i < lines.length && (lines[i].trim() === "" || indentOf(lines[i]) > 0)) {
        block.push(lines[i]);
        i++;
      }
      const min = Math.min(...block.filter((l) => l.trim()).map(indentOf), Infinity);
      const body = block.map((l) => l.slice(Number.isFinite(min) ? min : 0));
      data[key] = (folded ? body.join(" ").replace(/\s+/g, " ") : body.join("\n")).trim();
      continue;
    }
    // A quoted string that continues on following lines.
    const q = trimmed[0];
    if ((q === '"' || q === "'") && !closesQuote(trimmed, q)) {
      // Collect the lines and test only the newest one for the closing quote: testing the whole
      // growing text on every line was quadratic. Bounded in lines and characters.
      const parts = [trimmed];
      let size = trimmed.length;
      i++;
      while (i < lines.length && parts.length <= MAX_QUOTED_LINES && size <= MAX_VALUE_CHARS) {
        const l = lines[i].trim();
        parts.push(l);
        size += l.length + 1;
        if (closesQuote(l, q, true)) break;
        i++;
      }
      data[key] = unquote(parts.join(" ").slice(0, MAX_VALUE_CHARS));
      i++;
      continue;
    }
    if (trimmed === "") {
      // A list or a nested map follows.
      const items = [];
      const raw = [];
      i++;
      while (i < lines.length && (lines[i].trim() === "" || indentOf(lines[i]) > 0 || (lines[i][0] === "-" && isListItem(lines[i])))) {
        const l = lines[i];
        raw.push(l);
        const li = listItem(l);
        if (li !== undefined) items.push(scalar(li));
        i++;
      }
      const meaningful = raw.filter((l) => l.trim());
      data[key] = meaningful.length && meaningful.every(isListItem) ? items : meaningful.join("\n").slice(0, MAX_VALUE_CHARS);
      continue;
    }
    // Plain scalar, possibly continued on more-indented lines.
    let value = rest;
    i++;
    while (i < lines.length && lines[i].trim() !== "" && indentOf(lines[i]) > 0 && !isListItem(lines[i]) && value.length <= MAX_VALUE_CHARS) {
      value += " " + lines[i].trim();
      i++;
    }
    data[key] = scalar(value.slice(0, MAX_VALUE_CHARS));
  }
  return data;
}

/**
 * Whether `s` ends the quoted value. For a continuation line (`more`), `s` is that line alone, so a
 * lone closing quote counts. Trailing quotes are counted with a backward loop (linear).
 */
function closesQuote(s, q, more = false) {
  if (!s.endsWith(q) || (!more && s.length < 2)) return false;
  if (q === "'") {
    // '' is an escaped quote; count trailing quotes.
    let trail = 0;
    for (let k = s.length - 1; k >= 0 && s[k] === "'"; k--) trail++;
    if (more) return trail % 2 === 1;
    return trail % 2 === 1 || s === "''";
  }
  let backslashes = 0;
  for (let k = s.length - 2; k >= 0 && s[k] === "\\"; k--) backslashes++;
  return backslashes % 2 === 0;
}

/** Frontmatter data and body of a Markdown file. */
export function parseFrontmatter(text) {
  const { yaml, body } = splitFrontmatter(text);
  return { data: parseYaml(yaml), body };
}

/** A field as a list of strings, whether it was written as a list, inline list or comma string. */
export function asList(v) {
  if (v == null || v === "") return [];
  const prim = (x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean";
  if (Array.isArray(v)) return v.filter(prim).map((x) => String(x)).filter(Boolean);
  if (!prim(v)) return [];
  return String(v)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
