// Opens our pages in the real Safari of an iPhone: Apple's own iPhone simulator, on a Mac that GitHub lends us
// (.github/workflows/iphone.yml). Playwright only has Safari's engine without the phone around it, so it can't see
//   - the page zooming in when you tap a field (iPhones do that when its letters are smaller than 16 px)
//   - Safari's own bars covering something, and taps and finger drags the way iOS sends them
//   node checks/iphone.mjs                       every page
//   node checks/iphone.mjs --only=route,lich     pages whose address contains one of these (=hub: exactly that page)
//   LIVE=1 node checks/iphone.mjs                the pages that are online now instead of the files in this folder
//   DRIVER=chrome node checks/iphone.mjs         tries the script itself in Chrome on any computer; proves nothing about iPhones
// Pictures and iphone.json land in OUT (default: iphone-shots). First it opens four pages with a planted mistake:
// if it misses one, the run fails.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";

const ROOT = path.resolve(process.env.ROOT || path.join(path.dirname(new URL(import.meta.url).pathname), ".."));
const CHROME = process.env.DRIVER === "chrome", OUT = path.resolve(process.env.OUT || "iphone-shots"), PORT = 4799;
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webp": "image/webp", ".avif": "image/avif", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- the pages, each with a listener for script errors in front, and the planted mistakes ---- */
const SPY = "<script>window.__err=[];window.__t=[];for(const k of ['touchstart','pointerdown','mousedown'])addEventListener(k,e=>{const p=e.touches?e.touches[0]:e;__t.push(k+' '+Math.round(p.clientX)+','+Math.round(p.clientY)+' on '+(e.target.id||e.target.tagName))},true);addEventListener('error',e=>{if(e.message)__err.push(e.message+' '+(e.filename||'').split('/').pop()+':'+e.lineno)});addEventListener('unhandledrejection',e=>__err.push('promise: '+(e.reason&&e.reason.message||e.reason)))</script>";
const PLANT = {
  zoom: ["<body", "<style>input{font-size:12px!important}</style><body", CHROME ? /zooms in/ : /tapping a field zooms in/],
  wide: ["</body>", "<div style='width:900px;height:4px;background:red'></div></body>", /wider than the screen/],
  error: ["</body>", "<script>nothingHere()</script></body>", /script error/],
  slider: ["</body>", "<script>document.getElementById('lv').addEventListener('input',e=>{if(e.isTrusted&&+e.target.value>40)e.target.value=20})</script></body>", /jumps back under the finger/],
};
const serve = (dir) => new Promise((done) => {
  const s = http.createServer((q, r) => {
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
const pass = (host) => new Promise((done) => {
  const s = http.createServer(async (q, r) => {
    try {
      const u = new URL(q.url, "http://x"), plant = PLANT[u.searchParams.get("plant")];
      if (q.method !== "GET") { r.writeHead(405); return r.end(); } // look only: nothing is ever sent to the live sites
      const a = await fetch(host + u.pathname, { signal: AbortSignal.timeout(30000) }), type = a.headers.get("content-type") || "application/octet-stream";
      let b = Buffer.from(await a.arrayBuffer());
      if (type.startsWith("text/html")) { let h = b.toString("utf8").replace(/<head[^>]*>/, (m) => m + SPY); if (plant) h = h.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, "").replace(plant[0], () => plant[1]); b = Buffer.from(h); } // the live pages refuse foreign scripts, also ours
      r.writeHead(a.status, { "content-type": type }); r.end(b);
    } catch (e) { r.writeHead(502); r.end(); }
  });
  s.listen(0, "127.0.0.1", () => done(s));
});
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => ["node_modules", "netlify", "assets", "art"].includes(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : e.name === "index.html" ? [d] : []);

/* ---- the browser, through the driver that comes with macOS (or chromedriver) ---- */
// one slow answer may take 45 seconds, one page 3 minutes: a phone that hangs must cost minutes, not the whole run
let until = Infinity;
async function wd(method, url, body, limit = 45000) {
  const t = Date.now(), left = Math.min(limit, until - t); if (left <= 0) throw new Error("the page took too long");
  try { return await ask(method, url, body, left); }
  catch (e) { throw e.name === "TimeoutError" ? new Error(`no answer in ${Math.round((Date.now() - t) / 1000)} s to ${url.split("/").slice(3).join("/") || url}`) : e; }
  finally { const d = Date.now() - t; if (d > 5000) console.log(`       (slow: ${(d / 1000).toFixed(1)} s for ${method} ${url.split("/").slice(3).join("/") || url}${body && body.script ? " " + body.script.slice(0, 70) : ""})`); }
}
async function ask(method, url, body, ms) {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) });
  const j = await r.json(); if (j.value && j.value.error) throw new Error(`${j.value.error}: ${String(j.value.message).split("\n")[0]}`);
  return j.value;
}
let S = "";
const run = (f, ...args) => wd("POST", `/session/${S}/execute/sync`, { script: `return (${f}).apply(null, arguments)`, args });
const finger = (moves) => wd("POST", `/session/${S}/actions`, { actions: [{ type: "pointer", id: "finger", parameters: { pointerType: "touch" }, actions: moves }] });
const release = () => wd("DELETE", `/session/${S}/actions`).catch((e) => console.log("       finger not lifted: " + e.message));
// no touch at all reached the page: that is the driver, not the page, so it must never count as a mistake of the page
class NoTouch extends Error {}
const touched = async (what) => { const t = await run(() => window.__t.splice(0)); if (!t.length) throw new NoTouch(`the ${what} never reached the page`); return t; };
const tap = (x, y) => finger([{ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 60 }, { type: "pointerUp", button: 0 }]);
const shot = async (name) => { const b = await wd("GET", `/session/${S}/screenshot`); fs.writeFileSync(path.join(OUT, name + ".png"), Buffer.from(b, "base64")); };
// the whole phone with Safari's own bars, which a page can't see
const phone = (name) => { if (!CHROME) execFileSync("xcrun", ["simctl", "io", "booted", "screenshot", path.join(OUT, name + ".png")], { stdio: "ignore", timeout: 60000 }); };

