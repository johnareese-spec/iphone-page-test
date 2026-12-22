// Opens our pages in the real Safari of an iPhone: Apple's own iPhone simulator, on a Mac that GitHub lends us
// (.github/workflows/iphone.yml). Playwright only has Safari's engine without the phone around it, so it can't see
//   - the page zooming in when you tap a field (iPhones do that when its letters are smaller than 16 px)
//   - Safari's own bars covering something, and a finger that taps and drags
// Apple's test driver is not used: its finger goes down and never up, so only the first touch of a visit works. Instead the
// pages carry a small helper that answers questions, and touch.swift clicks on the phone's window, which iOS takes as a finger.
//   node checks/iphone.mjs                       every page
//   node checks/iphone.mjs --only=route,lich     pages whose address contains one of these (=hub: exactly that page)
//   LIVE=1 node checks/iphone.mjs                the pages that are online now instead of the files in this folder
//   DRIVER=chrome node checks/iphone.mjs         tries the script itself in Chrome on any computer; proves nothing about iPhones
// Pictures and iphone.json land in OUT (default: iphone-shots). First it opens four pages with a planted mistake:
// if it misses one, or sees it for another reason, the run fails.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync, spawn, execFile } from "node:child_process";

const ROOT = path.resolve(process.env.ROOT || path.join(path.dirname(new URL(import.meta.url).pathname), ".."));
const CHROME = process.env.DRIVER === "chrome", OUT = path.resolve(process.env.OUT || "iphone-shots"), PORT = 4799;
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- what the pages are asked; these run inside the page ---- */
const ASK = {
  // the hub opens with a title screen that holds the page still: press Enter once it is there, until the page can move
  enter() { const b = [...document.querySelectorAll("button")].find((x) => /^(enter|skip)/i.test(x.innerText.trim()) && x.getClientRects().length); if (b) b.click(); scrollTo(0, 60); const free = scrollY > 0 || document.documentElement.scrollHeight <= innerHeight + 60; scrollTo(0, 0); return free && document.readyState === "complete"; },
  // read the page to the end, so pictures that wait for you get loaded
  read() { window.__y = 0; const t = setInterval(() => { scrollTo(0, window.__y += innerHeight * 0.9); if (window.__y > document.documentElement.scrollHeight) { clearInterval(t); scrollTo(0, 0); window.__read = 1; } }, 40); },
  isread() { return !!window.__read; },
  facts() { return { over: document.documentElement.scrollWidth - innerWidth, vv: visualViewport.scale, w: innerWidth, h: innerHeight, text: document.body.innerText.trim().length, title: document.title, err: window.__err,
    pics: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getAttribute("src") && i.getClientRects().length).map((i) => i.getAttribute("src").slice(0, 80)) }; },
  fields() { const all = [...document.querySelectorAll("input,select,textarea")].filter((e) => !["range", "checkbox", "radio", "file", "hidden", "button"].includes(e.type) && e.getClientRects().length && !e.disabled && e.tabIndex >= 0 && e.getBoundingClientRect().right > 0 && !e.closest("[aria-hidden=true]"));
    const small = all.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => (e.id || e.name || e.placeholder || e.tagName) + " " + getComputedStyle(e).fontSize);
    const can = all.filter((x) => x.tagName !== "SELECT" && !x.closest("details:not([open])")), e = can.find((x) => parseFloat(getComputedStyle(x).fontSize) < 16) || can[0]; // a small one first: that is the one that zooms
    if (e) e.scrollIntoView({ block: "center", behavior: "instant" }); window.__f = e; return { n: all.length, small, tap: !!e }; },
  where() { const e = window.__f, q = e.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight) e.scrollIntoView({ block: "center", behavior: "instant" }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, o = document.elementFromPoint(x, y); return { x, y, on: o && (o === e || e.contains(o) || (o.closest("label") && o.closest("label").control === e)) ? "" : o ? o.tagName + (o.id ? "#" + o.id : "") + (o.className && o.className.baseVal === undefined ? "." + o.className : "") : "nothing" }; },
  zoomed() { return visualViewport.scale; },
  tapped() { const s = visualViewport.scale, a = document.activeElement; const r = { s, a: a ? a.tagName : "", same: a === window.__f }; if (a) a.blur(); return r; },
  slider() { const s = document.getElementById("lv"); if (!s) return null; s.scrollIntoView({ block: "center", behavior: "instant" }); s.value = 10; s.dispatchEvent(new Event("input", { bubbles: true })); return 1; },
  watch() { const s = document.getElementById("lv"), q = s.getBoundingClientRect(); window.__d = []; s.addEventListener("input", () => window.__d.push([+s.value, s.getBoundingClientRect().top, scrollY])); return { x: q.left, y: q.top + q.height / 2, w: q.width, top: q.top, sy: scrollY }; },
  dragged() { return { d: window.__d, v: +document.getElementById("lv").value }; },
  touches() { return window.__t.splice(0); },
  go(u) { setTimeout(() => { location.href = u; }, 50); },
};
/* ---- the helper in front of every page: collects script errors and touches, fetches questions and sends the answers back ---- */
const SPY = `<script>window.__err=[];window.__t=[];addEventListener('error',e=>{if(e.message)__err.push(e.message+' '+(e.filename||'').split('/').pop()+':'+e.lineno)});addEventListener('unhandledrejection',e=>__err.push('promise: '+(e.reason&&e.reason.message||e.reason)));
for(const k of ['touchstart','touchend','touchcancel'])addEventListener(k,e=>{const p=e.changedTouches[0];__t.push({k,x:p.clientX,y:p.clientY,on:e.target.id||e.target.tagName})},{capture:true,passive:true});
(()=>{const A={${Object.values(ASK).map(String).join(",\n")}},id=Math.random().toString(36).slice(2),get=window.fetch.bind(window),T=window.setTimeout.bind(window);
let last=0,kept;(async()=>{for(let bad=0;bad<20;){try{const r=await get('/__ask?id='+id+'&at='+encodeURIComponent(location.pathname+location.search));if(r.status===410)return;const q=await r.json();bad=0;if(!q.f)continue;let a;if(q.n===last)a=kept;else try{const v=A[q.f](...q.args);a={v:v===undefined?null:v}}catch(e){a={e:String(e)}}last=q.n;kept=a;await get('/__say?id='+id+'&n='+q.n,{method:'POST',body:JSON.stringify(a)})}catch(e){bad++;await new Promise(r=>T(r,500))}}})()})()</script>`;
const PLANT = {
  zoom: ["<body", "<style>input{font-size:12px!important}</style><body", CHROME ? /zooms in/ : /tapping a field zooms in/],
  wide: ["</body>", "<div style='width:900px;height:4px;background:red'></div></body>", /wider than the screen/],
  error: ["</body>", "<script>nothingHere()</script></body>", /script error/],
  slider: ["</body>", "<script>document.getElementById('lv').addEventListener('input',e=>{if(e.isTrusted&&+e.target.value>40)e.target.value=20})</script></body>", /jumps back under the finger/],
};
/* ---- our end of that line ---- */
let page = null, asked = 0; // page: the one on the screen; {id, at, wait: the answer it is waiting for, said: our question that has no answer yet}
const bridge = (q, r) => {
  const u = new URL(q.url, "http://x"), id = u.searchParams.get("id");
  if (u.pathname === "/__ask") {
    if (!page || page.id !== id) { if (page && page.gone.has(id)) { r.writeHead(410); return r.end(), true; } const gone = page ? page.gone.add(page.id) : new Set(); if (page && page.wait) page.wait.end("{}"); page = { id, at: q.headers.host + u.searchParams.get("at"), gone }; }
    if (page.wait) page.wait.end("{}");
    r.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    if (page.said) r.end(JSON.stringify(page.said.m)); /* also again, when the question or its answer got lost */ else { page.wait = r; const t = setTimeout(() => { if (page && page.wait === r) page.wait = null; r.end("{}"); }, 15000); r.on("close", () => { clearTimeout(t); if (page && page.wait === r) page.wait = null; }); }
    return true;
  }
  if (u.pathname === "/__say") { let b = ""; q.on("data", (d) => { b += d; }); q.on("end", () => { r.end(); if (page && page.id === id && page.said && +u.searchParams.get("n") === page.said.m.n) { const { done } = page.said; page.said = null; done(JSON.parse(b)); } }); return true; }
  return false;
};
const serve = (dir) => new Promise((done) => {
  const s = http.createServer((q, r) => {
    if (bridge(q, r)) return;
    const u = new URL(q.url, "http://x"), plant = PLANT[u.searchParams.get("plant")];
    let p = decodeURIComponent(u.pathname); if (p.endsWith("/")) p += "index.html";
    const f = path.join(dir, path.normalize(p));
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
    if (!f.endsWith(".html")) return fs.createReadStream(f).pipe(r);
    let h = fs.readFileSync(f, "utf8").replace(/<head[^>]*>/, (m) => m + SPY);
    if (plant) h = h.replace(plant[0], () => plant[1]);
    r.end(h);
  });
  s.listen(0, "127.0.0.1", () => done(s));
});
// the pages that are online, passed on through this computer so the listener and the planted mistakes still fit in. LIVE=1, or LIVE=hub,lich for some
const HOSTS = { hub: "https://aelegionbuilds.com", lich: "https://lich.aelegionbuilds.com", shadow: "https://shadow.aelegionbuilds.com" };
const LIVE = Object.keys(HOSTS).filter((k) => process.env.LIVE && (process.env.LIVE === "1" || process.env.LIVE.split(",").includes(k)));
// a file that got lost between the site and here is not the page's fault: three tries, then the page is opened again
let lost = []; const kept = new Map();
const live = async (url) => {
  if (!kept.has(url)) for (let i = 0; ; i++) try { const a = await fetch(url, { signal: AbortSignal.timeout(90000) }), b = Buffer.from(await a.arrayBuffer()); if (a.status >= 500 && i < 2) throw new Error("status " + a.status); kept.set(url, { status: a.status, type: a.headers.get("content-type") || "application/octet-stream", b }); break; } catch (e) { if (i > 1) throw e; await sleep(2000); }
  return { ...kept.get(url) };
};
const pass = (host) => new Promise((done) => {
  const s = http.createServer(async (q, r) => {
    if (bridge(q, r)) return;
    try {
      const u = new URL(q.url, "http://x"), plant = PLANT[u.searchParams.get("plant")];
      if (q.method !== "GET") { r.writeHead(405); return r.end(); } // look only: nothing is ever sent to the live sites
      let { status, type, b } = await live(host + u.pathname);
      if (type.startsWith("text/html")) { let h = b.toString("utf8").replace(/<head[^>]*>/, (m) => m + SPY); if (plant) h = h.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, "").replace(plant[0], () => plant[1]); b = Buffer.from(h); } // the live pages refuse foreign scripts, also ours
      r.writeHead(status, { "content-type": type }); r.end(b);
    } catch (e) { lost.push(q.url + ": " + e.message); r.writeHead(502); r.end(); }
  });
  s.listen(0, "127.0.0.1", () => done(s));
});
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => ["node_modules", "netlify", "assets", "art"].includes(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : e.name === "index.html" ? [d] : []);

