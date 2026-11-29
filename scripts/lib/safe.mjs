// Text from installed plugins and project folders is untrusted: it reaches Claude's context (the
// routing note, CLI output that skills read) and the user's terminal. These helpers make it safe.

/**
 * Removes control, bidi and zero-width characters (ESC included, so no terminal escape sequence
 * survives), flattens line breaks and turns angle brackets into look-alikes, so the text cannot
 * fake a tag (</system-reminder>), start a line of its own, or drive a terminal.
 */
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export function clean(text) {
  return String(text ?? "")
    .replace(CONTROL, " ")
    .replace(INVISIBLE, "")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203A");
}

export const MAX_ID_CHARS = 120;
const ID_CHAR = /[^\p{L}\p{N}._:@/+\- ]/gu;

/**
 * A component id as Conductor stores and prints it: letters, digits, `._:@/+-`, `_` and single
 * spaces (some MCP server keys have them), at most 120 characters. Real ids are unchanged; a
 * hostile name loses its markup, escapes and length.
 */
export function safeId(id) {
  return clean(id).replace(ID_CHAR, "-").replace(/ {2,}/g, " ").trim().slice(0, MAX_ID_CHARS);
}

/** Every string in a JSON-able value run through clean(), for CLI output that Claude reads. */
export function cleanDeep(value) {
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map(cleanDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), cleanDeep(v)]));
  return value;
}

/** A manifest or frontmatter field as text: strings, numbers and booleans only; anything else is "". */
export const str = (v) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
