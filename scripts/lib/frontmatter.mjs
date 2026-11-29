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
  // Strip a trailing comment ("value # note"), but not a '#' inside a word.
  return v.replace(/\s+#.*$/, "");
}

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
export function parseYaml(yaml) {
  const lines = String(yaml ?? "").split(/\r?\n/);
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
      let acc = trimmed;
      i++;
      while (i < lines.length) {
        acc += " " + lines[i].trim();
        if (closesQuote(acc, q)) break;
        i++;
      }
      data[key] = unquote(acc);
      i++;
      continue;
    }
    if (trimmed === "") {
      // A list or a nested map follows.
      const items = [];
      const raw = [];
      i++;
      while (i < lines.length && (lines[i].trim() === "" || indentOf(lines[i]) > 0 || /^-\s/.test(lines[i]))) {
        const l = lines[i];
        raw.push(l);
        const li = /^\s*-\s+(.*)$/.exec(l);
        if (li) items.push(scalar(li[1]));
        i++;
      }
      const meaningful = raw.filter((l) => l.trim());
      data[key] = meaningful.length && meaningful.every((l) => /^\s*-\s/.test(l)) ? items : meaningful.join("\n");
      continue;
    }
    // Plain scalar, possibly continued on more-indented lines.
    let value = rest;
    i++;
    while (i < lines.length && lines[i].trim() !== "" && indentOf(lines[i]) > 0 && !/^\s*-\s/.test(lines[i])) {
      value += " " + lines[i].trim();
      i++;
    }
    data[key] = scalar(value);
  }
  return data;
}

function closesQuote(s, q) {
  if (s.length < 2 || !s.endsWith(q)) return false;
  if (q === "'") {
    // '' is an escaped quote; count trailing quotes.
    const trail = /'+$/.exec(s)[0].length;
    return s.length > 1 && (trail % 2 === 1 || s === "''");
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
  if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
  return String(v)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