async function start() {
  const p = spawn(CHROME ? "chromedriver" : "safaridriver", CHROME ? [`--port=${PORT}`] : ["-p", String(PORT)], { stdio: "inherit" });
  for (let i = 0; i < 50; i++) { try { await wd("GET", "/status"); break; } catch (e) { await sleep(200); } }
  const caps = CHROME ? { browserName: "chrome", "goog:chromeOptions": { binary: process.env.CHROME_BIN || "/opt/pw-browsers/chromium", args: ["--headless=new", "--no-sandbox"], mobileEmulation: { deviceMetrics: { width: 390, height: 760, pixelRatio: 2, touch: true } } } }
    : { browserName: "Safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": process.env.UDID };
  for (let i = 0; ; i++) { try { const v = await wd("POST", "/session", { capabilities: { alwaysMatch: caps } }, 180000); S = v.sessionId; console.log("browser:", v.capabilities.browserName, v.capabilities.browserVersion, v.capabilities.platformName, v.capabilities["safari:deviceName"] || "", v.capabilities["safari:platformVersion"] || ""); return p; } catch (e) { if (i > 2) { p.kill(); throw e; } console.log("no session yet:", e.message); await sleep(5000); } }
}

// a phone that stopped answering gets a new session, and the page one more try
async function check(url, name, pics) {
  const t = Date.now(), done = {}; // the tap that worked is not done again when only the drag needs a new session
  for (let i = 0; ; i++) {
    until = Date.now() + 180000;
    try { const r = await look(url, name, pics, done); until = Infinity; r.sec = Math.round((Date.now() - t) / 1000); return r; }
    catch (e) { until = Infinity; console.log(`       ${name}: ${e.message}`); if (i >= (e instanceof NoTouch ? 2 : 1)) throw e; await stop(); driver = await start(); }
  }
}
async function stop() { if (S) await wd("DELETE", `/session/${S}`, undefined, 20000).catch(() => {}); S = ""; if (driver) { driver.kill(); await sleep(1500); } driver = null; }

