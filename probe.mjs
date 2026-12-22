// Which way of touching really reaches a page in the Safari of the simulated iPhone? Tries each and prints what the page felt.
import http from "node:http";
import { execFileSync, spawn } from "node:child_process";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), P = 4799, UDID = process.env.UDID; let felt = [];
const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>probe</title><body style="margin:0;font:20px sans-serif"><p style="height:200px">probe</p><input id=field style="display:block;width:90%;height:60px;font-size:12px"><p style="height:60px"></p><input id=lv type=range min=1 max=100 value=10 style="width:90%;height:40px"><p style="height:200px"></p><script>
const say=(s)=>fetch('/felt?'+encodeURIComponent(s));for(const k of ['touchstart','touchmove','pointerdown','pointerup','mousedown','click','focusin','input'])addEventListener(k,e=>{const p=e.touches?e.touches[0]:e;say(k+' '+Math.round(p.clientX)+','+Math.round(p.clientY)+' on '+(e.target.id||e.target.tagName)+(k==='input'?' = '+e.target.value:''))},true);
visualViewport.addEventListener('resize',()=>say('view scale '+visualViewport.scale.toFixed(2)+' height '+Math.round(visualViewport.height)));say('open '+innerWidth+'x'+innerHeight+' visible '+document.visibilityState+' focus '+document.hasFocus())</script>`;
http.createServer((q, r) => { if (q.url.startsWith("/felt?")) { felt.push(decodeURIComponent(q.url.slice(6))); return r.end(); } r.setHeader("content-type", "text/html"); r.end(q.url === "/" ? PAGE : ""); }).listen(4800, "127.0.0.1");
const wd = async (m, u, b) => { const r = await fetch(`http://127.0.0.1:${P}${u}`, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b), signal: AbortSignal.timeout(60000) }), j = await r.json(); if (j.value && j.value.error) throw new Error(j.value.error + ": " + j.value.message); return j.value; };
const report = async (name, f) => { felt = []; let e = ""; const t = Date.now(); try { await f(); } catch (x) { e = " ERROR " + String(x.message).split("\n")[0].slice(0, 200); } await sleep(2500); console.log(`${name} (${Date.now() - t} ms):${e}\n    ${felt.length > 14 ? [...felt.slice(0, 9), "... " + felt.length, ...felt.slice(-4)].join("\n    ") : felt.join("\n    ") || "nothing"}`); };
const sh = (c, ...a) => execFileSync(c, a, { encoding: "utf8", timeout: 90000 }).trim();
// without the driver: a click on the simulator's window, which the phone gets as a finger
const swift = `import Cocoa
let a = CommandLine.arguments, l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for w in l { print(w["kCGWindowOwnerName"] ?? "", w["kCGWindowBounds"] ?? "") }
guard let w = l.first(where: { ($0["kCGWindowOwnerName"] as? String) == "Simulator" && (($0["kCGWindowBounds"] as! [String: Any])["Height"] as! Double) > 300 }) else { print("no window"); exit(1) }
let b = w["kCGWindowBounds"] as! [String: Any], x = b["X"] as! Double, y = b["Y"] as! Double, W = b["Width"] as! Double, H = b["Height"] as! Double
func at(_ i: Int) -> CGPoint { CGPoint(x: x + W * Double(a[i])!, y: y + H * Double(a[i + 1])!) }
func ev(_ t: CGEventType, _ p: CGPoint) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(30000) }
let p = at(1); ev(.mouseMoved, p); ev(.leftMouseDown, p); usleep(80000)
var e = p; if a.count > 3 { let q = at(3); for i in 1...30 { e = CGPoint(x: p.x + (q.x - p.x) * Double(i) / 30, y: p.y + (q.y - p.y) * Double(i) / 30); ev(.leftMouseDragged, e) } }
ev(.leftMouseUp, e); print("trusted", AXIsProcessTrusted(), "from", p, "to", e)`;
import fs from "node:fs"; fs.writeFileSync("/tmp/touch.swift", swift); console.log(sh("swiftc", "-o", "/tmp/touch", "/tmp/touch.swift") || "touch tool built");
await report("plain Safari opens the page", async () => { sh("xcrun", "simctl", "openurl", UDID, "http://127.0.0.1:4800/"); await sleep(8000); });
await report("front", async () => { sh("open", "-a", "Simulator"); await sleep(1500); });
for (const y of [0.3, 0.38, 0.46, 0.54]) await report("window click at " + y, async () => console.log(sh("/tmp/touch", "0.5", String(y))));
for (const y of [0.42, 0.5, 0.56]) await report("window drag at " + y, async () => console.log(sh("/tmp/touch", "0.15", String(y), "0.8", String(y)).split("\n").pop()));
const d = spawn("safaridriver", ["-p", String(P)], { stdio: "inherit" }); await sleep(2000);
let s; for (let i = 0; i < 3 && !s; i++) try { s = await wd("POST", "/session", { capabilities: { alwaysMatch: { browserName: "Safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": UDID } } }); } catch (e) { console.log("no session: " + e.message); await sleep(4000); }
if (s) {
  const u = "/session/" + s.sessionId, open = async () => { await wd("POST", u + "/url", { url: "http://127.0.0.1:4800/" }); await sleep(1500); };
  await report("driver opens the page", open);
  const el = Object.values(await wd("POST", u + "/element", { using: "css selector", value: "#field" }))[0], ref = { "element-6066-11e4-a52e-4f735466cecf": el };
  const act = (type, first) => wd("POST", u + "/actions", { actions: [{ type: "pointer", id: "f" + type + Math.random(), parameters: { pointerType: type }, actions: [{ type: "pointerMove", duration: 0, ...first }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 80 }, { type: "pointerUp", button: 0 }] }] });
  await report("driver touch at a point", () => act("touch", { x: 150, y: 290 }));
  await report("driver touch on the element", () => act("touch", { x: 0, y: 0, origin: ref }));
  await report("driver mouse at a point", () => act("mouse", { x: 150, y: 290 }));
  await report("driver click on the element", () => wd("POST", `${u}/element/${el}/click`, {}));
  await report("driver types in the element", () => wd("POST", `${u}/element/${el}/value`, { text: "7" }));
  await report("window click while the driver holds Safari", async () => console.log(sh("/tmp/touch", "0.5", "0.38").split("\n").pop()));
  await wd("DELETE", u).catch(() => {});
}
d.kill(); process.exit(0);
