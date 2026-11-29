// Classification metrics for routing evaluations: confusion matrix, accuracy, PPV, NPV,
// sensitivity, specificity with Wilson 95% intervals, ROC AUC (Mann-Whitney) and McNemar's test.

/** Wilson score interval for k successes out of n. */
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/**
 * Confusion matrix and the usual rates. Each item is {actual: boolean, predicted: boolean}.
 * Positive = "an installed component fits and should be used".
 */
export function confusion(items) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const { actual, predicted } of items) {
    if (actual && predicted) tp++;
    else if (!actual && predicted) fp++;
    else if (!actual && !predicted) tn++;
    else fn++;
  }
  const rate = (k, n) => ({ value: n ? k / n : null, ci: wilson(k, n), k, n });
  return {
    tp, fp, tn, fn,
    accuracy: rate(tp + tn, tp + fp + tn + fn),
    ppv: rate(tp, tp + fp),
    npv: rate(tn, tn + fn),
    sensitivity: rate(tp, tp + fn),
    specificity: rate(tn, tn + fp),
  };
}

/** ROC AUC from scores of positives and negatives (Mann-Whitney U; ties count half). */
export function auc(scored) {
  const pos = scored.filter((s) => s.actual).map((s) => s.score);
  const neg = scored.filter((s) => !s.actual).map((s) => s.score);
  if (!pos.length || !neg.length) return null;
  let u = 0;
  for (const p of pos) for (const n of neg) u += p > n ? 1 : p === n ? 0.5 : 0;
  return u / (pos.length * neg.length);
}

/** Exact two-sided McNemar test on paired outcomes: b = A right & B wrong, c = A wrong & B right. */
export function mcnemar(b, c) {
  const n = b + c;
  if (!n) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  let coef = 1; // C(n, 0)
  for (let i = 0; i <= k; i++) {
    if (i > 0) coef = (coef * (n - i + 1)) / i;
    tail += coef;
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

const pct = (x) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
export const fmtRate = (r) => `${pct(r.value)} [${pct(r.ci[0])}–${pct(r.ci[1])}] (${r.k}/${r.n})`;
