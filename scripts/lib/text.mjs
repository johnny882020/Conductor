// Tokenising, a light English stemmer and stopwords for routing. Deterministic and dependency-free.

const STOP = new Set(
  `a an and are as at be been but by can could do does for from had has have how i if in into is it its
  me my of on or our please should so some than that the their them then there these this those to us
  use using was we what when where which while who why will with would you your want need help make let
  get got just also any all can't cannot dont don't i'm im it's ive i've like via per etc new some
  claude task thing things something stuff way make makes making create creating build building prepare
  set up do doing give show today month week year now quick quickly simple good best really one two`.split(/\s+/),
);

/** Longest word kept: no real word is longer, and a hostile 260k-character "word" stays cheap. */
export const MAX_WORD_CHARS = 64;
const isPH = (c) => c === "+" || c === "#";

/**
 * Trims leading and trailing runs of + and #, keeping a trailing "#" or "++" (c#, c++). Index loops,
 * not /[+#]+$/, which backtracks quadratically on long runs.
 */
function trimPlusHash(w) {
  let a = 0;
  while (a < w.length && isPH(w[a])) a++;
  let b = w.length;
  while (b > a && isPH(w[b - 1])) b--;
  const lead = w.slice(0, a);
  const tail = w.slice(b);
  const keep = (m) => (m === "#" || m === "++" ? m : "");
  return (keep(lead) + w.slice(a, b) + keep(tail)).slice(0, MAX_WORD_CHARS);
}

/** Lower-case words of 2+ characters (letters, digits), splitting camelCase and kebab-case. */
export function words(text) {
  return String(text ?? "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}+#]+/u)
    .map(trimPlusHash)
    .filter((w) => w.length >= 2 || /^\p{N}$/u.test(w));
}

/** A conservative suffix stripper: enough to match "decks"/"deck", "reviewing"/"review". */
export function stem(w) {
  if (w.length <= 3) return w;
  let s = w;
  if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "y";
  else if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("es") && /(?:ch|sh|x|z|ss)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith("s") && !s.endsWith("ss") && !s.endsWith("us") && !s.endsWith("is")) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith("ing")) s = undouble(s.slice(0, -3));
  else if (s.length > 4 && s.endsWith("ed") && !s.endsWith("eed")) s = undouble(s.slice(0, -2));
  else if (s.length > 5 && s.endsWith("ly")) s = s.slice(0, -2);
  if (s.length > 6 && s.endsWith("ation")) s = s.slice(0, -5) + "e";
  else if (s.length > 5 && s.endsWith("ment")) s = s.slice(0, -4);
  else if (s.length > 4 && s.endsWith("er") && !s.endsWith("eer")) s = s.slice(0, -2);
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

function undouble(s) {
  return /([bdfgklmnprt])\1$/.test(s) ? s.slice(0, -1) : s;
}

/** Stemmed content tokens, stopwords removed. */
export function tokens(text) {
  return words(text)
    .filter((w) => !STOP.has(w))
    .map(stem)
    .filter((w) => w.length >= 2);
}

/** Lower-cased text with single spaces, for phrase matching. */
export function normalizePhrase(text) {
  return ` ${words(text).join(" ")} `;
}

export const isStopword = (w) => STOP.has(w);
