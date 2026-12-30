// Opens every kind of page at many screen sizes in headless Chrome and reports layout faults.
// [PAGES=home,meeting] node testing/layout.mjs [address] [folder for pictures]
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const base = process.argv[2] || "http://127.0.0.1:8790/", out = process.argv[3];
const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sizes = [[320, 568], [375, 812], [430, 932], [667, 375], [844, 390], [768, 1024], [834, 1194], [885, 700], [1024, 768], [1180, 820], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]];
const pages = { home: "", search: "?q=housing", nothing: "?q=zzzz", meeting: "meetings/2026-12-10-full-council/#t=7995", minuted: process.env.MINUTED || "meetings/2026-10-29-full-council/#t=7587", bare: "meetings/2026-12-18-licensing-board/", debate: "meetings/2026-12-10-full-council/summerhall/", councillors: "councillors/", ward: "councillors/?ward=leith", place: "councillors/?find=marchmont", party: "councillors/?party=scottish-labour", msps: "mps-and-msps/", mps: "mps-and-msps/?parliament=uk", yours: "mps-and-msps/?find=gorgie", councillor: "councillors/lesley-macinnes/", former: "councillors/kate-campbell/", leader: "councillors/jane-meagher/", also: "councillors/kate-campbell/", committee: "committees/housing-homelessness-and-fair-work-committee/", few: "committees/development-management-sub-committee/", single: "committees/planning-local-review-body-panel-1/", quiet: "committees/pensions-committee/", missing: "404.html" };

const check = `(async()=>{
  for(let i=0;i<60&&!document.querySelector('main h1');i++)await new Promise(r=>setTimeout(r,50));
  const vid=document.querySelector('video');for(let i=0;vid&&i<120&&!vid.readyState;i++)await new Promise(r=>setTimeout(r,100));
  await new Promise(r=>setTimeout(r,300));
  document.querySelectorAll('.runs,.sits,.spoke,.spoke details').forEach(d=>d.open=true);
  const W=innerWidth,H=innerHeight,bad=[],seen=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return e.checkVisibility()&&r.width>0&&r.height>0&&s.visibility!=='hidden'&&!e.closest('.skip')};
  const name=e=>(e.className&&typeof e.className==='string'?'.'+e.className.split(' ')[0]:e.tagName.toLowerCase())+' "'+(e.innerText||e.value||'').trim().slice(0,28)+'"';
  if(document.documentElement.scrollWidth>W)bad.push('page scrolls sideways by '+(document.documentElement.scrollWidth-W));
  for(const e of document.querySelectorAll('body *')){if(!seen(e))continue;const r=e.getBoundingClientRect();
    if(!e.closest('.debates,.unseen,.beyond')&&(r.right>W+1||r.left<-1))bad.push('off the side: '+name(e));
    if(e.scrollWidth>e.clientWidth+2&&getComputedStyle(e).overflowX==='hidden'&&!e.matches('.still,.face,.unseen,.about-it,input,select'))bad.push('cut off: '+name(e));}
  for(const e of document.querySelectorAll('a,button,select,input,summary')){if(!seen(e))continue;const r=e.getBoundingClientRect();
    if(r.height<24||r.width<24)bad.push('small target '+Math.round(r.width)+'x'+Math.round(r.height)+': '+name(e));}
  if(/didn.t load/.test(document.querySelector('h1')?.textContent))bad.push('did not load');
  if(document.querySelectorAll('h1').length!==1)bad.push('h1 count '+document.querySelectorAll('h1').length);
  const v=document.querySelector('video');
  if(v){const r=v.getBoundingClientRect();if(r.bottom>H+1)bad.push('video runs '+Math.round(r.bottom-H)+' below the screen');
    if(!v.readyState)bad.push('video not ready');
    const c=document.querySelector('.order [aria-current]'),o=document.querySelector('.order');
    if(o&&!c)bad.push('nothing lit');
    if(o&&c&&(o.scrollHeight>o.clientHeight+4||location.hash)){const a=c.getBoundingClientRect();if(a.top<0||a.bottom>H)bad.push('lit speech out of view');
      if(document.querySelector('.back')?.checkVisibility())bad.push('opens away from the speech it links to')}}
  const list=document.querySelector('.order');       // beside the video, the list fills the screen however far the page is scrolled, and nothing runs under it
  if(list&&getComputedStyle(list).position==='sticky'){
    document.querySelectorAll('.record,.after .fold,.folds details').forEach(d=>d.open=true);
    if(!matchMedia('(max-width: 60rem) and (orientation: portrait), (max-width: 40rem)').matches) document.querySelector('.on .gist .cover[aria-expanded=false]')?.click();
    const others=[...document.querySelectorAll('main *')].filter(e=>!list.contains(e)&&!e.contains(list)&&seen(e));
    for(const part of [0,.5,1]){scrollTo(0,part*(document.documentElement.scrollHeight-H));
      const foot=Math.min(H,document.querySelector('footer').getBoundingClientRect().top);
      for(let i=0;i<20&&list.getBoundingClientRect().bottom<foot-2;i++)await new Promise(r=>setTimeout(r,50));   // its height follows the scroll a moment later
      const l=list.getBoundingClientRect();
      if(l.bottom<foot-2)bad.push('list stops short of the foot of the screen');
      if(l.top>Math.max(0,document.querySelector('header').getBoundingClientRect().bottom)+2)bad.push('gap above the list');
      for(const e of others){const r=e.getBoundingClientRect();if(r.right>l.left+1&&r.left<l.right-1&&r.bottom>0&&r.top<H){bad.push('runs under the list: '+name(e));break}}}}
  return [...new Set(bad)]})()`;

