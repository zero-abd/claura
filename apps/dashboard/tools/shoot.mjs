// Screenshot driver: headless Chrome over the DevTools protocol (no dependencies; Node 22+ has WebSocket built in).
//
//   node tools/shoot.mjs [--port 4317] [--out shots] [--only name,name] [--list]
//
// Every shot is 1728x1080 CSS px at device-scale-factor 2 (3456x2160 PNG). WebGL runs through ANGLE/Metal, the page
// is loaded with ?demo=1 (hides the dev dock), and the script waits until the 3D stage reports 'mounted' (or gives up
// after 15 s and shoots the 2D fallback) before it settles and captures. Chrome gets its own throwaway profile dir
// and is always killed on exit. The debugging port is loopback-only.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchChrome, sleep } from "./cdp.mjs";
import { args, opt } from "./cli.mjs";

const PORT = opt("port", "4317");
const OUT = resolve(opt("out", "shots"));
const ONLY = opt("only", "")
  .split(",")
  .filter(Boolean);
const BASE = `http://127.0.0.1:${PORT}/`;
const W = 1728;
const H = 1080;

// name, query string (after ?demo=1&), optional page script run after load (string), extra settle in ms.
// Page scripts talk to window.claura (the same API the film recorder uses).
export const SHOTS = [
  { name: "overview", q: "view=overview" },
  { name: "overview-breach", q: "view=overview&phase=breach", settle: 3600 },
  { name: "incident-breach", q: "view=incident&phase=breach", settle: 3600 },
  { name: "incident-approval", q: "view=incident&phase=approval", settle: 3600 },
  { name: "incident-contained", q: "view=incident&phase=contained", settle: 3600 },
  { name: "incident-scroll", q: "view=incident&phase=contained", settle: 3600, run: "document.querySelector('#scroll').scrollTop = 560" },
  { name: "scope", q: "view=scope&phase=contained" },
  { name: "scope-live", q: "view=scope&t=4.0&approveAt=7.4" },
  { name: "scope-expanded", q: "view=scope&phase=contained&expand=asset:6,asset:3" },
  { name: "scope-empty", q: "view=scope" },
  { name: "access-nominal", q: "view=access" },
  { name: "access", q: "view=access&phase=contained" },
  { name: "access-add-person", q: "view=access&phase=contained&sheet=person" },
  { name: "access-code", q: "view=access&phase=contained&sheet=person-code" },
  { name: "access-expanded", q: "view=access&phase=contained&expand=identities,enroll-how" },
  { name: "access-nonadmin", q: "view=access&phase=contained&as=JT" },
  { name: "approval-nonadmin", q: "view=incident&phase=approval&as=JT", settle: 3000 },
  { name: "warroom", q: "view=warroom&phase=contained" },
  { name: "warroom-exec", q: "view=warroom&t=5.2&channel=exec&expand=tasks,decisions" },
  { name: "report", q: "phase=report" },
  { name: "report-actions", q: "phase=report&expand=rs:actions,rs:scope" },
  { name: "report-evidence", q: "phase=report&expand=rs:evidence,rs:comms" },
  { name: "isolation", q: "view=incident&phase=contained&pop=isolation" },
  { name: "agents", q: "view=agents&phase=breach" },
  { name: "agents-expanded", q: "view=agents&phase=breach&expand=agent:warden" },
  { name: "policy", q: "view=policy" },
  { name: "shells", q: "view=shells" },
  { name: "host-sheet", q: "view=incident&phase=breach&host=b14-gpu-07" },
];

const EVALS = [];
args.forEach((a, i) => a === "--eval" && EVALS.push(args[i + 1]));
const URL_ARG = opt("url", "");
const CLICKS = [];
args.forEach((a, i) => a === "--click" && CLICKS.push(args[i + 1])); // --click x,y : a real mouse click (CSS px) after load
const SNAP = opt("snap", "");
const PDF = opt("pdf", "");
const PRINT = opt("print", "report");
const PAGES = opt("pages", ""); // printToPDF pageRanges, e.g. "2" or "2-3"
const CLIP = opt("clip", "");
const WAIT = parseInt(opt("wait", "1500"), 10);

if (args.includes("--list")) {
  console.log(SHOTS.map((s) => s.name).join("\n"));
  process.exit(0);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const chrome = await launchChrome({ width: W, height: H, dpr: 2 });
  try {
    const cdp = await chrome.page();

    if (EVALS.length) {
      await cdp.send("Page.navigate", { url: `${BASE}?demo=1&${URL_ARG.replace(/^\?/, "")}` });
      for (let i = 0; i < 150; i++) {
        await sleep(100);
        try {
          if ((await cdp.eval(`window.claura ? window.claura.stage : null`)) === "mounted") break;
        } catch {}
      }
      await sleep(600);
      for (const c of CLICKS) {
        const [x, y] = c.split(",").map(Number);
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await sleep(250);
        await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
        await sleep(700);
      }
      for (const e of EVALS) {
        try {
          console.log(JSON.stringify(await cdp.eval(e)));
        } catch (err) {
          console.log("ERR " + err.message);
        }
      }
      if (PDF) {
        await sleep(WAIT);
        await cdp.eval(`document.body.dataset.print = ${JSON.stringify(PRINT)}`);
        await sleep(300);
        const pdf = await cdp.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true, ...(PAGES ? { pageRanges: PAGES } : {}) });
        writeFileSync(resolve(PDF), Buffer.from(pdf.data, "base64"));
        console.log(resolve(PDF));
      }
      if (SNAP) {
        await sleep(WAIT);
        const params = { format: "png", captureBeyondViewport: false };
        if (CLIP) {
          const [x, y, w, h] = CLIP.split(",").map(Number);
          params.clip = { x, y, width: w, height: h, scale: 1 };
        }
        const shot = await cdp.send("Page.captureScreenshot", params);
        writeFileSync(resolve(SNAP), Buffer.from(shot.data, "base64"));
        console.log(resolve(SNAP));
      }
      if (cdp.logs.length) console.log("console:", cdp.logs.slice(0, 6).join(" | "));
      return;
    }
    const list = SHOTS.filter((s) => !ONLY.length || ONLY.includes(s.name));
    for (const s of list) {
      cdp.logs.length = 0;
      await cdp.send("Page.navigate", { url: `${BASE}?demo=1&${s.q}` });
      // wait for the app, then for the 3D stage (or give up and shoot the 2D map)
      let mounted = false;
      for (let i = 0; i < 150; i++) {
        await sleep(100);
        try {
          const st = await cdp.eval(`(window.claura && document.readyState !== 'loading') ? window.claura.stage : null`);
          if (st === "mounted") {
            mounted = true;
            break;
          }
        } catch {}
      }
      await cdp.eval(`document.fonts.ready.then(() => true)`);
      if (s.run) await cdp.eval(s.run);
      await sleep(s.settle ?? 1800);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      const file = join(OUT, `${s.name}.png`);
      writeFileSync(file, Buffer.from(shot.data, "base64"));
      const errs = cdp.logs.filter((l) => !/favicon|Download the React DevTools/.test(l));
      console.log(`${file}${mounted ? "" : "  (2D fallback)"}${errs.length ? "\n   " + errs.slice(0, 4).join("\n   ") : ""}`);
    }
  } finally {
    chrome.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