/* ---- the browser: plain Safari on the phone, or Chrome for a try-out ---- */
// one slow answer may take 2.5 minutes, one page 6: the lent Mac itself stands still for that long now and then
let until = Infinity;
const limited = async (p, ms, what) => { const t = Date.now(), left = Math.min(ms, until - t); if (left <= 0) throw new Error("the page took too long"); let h; try { return await Promise.race([p, new Promise((_, no) => { h = setTimeout(() => no(new Error(`no answer in ${Math.round(left / 1000)} s: ${what}`)), left); })]); } finally { clearTimeout(h); if (Date.now() - t > 5000) console.log(`       (slow: ${((Date.now() - t) / 1000).toFixed(1)} s, ${what}; load ${os.loadavg()[0].toFixed(0)}, ${Math.round(os.freemem() / 1048576)} MB free)`); } };
async function run(f, ...args) {
  const p = page, n = ++asked; if (!p) throw new Error("no page is open");
  const a = await limited(new Promise((done) => { const m = { f, args, n }; p.said = { m, done }; if (p.wait) { const w = p.wait; p.wait = null; w.end(JSON.stringify(m)); } }), 150000, f);
  if (a.e) throw new Error(`${f}: ${a.e}`); return a.v;
}
const simctl = (...a) => limited(new Promise((ok, no) => execFile("xcrun", ["simctl", ...a], { timeout: 90000 }, (e, o, x) => e ? no(new Error(`simctl ${a[0]}: ${String(x).trim().split("\n").pop()}`)) : ok(o))), 90000, "simctl " + a[0]);
const UDID = process.env.UDID || "booted", HERE = path.dirname(new URL(import.meta.url).pathname);
let S = "", driver = null;
const wd = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) }), j = await r.json(); if (j.value && j.value.error) throw new Error(`${j.value.error}: ${String(j.value.message).split("\n")[0]}`); return j.value; };
async function open(url) {
  const old = page && page.id, at = url.replace("http://", "");
  if (CHROME) await wd("POST", `/session/${S}/url`, { url });
  else if (page) await run("go", url); // in the same tab, so pages don't pile up behind each other
  else await simctl("openurl", UDID, url);
  await limited((async () => { while (!(page && page.id !== old && page.at === at)) await sleep(100); })(), 150000, "opening " + at);
}
// the whole phone with Safari's own bars, which a page can't see
const phone = async (name) => { if (!CHROME) await simctl("io", UDID, "screenshot", path.join(OUT, name + ".png")); };

