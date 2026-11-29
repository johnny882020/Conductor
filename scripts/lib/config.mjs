// Plugin options (userConfig), read from CLAUDE_PLUGIN_OPTION_<KEY uppercased> (the name Claude
// Code sets), with defaults. A value that is empty or not understood keeps the default.

const num = (v, d, min, max) => {
  if (v === undefined || String(v).trim() === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};
const bool = (v, d) => {
  const t = String(v ?? "").trim().toLowerCase();
  if (/^(1|true|yes|on)$/.test(t)) return true;
  if (/^(0|false|no|off)$/.test(t)) return false;
  return d;
};

export function readConfig(env = process.env) {
  const opt = (k) => env[`CLAUDE_PLUGIN_OPTION_${k.toUpperCase()}`];
  return {
    maxCandidates: num(opt("maxCandidates"), 5, 1, 12),
    minWords: num(opt("minWords"), 4, 1, 20),
    learn: bool(opt("learn"), true),
    showNote: bool(opt("showNote"), false),
  };
}
