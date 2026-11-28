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

/** Cuts text at a word boundary with an ellipsis. */
export function compact(text, max) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "")}…`;
}

/**
 * Formats the note. `results` from rank(), `shape` from taskShape(), `conf` from confidence().
 * `total` is the index size. `keywords` feed a SearchPlugins hint when confidence is low.
 */
function candidateLine(r, label, descMax, show) {
  const d = r.doc;
  const how = (HOW[d.kind] ?? HOW.tool)(d.id);
  const userOnly = d.modelInvocable === false ? " Only the user can start it: suggest they type /" + d.id + "." : "";
  const terms = [...new Set(r.matched.map(show))].slice(0, 5);
  const why = terms.length ? ` Matched: ${terms.join(", ")}.` : " Matched by related terms only.";
  return `${label} ${d.id} (${d.kind}): ${compact(d.description, descMax)} Use via ${how}.${why}${userOnly}`;
}

/**
 * Formats the note. Either `results` (one list) or `parts` ([{text, results}], one list per part
 * of a multi-part task). `show(stem)` maps a stem back to the user's own word.
 */
export function formatBrief({ results = [], parts, shape, conf, total, keywords = [], deep = false, show = (s) => s }) {
  const lines = [];
  lines.push(`Conductor routing (local index of ${total} skills, agents, commands and tools; these are suggestions and the choice is Claude's):`);
  if (parts?.length) {
    const descMax = 110;
    parts.forEach((p, i) => {
      lines.push(`Part ${i + 1}: "${compact(p.text, 90)}"`);
      if (!p.results.length) lines.push("  - no strong match; do it directly or with a general-purpose subagent.");
      p.results.forEach((r) => lines.push(candidateLine(r, "  -", descMax, show)));
    });
  } else {
    const descMax = deep ? 120 : 160;
    results.forEach((r, i) => lines.push(candidateLine(r, `${i + 1}.`, descMax, show)));
  }
  if (shape?.advice) lines.push(`Task shape: ${shape.kind}. ${shape.advice}`);
  lines.push(`Match confidence: ${conf.level}.`);
  if (conf.level === "low") {
    const kw = keywords.length ? ` with keywords ${keywords.map((k) => `"${k}"`).join(", ")}` : "";
    lines.push(`No installed component matches strongly. If none of these fit, SearchPlugins${kw} can find a plugin to suggest, or the task can be done directly.`);
  }
  const out = lines.join("\n");
  // Too long: drop the last candidate and try again.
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
    `Conductor is active: a local index of ${total} installed skills, agents, commands, workflows and MCP tools.`,
    "Prompts may carry a \"Conductor routing\" note listing the best-matching components, how to start each one, a suggested task shape and a match confidence.",
    "The candidates are suggestions computed by keyword matching; Claude decides what fits, and may ignore them.",
    "Skills start with the Skill tool, agents with the Agent tool (subagent_type), MCP tools by name or through ToolSearch.",
    "Independent parts of a task can run as parallel background subagents, each with a self-contained brief; an independent check can follow (conductor:verifier).",
    "/conductor:conduct runs full orchestration for a large task. Conductor changes no permissions: every tool call still follows the user's permission mode and rules.",
  ].join(" ");
}