/* ---- the finger ---- */
// a touch that didn't arrive where it was sent is a mistake of this script, never of the page
class NoTouch extends Error {}
let corner = null; // where the page begins inside the phone's window; found with a tap on an empty page
const touch = (...a) => limited(new Promise((ok, no) => execFile("/tmp/touch", a.map(String), { timeout: 120000 }, (e, o) => e ? no(new Error("touch tool: " + (o || e.message).trim())) : ok(o.trim().split(" ").map(Number)))), 130000, "touch");
const chromeFinger = (x, y, x2) => { const a = [{ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 100 }]; if (x2 !== undefined) for (let i = 1; i <= 40; i++) a.push({ type: "pointerMove", duration: 40, x: Math.round(x + (x2 - x) * i / 40), y: Math.round(y) }); return wd("POST", `/session/${S}/actions`, { actions: [{ type: "pointer", id: "finger", parameters: { pointerType: "touch" }, actions: [...a, { type: "pointerUp", button: 0 }] }] }); };
async function finger(what, x, y, x2) {
  await run("touches");
  if (CHROME) await chromeFinger(x, y, x2); else await touch(corner.x + x * corner.z, corner.y + y * corner.z, ...(x2 === undefined ? [] : [corner.x + x2 * corner.z, corner.y + y * corner.z, 40]));
  await sleep(1200); const t = await run("touches"), a = t.find((q) => q.k === "touchstart");
  if (!a) throw new NoTouch(`the ${what} never reached the page`);
  if (Math.hypot(a.x - x, a.y - y) > 8) { if (!CHROME) corner = { z: corner.z, x: corner.x + (x - a.x) * corner.z, y: corner.y + (y - a.y) * corner.z }; throw new NoTouch(`the ${what} was meant for ${Math.round(x)},${Math.round(y)} and landed at ${Math.round(a.x)},${Math.round(a.y)}`); }
  if (!t.some((q) => q.k === "touchend")) throw new NoTouch(`the ${what} was not lifted (${t.map((q) => q.k).join(", ")})`);
  return a;
}
async function start() {
  page = null;
  if (CHROME) {
    driver = spawn("chromedriver", [`--port=${PORT}`], { stdio: "ignore" });
    for (let i = 0; i < 50; i++) { try { await wd("GET", "/status"); break; } catch (e) { await sleep(200); } }
    const v = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "chrome", "goog:chromeOptions": { binary: process.env.CHROME_BIN || "/opt/pw-browsers/chromium", args: ["--headless=new", "--no-sandbox"], mobileEmulation: { deviceMetrics: { width: 390, height: 760, pixelRatio: 2, touch: true } } } } } });
    S = v.sessionId; console.log("browser: Chrome " + v.capabilities.browserVersion); return;
  }
  if (!fs.existsSync("/tmp/touch")) execFileSync("swiftc", ["-o", "/tmp/touch", path.join(HERE, "touch.swift")], { stdio: "inherit", timeout: 300000 });
  try { execFileSync("open", ["-a", "Simulator"], { timeout: 120000 }); } catch (e) { console.log("       the Simulator is slow to come forward"); } await sleep(1500);
  await open(blank); await sleep(1500);
  if (corner) return;
  // two taps on an empty page tell where the page begins and how large the window shows it (small Mac screens shrink the phone)
  const [w, h] = await touch(), spot = async (x, y) => { let t; for (let i = 0; i < 5 && !t; i++) { await touch(x, y); await sleep(1500 + i * 3000); t = (await run("touches")).find((q) => q.k === "touchstart"); } if (!t) throw new Error(`the finger does not reach the phone at ${x},${y} of ${w}x${h}`); return t; };
  const ax = Math.round(w * 0.3), ay = Math.round(h * 0.35), bx = Math.round(w * 0.7), by = Math.round(h * 0.6), one = await spot(ax, ay), two = await spot(bx, by);
  const zx = (bx - ax) / (two.x - one.x), zy = (by - ay) / (two.y - one.y); if (!(zx > 0.2) || Math.abs(zx / zy - 1) > 0.03) throw new Error(`the taps don't fit together: ${JSON.stringify([w, h, one, two])}`);
  const z = (zx + zy) / 2; corner = { z, x: ax - one.x * z, y: ay - one.y * z }; const f = await run("facts");
  console.log(`phone: Safari ${f.w}x${f.h}, window ${w}x${h} at ${Math.round(z * 100)}%, the page begins at ${Math.round(corner.x)},${Math.round(corner.y)}`);
}
async function stop() { if (S) await wd("DELETE", `/session/${S}`).catch(() => {}); S = ""; if (driver) { driver.kill(); await sleep(500); } driver = null; page = null; if (!CHROME) { await simctl("terminate", UDID, "com.apple.mobilesafari").catch(() => {}); await sleep(1500); } }

