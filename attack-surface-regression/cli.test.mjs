// The CLI, as the shipped skills run it (explain: route, doctor, stats, bench; improve: report,
// synonyms add, cases add, tune, rollback) and as the README lists it (index, ui is in dashboard.test).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../scripts/cli.mjs";
import { fixture, jsonl, tmp, withEnv } from "./fixture.mjs";

test("CLI: every command a skill or the README names runs and prints what it should", { timeout: 120_000 }, async () => {
  const fx = fixture();
  await withEnv(fx, async () => {
    const lines = [];
    const out = (s) => lines.push(s);
    assert.equal(await main(["index"], out), 0);
    assert.match(lines.at(-1), /^(Rebuilt|Up to date): \d+ components\.$/);

    assert.equal(await main(["route", "make", "a", "pitch", "deck", "for", "investors"], out), 0);
    assert.match(lines.at(-1), /^Conductor routing /);
    assert.match(lines.at(-1), /deckmaker:pitch-deck/);
    assert.equal(await main(["route", "--json", "make", "a", "pitch", "deck", "for", "investors"], out), 0);
    const routed = JSON.parse(lines.at(-1));
    assert.equal(routed.candidates[0].id, "deckmaker:pitch-deck");
    assert.ok(routed.shape && routed.confidence);
    assert.equal(await main(["route", "--deep", "pitch", "deck"], out), 0);
    assert.match(lines.at(-1), /deckmaker:pitch-deck/);
    assert.equal(await main(["route", "ok"], out), 0);
    assert.equal(lines.at(-1), "Skipped (trivial).");
    assert.equal(await main(["route"], out), 2, "a prompt is required");

    lines.length = 0;
    assert.equal(await main(["doctor"], out), 0);
    assert.ok(lines.some((l) => /^Found \d+ components in \d+ ms from 2 plugins\.$/.test(l)), lines.join("\n"));
    assert.ok(lines.includes("  project components: 2"), lines.join("\n"));
    assert.ok(lines.includes("  user components: 2"), lines.join("\n"));

    assert.equal(await main(["stats"], out), 0);
    assert.match(lines.at(-1), /^Components started: \d+; suggested by Conductor: \d+/);
    assert.equal(await main(["bench"], out), 0);
    assert.ok(lines.some((l) => l.startsWith("Seed cases:")));

    assert.equal(await main(["synonyms", "add", "deck,slides,keynote"], out), 0);
    assert.equal(lines.at(-1), "Added synonym group (deck, slides, keynote). 1 local groups.");
    assert.deepEqual(JSON.parse(readFileSync(join(fx.data, "synonyms.local.json"), "utf8")), [["deck", "slides", "keynote"]]);
    assert.equal(await main(["synonyms", "add"], out), 2);
    assert.equal(await main(["synonyms", "add", "lonely"], out), 2);

    assert.equal(await main(["cases", "add", "make slides for the board", "deckmaker:pitch-deck"], out), 0);
    assert.match(lines.at(-1), /^Added a case: "make slides for the board"/);
    const added = jsonl(join(fx.data, "cases.jsonl")).at(-1);
    assert.deepEqual(added.expect, ["deckmaker:pitch-deck"]);
    assert.equal(added.source, "user");
    assert.ok(!JSON.stringify(added).includes("make slides for the board"), "stems only, not the prompt");
    assert.equal(await main(["cases", "add"], out), 2);

    assert.equal(await main(["report"], out), 0);
    assert.ok(lines.some((l) => l.startsWith("Seed: top-1")));
    assert.equal(await main(["report", "--json"], out), 0);
    const report = JSON.parse(lines.at(-1));
    assert.ok(report.seed && Array.isArray(report.tuning) && report.usage);

    assert.equal(await main(["tune", "--quiet"], out), 0);
    assert.ok(existsSync(join(fx.data, "params.json")), "tuning keeps a record");
    assert.equal(await main(["rollback"], out), 0);
    assert.match(lines.at(-1), /^(Rolled back to .+|Nothing to roll back)\.$/);

    const cat = join(tmp(), "catalog.json");
    assert.equal(await main(["export-catalog", cat], out), 0);
    const catalog = JSON.parse(readFileSync(cat, "utf8"));
    assert.ok(catalog.some((e) => e.id === "deckmaker:pitch-deck"));
    assert.ok(catalog.every((e) => !("path" in e)), "names and descriptions only");
    assert.equal(await main(["export-catalog"], out), 2);

    assert.equal(await main([], out), 0, "usage");
    assert.equal(await main(["nope"], out), 2);
  });
});

test("CLI: tune prints before and after, and learned cases count", { timeout: 120_000 }, async () => {
  const fx = fixture();
  await withEnv(fx, async () => {
    const lines = [];
    const out = (s) => lines.push(s);
    assert.equal(await main(["cases", "add", "make an investor pitch deck", "deckmaker:pitch-deck"], out), 0);
    assert.equal(await main(["tune"], out), 0);
    assert.ok(lines.some((l) => /^Tuned in \d+ ms over \d+ evaluations: /.test(l)), lines.join("\n"));
    assert.ok(lines.some((l) => l.startsWith("  before: ")));
    assert.ok(lines.some((l) => l.startsWith("  after:  ")));
  });
});
