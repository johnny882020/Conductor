# Evaluation, 2026-11-29: four models, 420 live runs

## Method

- **Prompts:** 60 new prompts, none used for tuning. 45 have an installed skill that fits (positive), 15 are everyday questions no skill fits (negative).
- **Runs:** each prompt ran headless (`claude -p`, at most 3 turns) in a fresh empty folder. Shell, file-writing, web and Workflow tools were blocked.
- **Arms:**

  | Arm | Setup |
  |---|---|
  | off | No Conductor |
  | on | Conductor |
  | lean | Conductor plus a trimmed skill listing (`skillListingBudgetFraction: 0.002`) |

- **Coverage:** Sonnet ran all 3 arms on all 60 prompts and Haiku ran off/lean on all 60. Opus and Fable ran off/lean on a stratified 30 (23 positive, 7 negative).
- **Scoring:**
  - **TP:** the first skill or agent Claude called is a right one.
  - **FP:** a wrong skill, or any skill on a negative prompt.
  - **FN:** no skill on a positive prompt.
  - **TN:** no skill on a negative prompt.
- **Statistics:** 95% intervals are Wilson. "Paired" is McNemar's exact test against the off arm. The AUC measures how well Conductor's confidence predicts that Claude ends up right.

## Results

| Model | Arm | Accuracy [95% CI] | PPV | NPV | Sensitivity | Specificity | AUC | Paired vs off | $/run |
|---|---|---|---|---|---|---|---|---|---|
| Haiku 5.5 | off | 48.3% [36.2–60.7] | 100% | 32.6% | 31.1% | 100% | 0.85 | | 0.009 |
| Haiku 5.5 | lean | **65.0% [52.4–75.8]** | 100% | 41.7% | **53.3%** | 100% | 0.80 | **+12 / −2, p = 0.013** | **0.008** |
| Sonnet 5.5 | off | 55.0% [42.5–66.9] | 100% | 35.7% | 40.0% | 100% | 0.70 | | 0.099 |
| Sonnet 5.5 | on | 58.3% [45.7–69.9] | 100% | 37.5% | 44.4% | 100% | 0.66 | +3 / −1, p = 0.63 | 0.099 |
| Sonnet 5.5 | lean | 56.7% [44.1–68.4] | 100% | 36.6% | 42.2% | 100% | 0.68 | +2 / −1, p = 1.0 | 0.095 |
| Opus 5.5 | off | 76.7% [59.1–88.2] | 100% | 50.0% | 69.6% | 100% | 0.85 | | 0.382 |
| Opus 5.5 | lean | 73.3% [55.6–85.8] | 100% | 46.7% | 65.2% | 100% | 0.80 | +0 / −1, p = 1.0 | 0.389 |
| Fable 5.2 | off | 80.0% [62.7–90.5] | 100% | 53.8% | 73.9% | 100% | 0.83 | | 0.772 |
| Fable 5.2 | lean | 80.0% [62.7–90.5] | 100% | 53.8% | 73.9% | 100% | 0.90 | +1 / −1, p = 1.0 | 0.773 |

Offline, on 161 prompts against the fixed 680-component catalog:

| Accuracy | PPV | NPV | Sensitivity | Specificity | AUC |
|---|---|---|---|---|---|
| 92.5% | 96.2% | 75.0% | 94.8% | 80.8% | 0.954 |

## What it means

1. **No harm, on any model.** PPV and specificity are 100% in every arm. Conductor never steered Claude to a wrong skill, or to a skill when none fits.
2. **The cheaper the model, the bigger the gain.**
   - Haiku gains 17 points of accuracy and 22 of sensitivity, which is significant (p = 0.013).
   - Sonnet gains 2–3 points, which is not significant.
   - Opus and Fable already route well on their own; no change.
3. **Better results for less money.** On the same 60 prompts, **Haiku with Conductor (65.0%) beats Sonnet without it (55.0%) at about 1/12 the cost per run** ($0.008 vs $0.099). Haiku off is 48.3%.
4. **The lean listing saves 2–4%.** Most of a run's tokens are the conversation itself (75–155k per 3-turn run), not the skill listing.
5. **Errors are false negatives: Claude answered without a skill.** For the premium models most of these are reasonable:
   - searching mail and calendar before drafting a follow-up;
   - reading the code before writing API docs;
   - using the built-in Design System artifact.

   The labels are stricter than a human judge.

## Caveats

- 60 prompts (30 for Opus and Fable) means wide intervals; only the Haiku result is statistically significant.
- Runs stop after 3 turns, so "first skill called" is a proxy for routing, not for output quality.
- The labels list acceptable components per prompt; other reasonable routes count as misses.

## Recommendations followed in 0.2

- Route skill-backed work to cheaper models with Conductor: `/conductor:conduct` and the ultra workflow give clear-winner, skill-backed parts to Haiku subagents, use Sonnet for open-ended parts, and keep Opus for hard work and final checks.
- Keep Conductor's own cost small:
  - the clear-winner note is about 172 tokens (down from about 400);
  - the always-on footprint is 373 tokens (down from 621).
- Offer the lean listing as an option, not a default; it saves little.
