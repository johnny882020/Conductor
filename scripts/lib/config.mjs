// Plugin options (userConfig), read from CLAUDE_PLUGIN_OPTION_<KEY>, with defaults.

const num = (v, d, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};
const bool = (v, d) => (v === undefined || v === "" ? d : !/^(0|false|no|off)$/i.test(String(v)));

export function readConfig(env = process.env) {
  const opt = (k) => env[`CLAUDE_PLUGIN_OPTION_${k.toUpperCase()}`] ?? env[`CLAUDE_PLUGIN_OPTION_${k}`];
  return {
    maxCandidates: num(opt("maxCandidates"), 5, 1, 12),
    minWords: num(opt("minWords"), 4, 1, 20),
    learn: bool(opt("learn"), true),
    showNote: bool(opt("showNote"), false),
  };
}
