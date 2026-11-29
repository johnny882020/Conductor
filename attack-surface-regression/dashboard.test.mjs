// The dashboard (/conductor:dashboard, `conductor ui`), on a real engine over the fixture: local
// only, every API call needs the launch token, and every view's data is served.

import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { createEngine } from "../scripts/lib/engine.mjs";
import { createUiServer } from "../scripts/ui/server.mjs";
import { envFor, fixture } from "./fixture.mjs";

const hostStatus = (base, path, host) =>
  new Promise((resolve, reject) => {
    const req = request(base + path, { headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });

test("dashboard: page, token, views, teach a word, tune and undo", { timeout: 120_000 }, async () => {
  const fx = fixture();
  const env = envFor(fx);
  const { server, token } = createUiServer({ engineFactory: () => createEngine({ env }) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { headers: { "x-conductor-token": token } };
  const post = (path, body, t = token) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(t ? { "x-conductor-token": t } : {}) }, body: JSON.stringify(body) });
  try {
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-security-policy"), /default-src 'none'/);
    const page = await home.text();
    assert.match(page, /What should Claude do\?/);
    assert.ok(!page.includes(token), "the page never carries the token");
    assert.equal((await fetch(base + "/app.css")).status, 200);
    assert.equal((await fetch(base + "/app.js")).status, 200);
    assert.equal((await fetch(base + "/nope")).status, 404);

    assert.equal((await fetch(base + "/api/summary")).status, 403, "reads need the token");
    assert.equal((await fetch(base + "/api/components", { headers: { "x-conductor-token": "nope" } })).status, 403);
    const summary = await (await fetch(base + "/api/summary", auth)).json();
    assert.ok(summary.total > 0);
    assert.equal(summary.dataDir, fx.data);
    assert.equal(summary.plugins >= 2, true);
    const components = await (await fetch(base + "/api/components", auth)).json();
    for (const id of ["deckmaker:pitch-deck", "release", "team-helper"]) assert.ok(components.some((c) => c.id === id), id);

    assert.equal((await post("/api/route", { prompt: "make an investor pitch deck now" }, null)).status, 403);
    assert.equal((await post("/api/route", { prompt: "make an investor pitch deck now" }, "wrong")).status, 403);
    const routed = await (await post("/api/route", { prompt: "make an investor pitch deck now" })).json();
    assert.equal(routed.parts[0].candidates[0].id, "deckmaker:pitch-deck");
    assert.match(routed.note, /^Conductor routing/);
    assert.deepEqual(await (await post("/api/route", { prompt: "ok" })).json(), { skip: "trivial" });

    assert.equal((await post("/api/synonyms", { group: "one" })).status, 400);
    assert.deepEqual(await (await post("/api/synonyms", { group: "keynote, slides" })).json(), { groups: 1 });
    assert.equal((await post("/api/rollback", {})).status, 200);
    const tuned = await post("/api/tune", {});
    assert.equal(tuned.status, 200);
    assert.equal(typeof (await tuned.json()).accepted, "boolean");

    const bad = await fetch(base + "/api/route", { method: "POST", headers: { "x-conductor-token": token }, body: "{not json" });
    assert.equal(bad.status, 400);
    const big = await fetch(base + "/api/route", { method: "POST", headers: { "x-conductor-token": token }, body: JSON.stringify({ prompt: "x".repeat(70_000) }) });
    assert.equal(big.status, 413);
    assert.equal(await hostStatus(base, "/api/summary", "evil.example"), 403, "a foreign Host header is refused");
    assert.equal(await hostStatus(base, "/", `localhost:${server.address().port}`), 200);
  } finally {
    server.close();
  }
});
