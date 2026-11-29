import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex } from "../scripts/lib/index.mjs";
import { route } from "../scripts/lib/route.mjs";
import { APP_CSS, APP_JS, pageHtml } from "../scripts/ui/page.mjs";
import { api, createUiServer } from "../scripts/ui/server.mjs";
import { tmp } from "./helpers.mjs";

const E = (id, description, extra = {}) => ({ id, kind: "skill", plugin: id.split(":")[0], description, whenToUse: "", triggers: [], argHint: "", keywords: [], aliases: [], modelInvocable: true, userInvocable: true, ...extra });
const index = buildIndex([E("deck:pitch", "Build investor pitch decks."), E("eng:debug", "Debug errors and stack traces."), E("rel:ship", "Release the package.", { modelInvocable: false })]);
const dir = tmp("conductor-ui-");
const fakeEngine = () => ({
  index,
  dir,
  params: undefined,
  synonyms: new Map(),
  route: (p, o = {}) => route(p, { index, synonyms: new Map(), ...o }),
  seedCases: () => [{ prompt: "make an investor pitch deck", expect: ["deck:pitch"] }, { prompt: "ok", skip: true }],
  learnedCases: () => [],
});

test("ui api: route, components, summary, synonyms, tune, rollback", () => {
  const a = api(fakeEngine);
  assert.deepEqual(a.route("ok"), { skip: "trivial" });
  const r = a.route("build an investor pitch deck, then debug the stack trace errors");
  assert.equal(r.parts.length, 2);
  assert.equal(r.parts[0].candidates[0].id, "deck:pitch");
  assert.ok(r.parts[0].candidates[0].matched.includes("pitch"));
  assert.match(r.note, /Conductor routing/);
  assert.equal(a.route("release the package version now please").parts[0].candidates[0].userOnly, true);
  assert.equal(a.components().length, 3);
  const s = a.summary();
  assert.equal(s.total, 3);
  assert.equal(s.kinds.skill, 3);
  assert.equal(s.bench.top1, 1);
  assert.equal(a.addSynonyms("deck, slides").groups, 1);
  assert.throws(() => a.addSynonyms("one"), /at least two/);
  const t = a.tune();
  assert.equal(typeof t.accepted, "boolean");
  assert.equal(a.rollback().rolledBack, false);
});

test("ui page: strict structure, no external resources, no secret in the page", () => {
  const html = pageHtml();
  assert.doesNotMatch(html, /conductor-token|t0k/, "the page never carries the token");
  assert.match(APP_JS, /location\.hash/, "the token comes from the address fragment");
  assert.match(APP_JS, /history\.replaceState/, "and is removed from the address bar");
  assert.doesNotMatch(html + APP_CSS + APP_JS, /https?:\/\/(?!www\.w3\.org)/, "no external URLs");
  assert.match(APP_CSS, /prefers-reduced-motion/);
  assert.match(APP_CSS, /\[hidden\]\{display:none !important\}/);
  new Function(APP_JS); // parses
});

test("ui server: localhost only, token required for every API call, routes and errors", async () => {
  const { server, token } = createUiServer({ token: "t0k", engineFactory: fakeEngine });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(base + "/");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-security-policy"), /default-src 'none'/);
    const page = await home.text();
    assert.match(page, /What should Claude do\?/);
    assert.ok(!page.includes(token), "GET / does not hand out the token");
    assert.equal((await fetch(base + "/app.css")).status, 200);
    assert.equal((await fetch(base + "/app.js")).status, 200);
    const auth = { headers: { "x-conductor-token": token } };
    assert.equal((await fetch(base + "/api/summary")).status, 403, "reads need the token too");
    assert.equal((await fetch(base + "/api/components", { headers: { "x-conductor-token": "nope" } })).status, 403);
    assert.equal((await (await fetch(base + "/api/summary", auth)).json()).total, 3);
    assert.equal((await (await fetch(base + "/api/components", auth)).json()).length, 3);
    assert.equal((await fetch(base + "/nope")).status, 404);
    const post = (path, body, t = token) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...(t ? { "x-conductor-token": t } : {}) }, body: JSON.stringify(body) });
    assert.equal((await post("/api/route", { prompt: "investor pitch deck please now" }, null)).status, 403);
    assert.equal((await post("/api/route", { prompt: "investor pitch deck please now" }, "wrong")).status, 403);
    const routed = await (await post("/api/route", { prompt: "make an investor pitch deck now" })).json();
    assert.equal(routed.parts[0].candidates[0].id, "deck:pitch");
    assert.equal((await post("/api/synonyms", { group: "one" })).status, 400);
    assert.equal((await post("/api/synonyms", { group: ["a", "b"] })).status, 200);
    assert.equal((await post("/api/rollback", {})).status, 200);
    assert.equal((await post("/api/tune", {})).status, 200);
    const bad = await fetch(base + "/api/route", { method: "POST", headers: { "x-conductor-token": token }, body: "{not json" });
    assert.equal(bad.status, 400);
    const big = await fetch(base + "/api/route", { method: "POST", headers: { "x-conductor-token": token }, body: JSON.stringify({ prompt: "x".repeat(70_000) }) });
    assert.equal(big.status, 413);
    // DNS-rebinding guard: a foreign Host header is refused.
    const { request } = await import("node:http");
    const status = await new Promise((resolve) => request(base + "/api/summary", { headers: { host: "evil.example" } }, (res) => resolve(res.statusCode)).end());
    assert.equal(status, 403);
  } finally {
    server.close();
  }
});
