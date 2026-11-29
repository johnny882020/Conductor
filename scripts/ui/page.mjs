// The dashboard page: one HTML shell, one stylesheet, one script. No external fonts, images or CDNs.

export const BATON_SVG = `<svg class="baton" viewBox="0 0 120 120" aria-hidden="true">
  <path class="beat" d="M60 18 C60 18 58 70 60 86 C62 70 30 62 28 64 C40 70 92 66 94 62 C86 58 62 26 60 18" />
  <circle class="tip" r="3.4" cx="60" cy="18" />
</svg>`;

/** The page shell. It holds no secret: the token comes from the address the user was given. */
export function pageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conductor</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#2A1636"/><path d="M8 25 L24 7" stroke="#E0AE4C" stroke-width="2.6" stroke-linecap="round"/><circle cx="24" cy="7" r="2.4" fill="#F7F6FB"/></svg>')}">
<link rel="stylesheet" href="/app.css">
<script src="/app.js" defer></script>
</head>
<body>
<header class="stage">
  <div class="wrap stage-top">
    <a class="mark" href="#rehearse"><span class="mark-baton" aria-hidden="true"></span>Conductor</a>
    <nav class="tabs" aria-label="Views">
      <a href="#rehearse" data-tab="rehearse">Rehearse</a>
      <a href="#orchestra" data-tab="orchestra">Orchestra</a>
      <a href="#log" data-tab="log">Practice log</a>
    </nav>
  </div>
  <section class="wrap podium" id="podium">
    <div class="podium-text">
      <label for="prompt"><h1>What should Claude do?</h1></label>
      <p class="sub">Type a task the way you would ask Claude. Conductor shows which of your <span id="total">…</span> skills, agents and tools it would put forward, live, before Claude sees it.</p>
      <textarea id="prompt" rows="3" spellcheck="false" placeholder="Build a landing page, write the launch emails and make a pitch deck for my bakery"></textarea>
      <div class="tries" aria-label="Examples">
        <button type="button" data-try="My tests fail with a TypeError stack trace, help me fix it">A failing test</button>
        <button type="button" data-try="Review this NDA against our playbook">An NDA</button>
        <button type="button" data-try="Research the EU AI Act and write a report">Research, then a report</button>
        <button type="button" data-try="Build a landing page, write the launch emails and make a pitch deck for my bakery">Three things at once</button>
      </div>
    </div>
    <div class="podium-baton">${BATON_SVG}</div>
  </section>
</header>

<main class="wrap">
  <section id="view-rehearse" class="view" aria-live="polite">
    <div id="verdict" class="verdict" hidden>
      <div class="dynamic" id="dynamic" title="Match confidence">mf</div>
      <div>
        <p class="form" id="form"></p>
        <p class="advice" id="advice"></p>
      </div>
    </div>
    <div id="score"></div>
    <details id="note-box" class="note" hidden>
      <summary>The note Claude receives</summary>
      <pre id="note"></pre>
    </details>
    <p id="rest" class="rest">Conductor is listening. Start typing, or pick an example above.</p>
  </section>

  <section id="view-orchestra" class="view" hidden>
    <div class="orchestra-head">
      <h2>The orchestra</h2>
      <p class="sub-dark">Everything Claude can call on in this setup, grouped by the plugin it comes from.</p>
      <div class="filters">
        <input id="filter" type="search" placeholder="Filter by name or what it does" aria-label="Filter components">
        <div id="kinds" class="kinds" role="group" aria-label="Kinds"></div>
      </div>
    </div>
    <div id="sections"></div>
  </section>

  <section id="view-log" class="view" hidden>
    <div class="log-grid">
      <div class="figure"><b id="hit">–</b><span>of the components Claude started were ones Conductor suggested</span></div>
      <div class="figure"><b id="cases">–</b><span>lessons learned from your sessions, kept on this machine</span></div>
      <div class="figure"><b id="bench">–</b><span>of the test prompts get the right component in the top 3</span></div>
    </div>
    <div class="practice">
      <div>
        <h2>Self-tuning</h2>
        <p class="sub-dark">Conductor adjusts how it ranks, then keeps the change only if it routes better and nothing it already got right gets worse. Every change can be undone.</p>
        <div class="actions">
          <button id="tune" class="primary" type="button">Tune now</button>
          <button id="undo" type="button">Undo last tune</button>
          <span id="tune-status" class="status" role="status"></span>
        </div>
      </div>
      <figure class="chart">
        <svg id="chart" viewBox="0 0 520 180" role="img" aria-label="Routing quality after each tune"></svg>
        <figcaption>Right component first (solid) and in the top 3 (dashed), after each tune.</figcaption>
      </figure>
    </div>
    <div class="teach">
      <h2>Teach it a word</h2>
      <p class="sub-dark">If you say “keynote” and mean slides, tell Conductor. Separate words with commas.</p>
      <form id="syn-form" class="syn">
        <input id="syn" placeholder="keynote, slides, deck" aria-label="Words that mean the same">
        <button type="submit">Add</button>
        <span id="syn-status" class="status" role="status"></span>
      </form>
      <p class="fine" id="where"></p>
    </div>
  </section>
