// Conductor dashboard: a local web page for trying routing, browsing components and steering the
// self-tuning. Binds to 127.0.0.1 only; every API call (reads included) needs the per-launch token,
// which the server never hands out: it is in the address printed for the user and in a private
// launcher file. The Host header must be local (no DNS rebinding). No dependencies.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { dataDir, ensurePrivateDir, writePrivate } from "../lib/store.mjs";
import { readConfig } from "../lib/config.mjs";
import { createEngine, synonymsFor } from "../lib/engine.mjs";
import { evaluate } from "../lib/evaluate.mjs";
import { loadParams, rollback, tuneAndSave } from "../lib/tune.mjs";
import { addLocalSynonyms, learnedSynonymGroups, localSynonymGroups, usageStats } from "../lib/usage.mjs";
import { displayWords } from "../lib/route.mjs";
import { APP_CSS, APP_JS, pageHtml } from "./page.mjs";

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

/** Constant-time token check, so response timing reveals nothing about the token. */
export function tokenMatches(given, token) {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(String(token));
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJson(req, max = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error("That request is too large."), { status: 413 });
    chunks.push(c);
  }
  const t = Buffer.concat(chunks).toString("utf8");
  let v;
  try {
    v = t ? JSON.parse(t) : {};
  } catch {
    throw Object.assign(new Error("That request is not valid JSON."), { status: 400 });
  }
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

const candidate = (show) => (r) => ({ id: r.doc.id, kind: r.doc.kind, plugin: r.doc.plugin, description: r.doc.description, score: Number(r.score.toFixed(2)), matched: [...new Set(r.matched.map(show))], userOnly: r.doc.modelInvocable === false });

/** The data behind each view; exported for tests. */
export function api(engineFactory = () => createEngine()) {
  let engine = engineFactory();
  const fresh = () => (engine = engineFactory());
  return {
    route(prompt) {
      const r = engine.route(String(prompt ?? "").slice(0, 4000));
      if (r.skip) return { skip: r.skip };
      const show = displayWords(r.text);
      return {
        shape: r.shape.kind,
        advice: r.shape.advice,
        confidence: r.conf,
        parts: (r.parts?.length ? r.parts : [{ text: r.text, results: r.results }]).map((p) => ({ text: p.text, candidates: p.results.map(candidate(show)) })),
        note: r.brief,
      };
    },
    components() {
      return engine.index.docs.map((d) => ({ id: d.id, kind: d.kind, plugin: d.plugin, description: d.description, userOnly: d.modelInvocable === false }));
    },
    summary() {
      const kinds = {};
      for (const d of engine.index.docs) kinds[d.kind] = (kinds[d.kind] ?? 0) + 1;
      const { state } = loadParams(engine.dir);
      const seed = evaluate(engine.index, engine.seedCases(), { params: engine.params, synonyms: engine.synonyms });
      return {
        total: engine.index.n,
        kinds,
        plugins: new Set(engine.index.docs.map((d) => d.plugin)).size,
        builtAt: engine.index.builtAt,
        usage: usageStats(engine.dir),
        learnedCases: engine.learnedCases().length,
        synonyms: { learned: learnedSynonymGroups(engine.dir).length, local: localSynonymGroups(engine.dir).length },
        tuned: Boolean(state.current),
        history: (state.history ?? []).map((h) => ({ at: h.at, accepted: h.accepted, before: h.before, after: h.after, rolledBack: h.rolledBack })),
        bench: { cases: seed.cases, top1: seed.recall1, top3: seed.recall3, mrr: seed.mrr },
        dataDir: engine.dir,
      };
    },
    tune() {
      const res = tuneAndSave(engine.dir, { index: engine.index, seedCases: engine.seedCases(), learnedCases: engine.learnedCases(), synonymsFor: (p) => synonymsFor(engine.dir, p, { learn: readConfig().learn }) });
      fresh();
      return { accepted: res.accepted, ms: res.ms, evaluations: res.evaluations, before: res.record.before, after: res.record.after };
    },
    rollback() {
      const r = rollback(engine.dir);
      fresh();
      return r;
    },
    addSynonyms(group) {
      const g = (Array.isArray(group) ? group : String(group ?? "").split(",")).map((s) => String(s).trim()).filter(Boolean).slice(0, 12);
      if (g.length < 2) throw Object.assign(new Error("A synonym group needs at least two words."), { status: 400 });
      const n = addLocalSynonyms(engine.dir, g);
      fresh();
      return { groups: n };
    },
  };
}

export function createUiServer({ token = randomBytes(16).toString("hex"), engineFactory } = {}) {
  const a = api(engineFactory);
  const server = createServer(async (req, res) => {
    try {
      if (!LOCAL_HOST.test(String(req.headers.host ?? ""))) return json(res, 403, { error: "Conductor's dashboard only answers on localhost." });
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      const isApi = url.pathname.startsWith("/api/");
      if ((isApi || req.method !== "GET") && !tokenMatches(req.headers["x-conductor-token"], token)) return json(res, 403, { error: "Missing or wrong dashboard token. Reopen the address printed by `conductor ui`." });
      switch (route) {
        case "GET /": {
          res.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
          });
          return res.end(pageHtml());
        }
        case "GET /app.css":
          res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store" });
          return res.end(APP_CSS);
        case "GET /app.js":
          res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
          return res.end(APP_JS);
        case "GET /api/summary":
          return json(res, 200, a.summary());
        case "GET /api/components":
          return json(res, 200, a.components());
        case "POST /api/route":
          return json(res, 200, a.route((await readJson(req)).prompt));
        case "POST /api/tune":
          return json(res, 200, a.tune());
        case "POST /api/rollback":
          return json(res, 200, a.rollback());
        case "POST /api/synonyms":
          return json(res, 200, a.addSynonyms((await readJson(req)).group));
        default:
          return json(res, 404, { error: "Not found" });
      }
    } catch (e) {
      // A rejected upload leaves unread bytes on the socket: close it rather than reuse it.
      if (e.status === 413) res.setHeader("connection", "close");
      return json(res, e.status ?? 500, { error: e.status ? e.message : "Something went wrong; see the terminal." });
    }
  });
  // Slow or stalled clients are cut off quickly; the dashboard only ever talks to this machine.
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 50;
  return { server, token };
}

/**
 * Writes a private (0600) page that forwards the browser to the tokened address, as Jupyter does,
 * so the token never shows up in another user's `ps` listing of the browser's arguments.
 */
export function writeLauncher(dir, url) {
  ensurePrivateDir(dir);
  const file = join(dir, "dashboard-launch.html");
  const attr = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  writePrivate(file, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${attr}"><title>Conductor</title><p>Opening the Conductor dashboard...</p>\n`);
  return file;
}

export async function startUi({ port = 4711, open = true, out = console.log, env = process.env } = {}) {
  const { server, token } = createUiServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/#t=${token}`;
  out(`Conductor dashboard: ${url}\nThe address holds this launch's access key: keep it to yourself. Press Ctrl+C to stop.`);
  if (open) {
    try {
      const launcher = writeLauncher(dataDir(env), url);
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
      const args = process.platform === "win32" ? ["/c", "start", "", launcher] : [launcher];
      spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
      setTimeout(() => {
        try {
          unlinkSync(launcher);
        } catch {
          /* already gone */
        }
      }, 20_000).unref();
    } catch {
      /* no browser or no data folder here: the address is printed */
    }
  }
  return server;
}