async function look(url, name, pics, done) {
  const bad = [];
  await wd("POST", `/session/${S}/url`, { url });
  await sleep(1200);
  // the hub opens with a title screen that holds the page still: press Enter once it is there, until the page can move
  for (let i = 0; i < 20; i++) {
    if (await run(() => { const b = [...document.querySelectorAll("button")].find((x) => /^(enter|skip)/i.test(x.innerText.trim()) && x.getClientRects().length); if (b) b.click(); scrollTo(0, 60); const free = scrollY > 0 || document.documentElement.scrollHeight <= innerHeight + 60; scrollTo(0, 0); return free && document.readyState === "complete"; })) break;
    await sleep(400);
  }
  await sleep(600);
  if (pics) { try { phone(name); } catch (e) { bad.push("no picture of the phone: " + e.message.split("\n")[0]); } }
  // read the page to the end, so pictures that wait for you get loaded
  await run(() => { window.__y = 0; const t = setInterval(() => { scrollTo(0, window.__y += innerHeight * 0.9); if (window.__y > document.documentElement.scrollHeight) { clearInterval(t); scrollTo(0, 0); window.__read = 1; } }, 40); });
  for (let i = 0; i < 60 && !(await run(() => window.__read)); i++) await sleep(200);
  const p = await run(() => ({ over: document.documentElement.scrollWidth - innerWidth, vv: visualViewport.scale, w: innerWidth, h: innerHeight, text: document.body.innerText.trim().length, title: document.title, err: window.__err,
    pics: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.getAttribute("src") && i.getClientRects().length).map((i) => i.getAttribute("src").slice(0, 80)) }));
  if (p.over > 1 || p.w > 500) bad.push(p.w > 500 ? `page is wider than the screen: Safari shrank it to fit ${p.w} px` : `page is ${p.over} px wider than the screen`);
  if (p.text < 200) bad.push(`almost empty: ${p.text} letters`);
  for (const e of p.err) bad.push("script error: " + e);
  for (const i of p.pics) bad.push("picture does not load: " + i);
  // letters under 16 px in a field make the iPhone zoom in; the first one that shows gets a real tap as well
  const f = await run(() => { const all = [...document.querySelectorAll("input,select,textarea")].filter((e) => !["range", "checkbox", "radio", "file", "hidden", "button"].includes(e.type) && e.getClientRects().length && !e.disabled && e.tabIndex >= 0 && e.getBoundingClientRect().right > 0 && !e.closest("[aria-hidden=true]"));
    const small = all.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => (e.id || e.name || e.placeholder || e.tagName) + " " + getComputedStyle(e).fontSize);
    const e = all.find((x) => x.tagName !== "SELECT" && !x.closest("details:not([open])")); if (e) e.scrollIntoView({ block: "center", behavior: "instant" }); window.__f = e; return { n: all.length, small, tap: !!e }; });
  if (f.small.length) bad.push(`the iPhone zooms in on a tap, letters under 16 px: ${f.small.slice(0, 5).join(", ")}`);
  if (done.tap) bad.push(...done.tap); else if (f.tap) { const seen = []; await sleep(600); let at, was = ""; // parts further up can still grow, so wait until the field stands still on the screen
    for (let i = 0; i < 25; i++) { at = await run(() => { const e = window.__f, q = e.getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight) e.scrollIntoView({ block: "center", behavior: "instant" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); if (at.join() === was && at[1] > 0 && at[1] < p.h) break; was = at.join(); await sleep(300); }
     await tap(...at); await sleep(900); const z = await run(() => { const s = visualViewport.scale, a = document.activeElement && document.activeElement.tagName; document.activeElement.blur(); return { s, a }; }); await release(); const t = await touched("tap");
    if (z.s > p.vv + 0.02) seen.push(`tapping a field zooms in ${z.s.toFixed(2)} times`); if (!/INPUT|TEXTAREA/.test(z.a)) seen.push(`tapping a field does not open it (aimed at ${at.map(Math.round)}, the page got ${t.join(", ")})`);
    done.tap = seen; bad.push(...seen); await sleep(700); }
  // the level slider under a real finger
  const g = await run(() => { const s = document.getElementById("lv"); if (!s) return null; s.scrollIntoView({ block: "center", behavior: "instant" }); s.value = 10; s.dispatchEvent(new Event("input", { bubbles: true })); return 1; });
  let drag = 0;
  if (g) {
    await sleep(700);
    const r = await run(() => { const s = document.getElementById("lv"), q = s.getBoundingClientRect(); window.__d = []; s.addEventListener("input", () => window.__d.push([+s.value, s.getBoundingClientRect().top, scrollY])); return { x: q.left, y: q.top + q.height / 2, w: q.width, top: q.top, sy: scrollY }; });
    const X = (v) => Math.round(r.x + 10 + (r.w - 20) * (v - 1) / 99), mv = [{ type: "pointerMove", duration: 0, x: X(10), y: Math.round(r.y) }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 120 }];
    for (let v = 12; v <= 90; v += 2) mv.push({ type: "pointerMove", duration: 40, x: X(v), y: Math.round(r.y) });
    await finger([...mv, { type: "pause", duration: 200 }, { type: "pointerUp", button: 0 }]); await sleep(500); await release(); await touched("drag");
    const d = await run(() => ({ d: window.__d, v: +document.getElementById("lv").value })); drag = d.d.length;
    if (drag < 15) bad.push(`level slider: only ${drag} steps under a finger`);
    if (Math.abs(d.v - 90) > 6) bad.push(`level slider ends at ${d.v}, the finger at 90`);
    if (d.d.some((x, i) => i && x[0] < d.d[i - 1][0])) bad.push("level slider jumps back under the finger");
    if (d.d.some((x) => Math.abs(x[1] - r.top) > 1 || Math.abs(x[2] - r.sy) > 1)) bad.push("the page moves while you drag the level slider");
    if (pics) try { phone(name + "-slider"); } catch (e) { /* the first picture is the one that has to work */ }
  }
  const n = 5 + p.err.length + f.n + drag; // things looked at
  return { name, bad, n, fields: f.n, drag };
}

fs.mkdirSync(OUT, { recursive: true });
const servers = [], jobs = []; let failed = 0, looked = 0, driver; const all = [];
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
  driver = await start();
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
} catch (e) { failed++; console.log("FAILED: " + e.message); } finally {
  await stop(); for (const s of servers) s.close();
}
fs.writeFileSync(path.join(OUT, "iphone.json"), JSON.stringify(all, null, 1));
console.log(failed ? `${failed} FAILED` : `PASSED: ${all.length} pages on ${CHROME ? "Chrome (a try-out of the script)" : "a real iPhone Safari"}, ${looked} things looked at`);
process.exit(failed ? 1 : 0);
