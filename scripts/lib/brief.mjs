// The routing note added to Claude's context: short, factual, under the hook size cap.

export const MAX_BRIEF_CHARS = 2000;

const HOW = {
  skill: (id) => `Skill tool: ${id}`,
  command: (id) => `Skill tool: ${id}`,
  agent: (id) => `Agent tool, subagent_type ${id}`,
  workflow: (id) => `Workflow ${id} (only with the user's opt-in)`,
  mcp: (id) => `MCP tools ${id}__* (ToolSearch "${id.replace(/^mcp__/, "").replace(/_/g, " ")}" if not loaded)`,
  tool: (id) => `${id} tool`,
};

/**
 * Makes text from installed plugins safe to place in Claude's context: removes control, bidi and
 * zero-width characters, flattens line breaks and turns angle brackets into look-alikes, so a
 * description cannot fake a tag (</system-reminder>) or start a line of its own.
 */
export function clean(text) {
  return String(text ?? "")
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .replace(/</g, "‹")
    .replace(/>/g, "›");
}

/** Cuts text at a word boundary with an ellipsis. */
export function compact(text, max) {
  const t = clean(text).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "")}…`;
}

function candidateLine(r, label, descMax, show) {
  const d = r.doc;
  const id = compact(d.id, 120);
  const how = (HOW[d.kind] ?? HOW.tool)(id);
  const userOnly = d.modelInvocable === false ? " Only the user can start it: suggest they type /" + id + "." : "";
  const terms = [...new Set(r.matched.map(show))].slice(0, 4).map((t) => compact(t, 40));
  const why = terms.length ? ` Matched: ${terms.join(", ")}.` : "";
  return `${label} ${id} (${d.kind}): ${compact(d.description, descMax)} Use via ${how}.${why}${userOnly}`;
}

/** How many candidates to show: one clear winner plus names of alternatives, else three. */
export function shownCount(conf, deep) {
  if (deep) return 8;
  return conf?.clear ? 1 : 3;
}

const alternatives = (rs) => (rs.length ? ` Alternatives if it does not fit: ${rs.map((r) => compact(r.doc.id, 120)).join(", ")}.` : "");

/**
 * Formats the note: short and firm when one candidate clearly wins, a short list otherwise.
 * Either `results` (one list) or `parts` ([{text, results, conf}], one list per part of a
 * multi-part task). `show(stem)` maps a stem back to the user's own word.
 */
export function formatBrief({ results = [], parts, shape, conf, total, keywords = [], deep = false, show = (s) => s }) {
  const lines = [`Conductor routing (local index of ${total} components; suggestions, Claude decides):`];
  if (parts?.length) {
    parts.forEach((p, i) => {
      lines.push(`Part ${i + 1}: "${compact(p.text, 80)}"`);
      if (!p.results.length) return lines.push("  - no installed component fits; do it directly or with a general-purpose subagent.");
      const n = p.conf?.clear && !deep ? 1 : 2;
      p.results.slice(0, n).forEach((r) => lines.push(candidateLine(r, "  -", 100, show)));
      if (n === 1) lines.push(`   ${alternatives(p.results.slice(1, 3)).trim()}`);
    });
  } else if (results.length && conf?.clear && !deep) {
    const best = results[0];
    lines.push(`An installed ${best.doc.kind} is built for this task:`);
    lines.push(candidateLine(best, "", 150, show).trim());
    const alt = alternatives(results.slice(1, 3)).trim();
    if (alt) lines.push(alt);
  } else {
    results.slice(0, shownCount(conf, deep)).forEach((r, i) => lines.push(candidateLine(r, `${i + 1}.`, deep ? 110 : 130, show)));
  }
  if (shape?.advice && shape.kind !== "single") lines.push(`Task shape: ${shape.kind}. ${shape.advice}`);
  lines.push(`Match confidence: ${conf.level}.`);
  if (!results.length || (conf.level === "low" && conf.value < 0.12)) {
    const kw = keywords.length ? ` with keywords ${keywords.map((k) => `"${k}"`).join(", ")}` : "";
    lines.push(`Nothing installed fits well. SearchPlugins${kw} can find a plugin to suggest, or the task can be done directly.`);
  }
  const out = lines.join("\n");
  if (out.length > MAX_BRIEF_CHARS) {
    if (parts?.length && parts.some((p) => p.results.length > 1)) {
      const longest = parts.reduce((a, b) => (b.results.length > a.results.length ? b : a));
      const trimmed = parts.map((p) => (p === longest ? { ...p, results: p.results.slice(0, -1) } : p));
      return formatBrief({ parts: trimmed, shape, conf, total, keywords, deep, show });
    }
    if (!parts?.length && results.length > 1) return formatBrief({ results: results.slice(0, -1), shape, conf, total, keywords, deep, show });
  }
  return out.length > MAX_BRIEF_CHARS ? compact(out, MAX_BRIEF_CHARS) : out;
}

/** The note added once per session, describing what Conductor does. Factual, not imperative. */
export function sessionNote(total) {
  return [
    `Conductor indexes the ${total} installed skills, agents, commands and tools.`,
    "Prompts may carry a \"Conductor routing\" note: the best-matching components and how to start each, from keyword matching. Claude decides what fits.",
    "Independent parts of a task can run as parallel subagents; conductor:verifier can check the result. Permissions are unchanged.",
  ].join(" ");
}