// a phone that stopped answering starts Safari again, and the page gets one more try
async function check(url, name, pics) {
  const t = Date.now(), done = {}; // what worked is not done again
  for (let i = 0; ; i++) {
    until = Date.now() + 360000;
    try { const r = await look(url, name, pics, done); until = Infinity; r.sec = Math.round((Date.now() - t) / 1000); return r; }
    catch (e) { until = Infinity; console.log(`       ${name}: ${e.message}`); if (i >= (e instanceof NoTouch ? 2 : 1)) throw e; await stop(); await start(); }
  }
}

async function visit(url) {
  await open(url); await sleep(1200);
  for (let i = 0; i < 20; i++) { if (await run("enter")) break; await sleep(400); }
  await sleep(600);
}
async function look(url, name, pics, done) {
  const bad = []; lost = []; await visit(url);
  if (pics) try { await phone(name); shots++; } catch (e) { console.log(`       ${name}: no picture of the phone: ${e.message}`); }
  await run("read"); for (let i = 0; i < 60 && !(await run("isread")); i++) await sleep(200);
  const p = await run("facts");
  if (lost.length) throw new Error("lost on the way from the site: " + lost.slice(0, 3).join("; "));
  if (p.over > 1 || p.w > 500) bad.push(p.w > 500 ? `page is wider than the screen: Safari shrank it to fit ${p.w} px` : `page is ${p.over} px wider than the screen`);
  if (p.text < 200) bad.push(`almost empty: ${p.text} letters`);
  for (const e of p.err) bad.push("script error: " + e);
  for (const i of p.pics) bad.push("picture does not load: " + i);
  // the level slider under a real finger; before the tap, which can leave the keyboard open or the page zoomed in
  if (!done.drag && await run("slider")) {
    const seen = []; await sleep(700); const r = await run("watch"), X = (v) => r.x + 10 + (r.w - 20) * (v - 1) / 99;
    await finger("drag", X(10), r.y, X(90));
    const d = await run("dragged");
    if (d.d.length < 15) seen.push(`level slider: only ${d.d.length} steps under a finger`);
    if (Math.abs(d.v - 90) > 6) seen.push(`level slider ends at ${d.v}, the finger at 90`);
    if (d.d.some((x, i) => i && x[0] < d.d[i - 1][0])) seen.push("level slider jumps back under the finger");
    if (d.d.some((x) => Math.abs(x[1] - r.top) > 1 || Math.abs(x[2] - r.sy) > 1)) seen.push("the page moves while you drag the level slider");
    if (pics) try { await phone(name + "-slider"); } catch (e) { /* the first picture is enough */ }
    done.drag = { seen, n: d.d.length };
  }
  if (done.drag) bad.push(...done.drag.seen);
  // letters under 16 px in a field make the iPhone zoom in; the first one that shows gets a real tap as well
  const f = await run("fields");
  if (f.small.length) bad.push(`the iPhone zooms in on a tap, letters under 16 px: ${f.small.slice(0, 5).join(", ")}`);
  if (f.tap && !done.tap) {
    const seen = []; let at, was = ""; await sleep(600); // parts further up can still grow, so wait until the field stands still on the screen
    for (let i = 0; i < 25; i++) { at = await run("where"); const k = at.x + "," + at.y; if (k === was && at.y > 0 && at.y < p.h) break; was = k; await sleep(300); }
    const t = await finger("tap", at.x, at.y); let was2 = p.vv; // the keyboard comes first, then the zoom; give a busy Mac 5 seconds, and wait until it stands still
    for (let i = 0, v; i < 10; i++) { v = await run("zoomed"); if (v > p.vv + 0.02 && v === was2) break; was2 = v; await sleep(500); }
    const z = await run("tapped");
    if (z.s > p.vv + 0.02) seen.push(`tapping a field zooms in ${z.s.toFixed(2)} times`);
    if (!z.same) seen.push(`tapping a field does not open it (${at.on ? `${at.on} lies on top of it, ` : ""}the finger was on ${t.on})`);
    if (f.small.length) console.log(`       ${name}: a tap on ${t.on} zoomed to ${z.s.toFixed(3)}`);
    done.tap = seen;
  }
  if (done.tap) bad.push(...done.tap);
  const drag = done.drag ? done.drag.n : 0, n = 5 + p.err.length + f.n + drag; // things looked at
  return { name, bad, n, fields: f.n, drag };
}