const dir = mkdtempSync(join(tmpdir(), "layout-"));
if (out) mkdirSync(out, { recursive: true });
const app = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--mute-audio", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const address = await new Promise((ok, no) => { let s = ""; app.stderr.on("data", (d) => { s += d; const m = s.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); setTimeout(() => no(new Error("Chrome didn't start")), 15000); });
const ws = new WebSocket(address);
await new Promise((r) => ws.addEventListener("open", r));
let n = 0; const waits = new Map(), errors = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { const w = waits.get(m.id); waits.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); }
  if (m.method === "Runtime.exceptionThrown" || (m.method === "Log.entryAdded" && m.params.entry.level === "error")) errors.get(m.sessionId)?.push(m.params.entry ? `${m.params.entry.text} ${m.params.entry.url || ""}` : m.params.exceptionDetails.text);
});
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waits.set(++n, { ok, no }); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });

const faults = new Map(); let done = 0;
async function one(kind, [w, h]) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: s } = await send("Target.attachToTarget", { targetId, flatten: true });
  errors.set(s, []);
  await Promise.all(["Page.enable", "Runtime.enable", "Log.enable"].map((m) => send(m, {}, s)));
  const phone = Math.min(w, h) < 700;
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: phone }, s);
  if (phone) await send("Emulation.setTouchEmulationEnabled", { enabled: true }, s);
  await send("Page.navigate", { url: base + pages[kind] }, s);
  await new Promise((r) => setTimeout(r, 300));
  const { result } = await send("Runtime.evaluate", { expression: check, awaitPromise: true, returnByValue: true }, s);
  for (const f of [...(result.value || ["check failed"]), ...errors.get(s).map((x) => "console: " + x)]) {
    const k = `${kind}: ${f}`; faults.set(k, [...(faults.get(k) || []), `${w}x${h}`]);
  }
  if (out) writeFileSync(join(out, `${kind}-${w}x${h}.png`), Buffer.from((await send("Page.captureScreenshot", {}, s)).data, "base64"));
  await send("Target.closeTarget", { targetId });
  done++;
}
const only = process.env.PAGES?.split(","), wrong = only?.filter((k) => !(k in pages));
if (wrong?.length) { console.log("No such page:", wrong.join(", ")); process.exit(1); }
const jobs = Object.keys(pages).filter((k) => !only || only.includes(k)).flatMap((k) => sizes.map((s) => [k, s]));
await Promise.all([1, 2].map(async () => { for (let j; (j = jobs.shift());) await one(...j).catch((e) => faults.set(`${j[0]}: ${e.message}`, [j[1].join("x")])); }));
for (const [f, where] of faults) console.log(f, "|", where.length === sizes.length ? "every size" : where.join(" "));
console.log(`${done} page sizes checked, ${faults.size} kinds of fault`);
ws.close(); app.kill(); await new Promise((r) => app.once("exit", r));
rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
process.exit(faults.size ? 1 : 0);