</main>
<footer class="wrap foot">Conductor never changes Claude Code's permissions. Everything here stays on this computer.</footer>
</body>
</html>`;
}

export const APP_CSS = `
:root{
  --plum:#2A1636; --plum-2:#3A2149; --brass:#E0AE4C; --brass-soft:#F1D79A;
  --paper:#F7F6FB; --ink:#1D1626; --ink-2:#5B4F67; --staff:#D3CCE0; --teal:#2E8C80; --rose:#B8456A;
  --serif:"Iowan Old Style","Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L",Georgia,serif;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
@media (prefers-color-scheme:dark){:root{--paper:#17111D;--ink:#EEE9F4;--ink-2:#B6AAC3;--staff:#3B3046}}
*{box-sizing:border-box}
[hidden]{display:none !important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 var(--sans)}
.wrap{max-width:1080px;margin:0 auto;padding:0 clamp(16px,4vw,40px)}
a{color:inherit}
:focus-visible{outline:2px solid var(--brass);outline-offset:3px;border-radius:4px}
button,input,textarea{font:inherit;color:inherit}

/* The stage */
.stage{background:radial-gradient(120% 140% at 85% 0%,var(--plum-2) 0%,var(--plum) 55%);color:#F4EEF8}
.stage-top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:18px;padding-bottom:6px;flex-wrap:wrap}
.mark{display:flex;align-items:center;gap:10px;text-decoration:none;font:600 1.35rem/1 var(--serif);letter-spacing:.01em}
.mark-baton{width:26px;height:3px;background:var(--brass);border-radius:2px;transform:rotate(-38deg);box-shadow:9px -7px 0 -0.4px #F7F6FB}
.tabs{display:flex;gap:4px}
.tabs a{text-decoration:none;padding:8px 14px;border-radius:999px;color:#D9CCE4;font-size:.95rem}
.tabs a[aria-current="page"]{background:rgba(224,174,76,.16);color:var(--brass-soft)}
.tabs a:hover{color:#fff}
.podium{display:grid;grid-template-columns:minmax(0,1fr) 170px;gap:28px;align-items:end;padding-top:clamp(24px,5vw,56px);padding-bottom:clamp(24px,4vw,44px)}
.podium h1{margin:0;font:500 clamp(2.1rem,5.2vw,3.6rem)/1.05 var(--serif);letter-spacing:-.01em}
.sub{max-width:62ch;color:#D9CCE4;margin:.6rem 0 1.1rem}
#prompt{width:100%;resize:vertical;min-height:92px;padding:16px 18px;border-radius:14px;border:1px solid rgba(255,255,255,.14);background:rgba(10,4,16,.35);color:#fff;font:1.12rem/1.5 var(--serif);box-shadow:inset 0 1px 0 rgba(255,255,255,.04)}
#prompt::placeholder{color:#9D8CAE;font-style:italic}
.tries{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.tries button{background:none;border:1px solid rgba(224,174,76,.38);color:var(--brass-soft);padding:6px 12px;border-radius:999px;cursor:pointer;font-size:.9rem}
.tries button:hover{background:rgba(224,174,76,.12)}
.baton{width:100%;height:auto;overflow:visible}
.baton .beat{fill:none;stroke:rgba(241,215,154,.28);stroke-width:1.4;stroke-dasharray:3 5}
.baton .tip{fill:var(--brass);filter:drop-shadow(0 0 6px rgba(224,174,76,.8))}
.conducting .baton .tip{offset-path:path("M60 18 C60 18 58 70 60 86 C62 70 30 62 28 64 C40 70 92 66 94 62 C86 58 62 26 60 18");animation:beat 1.6s cubic-bezier(.45,.05,.4,1) 1}
@keyframes beat{from{offset-distance:0%}to{offset-distance:100%}}
@media (prefers-reduced-motion:reduce){.conducting .baton .tip{animation:none}}

/* The score */
main{padding-top:28px;padding-bottom:40px;min-height:40vh}
.verdict{display:flex;gap:22px;align-items:center;margin:4px 0 18px}
.dynamic{font:italic 700 clamp(3rem,7vw,4.6rem)/.9 var(--serif);color:var(--plum);min-width:2.2em;letter-spacing:-.04em}
@media (prefers-color-scheme:dark){.dynamic{color:var(--brass)}}
.dynamic.ff{color:var(--teal)} .dynamic.pp{color:var(--rose)}
.form{margin:0;font:600 1.25rem/1.3 var(--serif)}
.advice{margin:.2rem 0 0;color:var(--ink-2);max-width:68ch}
.part{position:relative;margin:0 0 26px;padding:6px 0 4px}
.part-title{font:italic 1.08rem/1.4 var(--serif);margin:0 0 6px;color:var(--ink-2)}
.part-title b{font-style:normal;font-weight:600;color:var(--ink);margin-right:.4em}
.staff{position:relative;padding:10px 0 2px;background:repeating-linear-gradient(to bottom,transparent 0,transparent 11px,var(--staff) 11px,var(--staff) 12px);background-size:100% 60px;background-repeat:no-repeat;background-position:0 0}
.cands{position:relative;display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(250px,1fr))}
.cand{background:var(--paper);border:1px solid var(--staff);border-radius:12px;padding:12px 14px 12px;position:relative}
.cand.first{border-color:var(--plum);box-shadow:0 8px 22px -14px rgba(42,22,54,.55)}
@media (prefers-color-scheme:dark){.cand.first{border-color:var(--brass)}}
.cand.first::before{content:"𝄐";position:absolute;top:-17px;left:14px;font-size:20px;color:var(--brass);line-height:1}
.cand h3{margin:0;font:600 .98rem/1.3 var(--mono);word-break:break-word}
.kind{display:inline-block;margin-top:4px;font-size:.78rem;color:var(--ink-2)}
.kind::before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;background:var(--staff);vertical-align:1px}
.kind.skill::before{background:var(--teal)} .kind.agent::before{background:var(--brass)} .kind.command::before{background:var(--plum)} .kind.mcp::before{background:var(--rose)}
.cand p{margin:.45rem 0 .5rem;font-size:.9rem;color:var(--ink-2);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.matched{display:flex;flex-wrap:wrap;gap:4px}
.matched span{font-size:.78rem;padding:1px 8px;border-radius:999px;background:rgba(46,140,128,.12);color:var(--teal)}
.bar{height:3px;border-radius:2px;background:var(--staff);margin-top:10px;overflow:hidden}
.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--plum),var(--brass))}
.user-only{font-size:.8rem;color:var(--rose);margin-top:6px}
.none{color:var(--ink-2);font-style:italic}
.note{margin-top:10px;padding-top:4px}
.note summary{cursor:pointer;font:600 1rem var(--serif)}
.note pre{white-space:pre-wrap;font:.82rem/1.5 var(--mono);background:rgba(42,22,54,.05);padding:14px;border-radius:10px;max-height:340px;overflow:auto}
.rest{color:var(--ink-2);font:italic 1.05rem var(--serif)}

/* Orchestra */
.orchestra-head{padding-top:14px}
.orchestra-head h2,.practice h2,.teach h2{font:500 1.8rem/1.15 var(--serif);margin:0}
.sub-dark{color:var(--ink-2);max-width:66ch;margin:.4rem 0 1rem}
.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:18px}
#filter,.syn input{flex:1 1 280px;padding:10px 14px;border:1px solid var(--staff);border-radius:10px;background:transparent}
.kinds{display:flex;flex-wrap:wrap;gap:6px}
.kinds button{border:1px solid var(--staff);background:none;border-radius:999px;padding:5px 12px;cursor:pointer;font-size:.88rem}
.kinds button[aria-pressed="true"]{background:var(--plum);color:#fff;border-color:var(--plum)}
.section{border-top:1px solid var(--staff);padding:14px 0}
.section summary{cursor:pointer;display:flex;justify-content:space-between;gap:12px;font:600 1.1rem var(--serif)}
.section summary small{font:400 .85rem var(--sans);color:var(--ink-2)}
.section ul{list-style:none;padding:0;margin:10px 0 0;display:grid;gap:8px}
.section li{display:grid;grid-template-columns:minmax(180px,280px) minmax(0,1fr);gap:14px;font-size:.9rem}
.section li code{font:.86rem var(--mono);word-break:break-word}
.section li span{color:var(--ink-2)}
@media (max-width:640px){.section li{grid-template-columns:1fr;gap:2px}.podium{grid-template-columns:1fr}.podium-baton{display:none}}

/* Practice log */
.log-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:20px;margin-bottom:34px}
.figure b{display:block;font:500 clamp(2.4rem,5vw,3.4rem)/1 var(--serif);color:var(--plum)}
@media (prefers-color-scheme:dark){.figure b{color:var(--brass-soft)}}
.figure span{color:var(--ink-2)}
.practice{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:32px;align-items:start;padding:24px 0;border-top:1px solid var(--staff)}
@media (max-width:820px){.practice{grid-template-columns:1fr}}
.actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.actions button,.syn button{border:1px solid var(--plum);background:none;color:var(--ink);padding:9px 16px;border-radius:10px;cursor:pointer}
.actions .primary,.syn button{background:var(--plum);color:#fff}
@media (prefers-color-scheme:dark){.actions button,.syn button{border-color:var(--brass)}.actions .primary,.syn button{background:var(--brass);color:var(--plum)}}
button:disabled{opacity:.55;cursor:progress}
.status{color:var(--ink-2);font-size:.92rem}
.chart{margin:0}
.chart svg{width:100%;height:auto;display:block}
.chart figcaption{color:var(--ink-2);font-size:.85rem;margin-top:6px}
.chart .grid{stroke:var(--staff);stroke-width:1}
.chart .l1{fill:none;stroke:var(--plum);stroke-width:2.4}
.chart .l3{fill:none;stroke:var(--teal);stroke-width:2;stroke-dasharray:5 4}
@media (prefers-color-scheme:dark){.chart .l1{stroke:var(--brass)}}
.chart text{fill:var(--ink-2);font:12px var(--sans)}
.chart .dot{fill:var(--paper);stroke:var(--plum);stroke-width:2}
.teach{border-top:1px solid var(--staff);padding-top:24px}
.syn{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.fine{color:var(--ink-2);font-size:.82rem;margin-top:18px;word-break:break-all}
.foot{color:var(--ink-2);font-size:.85rem;padding-top:20px;padding-bottom:28px;border-top:1px solid var(--staff)}
`;

export const APP_JS = `
"use strict";
// The per-launch token travels in the address fragment (#t=...), which is never sent to a server
// or logged. It is kept for this tab only and removed from the address bar.
const TOKEN = (() => {
  const m = /(?:^#|&)t=([0-9a-f]{16,128})/.exec(location.hash);
  let t = m ? m[1] : "";
  try { if (t) sessionStorage.setItem("conductor-token", t); else t = sessionStorage.getItem("conductor-token") || ""; } catch (e) { /* storage off: keep it in memory */ }
  if (m) history.replaceState(null, "", location.pathname);
  return t;
})();
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v); } for (const c of kids) if (c) n.append(c); return n; };
const api = async (path, body) => { const r = await fetch(path, body === undefined ? { headers: { "x-conductor-token": TOKEN } } : { method: "POST", headers: { "content-type": "application/json", "x-conductor-token": TOKEN }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(j.error || "Request failed"); return j; };
const pct = (x) => Math.round(x * 100) + "%";

const FORMS = {
  single: ["Solo", "One component should cover this."],
  chain: ["In sequence", "Each part feeds the next, so they play in order."],
  parallel: ["Ensemble", "The parts are independent, so they can play at once in separate subagents."],
  research: ["Étude", "A research task: gather sources, then write it up."],
  review: ["Second opinion", "A review: hand the reviewer the material, not the conclusion."],
  "code-change": ["Repair", "A code change: reproduce it, fix it, run the tests."],
};
const DYN = { high: ["ff", "Strong match"], medium: ["mf", "Reasonable match"], low: ["pp", "Weak match: Claude may do it directly or look for a plugin"] };

/* Tabs */
function show(tab) {
  for (const v of ["rehearse", "orchestra", "log"]) $("#view-" + v).hidden = v !== tab;
  for (const a of document.querySelectorAll(".tabs a")) {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  $("#podium").hidden = tab !== "rehearse";
  if (tab === "orchestra") loadOrchestra();
  if (tab === "log") loadLog();
}
const tabFromHash = () => (["rehearse", "orchestra", "log"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "rehearse");
addEventListener("hashchange", () => show(tabFromHash()));

/* Rehearse */
let timer, seq = 0, lastShape = "";
function conduct() { const s = $(".stage"); s.classList.remove("conducting"); void s.offsetWidth; s.classList.add("conducting"); }
async function routeNow() {
  const prompt = $("#prompt").value.trim();
  const my = ++seq;
  if (!prompt) return render(null);
  try { const r = await api("/api/route", { prompt }); if (my === seq) render(r); } catch (e) { if (my === seq) $("#rest").textContent = e.message; }
}
function render(r) {
  const score = $("#score"); score.replaceChildren();
  $("#verdict").hidden = $("#note-box").hidden = true;
  $("#rest").hidden = false;
  if (!r) { $("#rest").textContent = "Conductor is listening. Start typing, or pick an example above."; return; }
  if (r.skip) { $("#rest").textContent = r.skip === "slash-command" ? "That's a slash command, so you've already chosen. Conductor stays quiet." : "Short replies like this don't need routing. Conductor stays quiet."; return; }
  $("#rest").hidden = true;
  const [d, dTitle] = DYN[r.confidence.level];
  const dyn = $("#dynamic"); dyn.textContent = d; dyn.className = "dynamic " + d; dyn.title = dTitle + " (" + Math.round(r.confidence.value * 100) + "%)";
  const [form, why] = FORMS[r.shape] || [r.shape, r.advice];
  $("#form").textContent = r.parts.length > 1 ? form + ": " + r.parts.length + " parts" : form;
  $("#advice").textContent = why;
  $("#verdict").hidden = false;
  if (r.shape + r.parts.length !== lastShape) { conduct(); lastShape = r.shape + r.parts.length; }
  const top = Math.max(1, ...r.parts.flatMap((p) => p.candidates.map((c) => c.score)));
  r.parts.forEach((p, i) => {
    const title = el("p", { class: "part-title" }); if (r.parts.length > 1) title.append(el("b", { text: "Part " + (i + 1) })); title.append(document.createTextNode("“" + p.text + "”"));
    const list = el("div", { class: "cands" });
    if (!p.candidates.length) list.append(el("p", { class: "none", text: "No strong match. Claude would do this part directly or with a general-purpose subagent." }));
    p.candidates.forEach((c, j) => {
      const card = el("article", { class: "cand" + (j === 0 ? " first" : "") }, el("h3", { text: c.id }), el("span", { class: "kind " + c.kind, text: c.kind }), el("p", { text: c.description || "No description." }));
      if (c.matched.length) card.append(el("div", { class: "matched" }, ...c.matched.slice(0, 6).map((m) => el("span", { text: m }))));
      if (c.userOnly) card.append(el("div", { class: "user-only", text: "You start this one yourself: /" + c.id }));
      const bar = el("div", { class: "bar" }, el("i")); bar.firstChild.style.width = Math.max(6, (c.score / top) * 100) + "%"; card.append(bar);
      list.append(card);
    });
    score.append(el("section", { class: "part" }, title, el("div", { class: "staff" }, list)));
  });
  $("#note").textContent = r.note; $("#note-box").hidden = false;
}
$("#prompt").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(routeNow, 180); });
for (const b of document.querySelectorAll("[data-try]")) b.addEventListener("click", () => { $("#prompt").value = b.dataset.try; routeNow(); $("#prompt").focus(); });

/* Orchestra */
let components, kindFilter = "all";
const KIND_NAMES = { skill: "Skills", command: "Commands", agent: "Agents", workflow: "Workflows", mcp: "MCP servers", tool: "Built-in tools" };
async function loadOrchestra() {
  if (!components) components = await api("/api/components");
  const counts = {}; for (const c of components) counts[c.kind] = (counts[c.kind] || 0) + 1;
  const kinds = $("#kinds"); kinds.replaceChildren();
  for (const [k, n] of [["all", components.length], ...Object.entries(counts).sort((a, b) => b[1] - a[1])]) {
    const b = el("button", { type: "button", "aria-pressed": String(k === kindFilter), text: (k === "all" ? "All" : KIND_NAMES[k] || k) + " " + n });
    b.addEventListener("click", () => { kindFilter = k; loadOrchestra(); }); kinds.append(b);
  }
  drawSections();
}
function drawSections() {
  const q = $("#filter").value.trim().toLowerCase();
  const groups = new Map();
  for (const c of components) {
    if (kindFilter !== "all" && c.kind !== kindFilter) continue;
    if (q && !(c.id + " " + c.description).toLowerCase().includes(q)) continue;
    const g = c.plugin || "other"; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c);
  }
  const box = $("#sections"); box.replaceChildren();
  if (!groups.size) { box.append(el("p", { class: "none", text: "Nothing matches that filter." })); return; }
  for (const [g, list] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const sum = el("summary", {}, document.createTextNode(g), el("small", { text: list.length + (list.length === 1 ? " component" : " components") }));
    const ul = el("ul"); for (const c of list) ul.append(el("li", {}, el("code", { text: c.id }), el("span", { text: c.description || "No description." })));
    const d = el("details", { class: "section" }, sum, ul); if (q || groups.size <= 3) d.open = true; box.append(d);
  }
}
$("#filter").addEventListener("input", () => components && drawSections());

/* Practice log */
async function loadLog() {
  const s = await api("/api/summary");
  $("#total").textContent = s.total;
  $("#hit").textContent = s.usage.total ? pct(s.usage.hitRate) : "–";
  $("#cases").textContent = s.learnedCases;
  $("#bench").textContent = s.bench.cases ? pct(s.bench.top3) : "–";
  $("#where").textContent = "Learning is stored in " + s.dataDir + ". " + s.synonyms.local + " words you taught, " + s.synonyms.learned + " learned from use." + (s.tuned ? " Ranking: tuned." : " Ranking: shipped defaults.");
  drawChart(s);
}
function drawChart(s) {
  const svg = $("#chart"); svg.replaceChildren();
  const ns = "http://www.w3.org/2000/svg"; const mk = (t, a) => { const n = document.createElementNS(ns, t); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); return n; };
  const pts = [{ top1: s.history[0]?.before?.top1 ?? s.bench.top1, top3: s.history[0]?.before?.top3 ?? s.bench.top3 }, ...s.history.filter((h) => h.after).map((h) => (h.accepted ? h.after : h.before))];
  const W = 520, H = 180, L = 36, R = 12, T = 12, B = 26;
  for (const v of [0.5, 0.75, 1]) { const y = T + (1 - (v - 0.4) / 0.6) * (H - T - B); svg.append(mk("line", { class: "grid", x1: L, x2: W - R, y1: y, y2: y })); const t = mk("text", { x: 0, y: y + 4 }); t.textContent = Math.round(v * 100) + "%"; svg.append(t); }
  const x = (i) => L + (pts.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (pts.length - 1));
  const y = (v) => T + (1 - (Math.max(0.4, v) - 0.4) / 0.6) * (H - T - B);
  for (const [key, cls] of [["top3", "l3"], ["top1", "l1"]]) {
    svg.append(mk("path", { class: cls, d: pts.map((p, i) => (i ? "L" : "M") + x(i) + " " + y(p[key] ?? 0)).join(" ") }));
    pts.forEach((p, i) => svg.append(mk("circle", { class: "dot", cx: x(i), cy: y(p[key] ?? 0), r: 3.2 })));
  }
  const lbl = mk("text", { x: L, y: H - 6 }); lbl.textContent = pts.length === 1 ? "Before any tuning" : "Start → " + (pts.length - 1) + (pts.length === 2 ? " tune" : " tunes"); svg.append(lbl);
}
async function act(btn, path, busy, done) {
  const st = $("#tune-status"); btn.disabled = true; st.textContent = busy; if (path === "/api/tune") conduct();
  try { const r = await api(path, {}); st.textContent = done(r); components = undefined; await loadLog(); }
  catch (e) { st.textContent = e.message; } finally { btn.disabled = false; }
}
$("#tune").addEventListener("click", (e) => act(e.currentTarget, "/api/tune", "Tuning… this takes about twenty seconds.", (r) => r.accepted ? "Tuned. Top-1 " + pct(r.before.top1) + " → " + pct(r.after.top1) + ", top-3 " + pct(r.before.top3) + " → " + pct(r.after.top3) + "." : "No safe improvement found, so the current ranking stays."));
$("#undo").addEventListener("click", (e) => act(e.currentTarget, "/api/rollback", "Undoing…", (r) => (r.rolledBack ? "Undone: back to " + r.to + "." : "There's no tune to undo.")));
$("#syn-form").addEventListener("submit", async (e) => {
  e.preventDefault(); const st = $("#syn-status");
  try { const r = await api("/api/synonyms", { group: $("#syn").value }); st.textContent = "Added. Conductor now knows " + r.groups + (r.groups === 1 ? " group" : " groups") + " of your words."; $("#syn").value = ""; await loadLog(); routeNow(); }
  catch (err) { st.textContent = err.message; }
});

api("/api/summary").then((s) => { $("#total").textContent = s.total; }).catch(() => {});
show(tabFromHash());
`;