fs.mkdirSync(OUT, { recursive: true });
const servers = [], jobs = []; let failed = 0, looked = 0, shots = 0; const all = [];
const empty = http.createServer((q, r) => { if (!bridge(q, r)) { r.writeHead(200, { "content-type": "text/html" }); r.end(`<!doctype html><head>${SPY}<meta name=viewport content="width=device-width,initial-scale=1"><body style="height:100vh;margin:0">`); } });
await new Promise((ok) => empty.listen(0, "127.0.0.1", ok)); const blank = `http://127.0.0.1:${empty.address().port}/`; servers.push(empty);
try {
  for (const s of LIVE) {
    const srv = await pass(HOSTS[s]), base = `http://127.0.0.1:${srv.address().port}`; servers.push(srv);
    const map = s === "hub" ? await (await fetch(HOSTS.hub + "/sitemap.xml")).text() : "", paths = [...map.matchAll(/<loc>https:\/\/[^/]+(\/[^<]*)/g)].map((m) => m[1]);
    if (s === "hub" && paths.length < 20) throw new Error("the sitemap of the hub could not be read");
    for (const p of s === "hub" ? paths : ["/"]) jobs.push({ url: base + p, name: [s, ...p.split("/")].filter(Boolean).join("-") });
  }
  const sites = LIVE.length ? [] : fs.readdirSync(ROOT).filter((d) => ["index.html", "netlify.toml"].every((f) => fs.existsSync(path.join(ROOT, d, f))));
  for (const s of sites) { const dir = path.join(ROOT, s), srv = await serve(dir); servers.push(srv); const base = `http://127.0.0.1:${srv.address().port}`; for (const d of walk(dir)) { const rel = path.relative(dir, d); jobs.push({ url: `${base}/${rel ? rel + "/" : ""}`, name: [s, ...rel.split(path.sep)].filter(Boolean).join("-") }); } }
  const todo = jobs.filter((j) => !only.length || only.some((o) => o[0] === "=" ? j.name === o.slice(1) : j.name.includes(o))), at = (n) => { const j = jobs.find((x) => x.name === n); if (!j) throw new Error("no page " + n); return j.url; };
  if (!todo.length) throw new Error("no pages to check");
  await start();
  for (const [k, page] of [["zoom", "hub-tools-max-hit"], ["wide", "hub-terms"], ["error", "hub-terms"], ["slider", "lich"]]) {
    let r; try { r = await check(`${at(page)}?plant=${k}`, "plant-" + k, false); } catch (e) { r = { bad: ["could not be checked: " + e.message] }; }
    const ok = r.bad.some((b) => PLANT[k][2].test(b));
    if (!ok) failed++; console.log(ok ? `  ok   planted mistake noticed: ${k}, ${r.sec} s (${r.bad.join("; ")})` : `  MISSED planted mistake: ${k} (saw: ${r.bad.join("; ") || "nothing"})`);
  }
  for (const j of todo) {
    let r; try { r = await check(j.url, j.name, true); } catch (e) { r = { name: j.name, bad: ["could not be checked: " + e.message], n: 0 }; }
    all.push(r); looked += r.n; if (r.bad.length) failed++;
    console.log(`  ${r.bad.length ? "FAIL" : "ok  "} ${j.name}${r.drag ? `, slider ${r.drag} steps` : ""}${r.fields ? `, ${r.fields} fields` : ""}${r.sec ? `, ${r.sec} s` : ""}`); for (const b of r.bad) console.log(`       ${b}`);
  }
  if (!shots && !CHROME) throw new Error("not one picture of the phone could be taken");
} catch (e) { failed++; console.log("FAILED: " + e.message); } finally {
  await stop(); for (const s of servers) { s.close(); s.closeAllConnections(); }
}
fs.writeFileSync(path.join(OUT, "iphone.json"), JSON.stringify(all, null, 1));
console.log(failed ? `${failed} FAILED` : `PASSED: ${all.length} pages on ${CHROME ? "Chrome (a try-out of the script)" : "a real iPhone Safari"}, ${looked} things looked at`);
process.exit(failed ? 1 : 0);
