// Draws the scenes for the sample texts in reports/visuals-texts.json and writes reports/visuals-gallery.html.
//
//   node --experimental-strip-types scripts/visuals-gallery.mjs            draw what is missing, then build the page
//   node --experimental-strip-types scripts/visuals-gallery.mjs --fresh    draw every text again
//   node --experimental-strip-types scripts/visuals-gallery.mjs --rebuild  build the page from the saved sets, no model
//
//   ... --no-check   skip the layout check (it needs Playwright installed globally: npm i -g playwright)
//
// After a text is drawn, each scene is laid out in a headless browser at 360 pixels wide and
// measured by the same script the app's frame runs. Faults go back to the model once, and a
// scene still broken is dropped: what the app does when a listener's phone draws the scene.
// The sets are kept in reports/visuals-sets.json, so the page can be rebuilt without a model.
// HELLO_MODEL picks the model, as it does for the app.
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { requestVisuals, readVisuals, reportSet, faultsFrom, forgetVisuals, cleanScene, VISUALS_VERSION } = await import(path.join(root, "apps/cli/src/visuals.ts"));
const { sceneDocument } = await import(path.join(root, "apps/web/src/visual-document.ts"));
const textsFile = path.join(root, "reports/visuals-texts.json");
const setsFile = path.join(root, "reports/visuals-sets.json");
const outFile = path.join(root, "reports/visuals-gallery.html");
const fresh = process.argv.includes("--fresh");
const rebuild = process.argv.includes("--rebuild");

const noCheck = process.argv.includes("--no-check");
// --only spin,three  draws just those texts; the page still shows every set of the current version.
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",");

let browser;
async function measure(html) {
  if (!browser) {
    const require = createRequire(`${execSync("npm root -g").toString().trim()}/`);
    browser = await require("playwright").chromium.launch();
  }
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  try {
    await page.addInitScript(() => {
      window.__found = null;
      window.addEventListener("message", (event) => {
        if (event.data && event.data.visual === "faults") window.__found = event.data;
      });
    });
    await page.route("http://scene.test/", (route) => route.fulfill({ contentType: "text/html", body: sceneDocument(html, "light") }));
    await page.goto("http://scene.test/", { waitUntil: "load" });
    await page.waitForFunction(() => !!window.__found, null, { timeout: 10_000 });
    return faultsFrom((await page.evaluate(() => window.__found)).faults);
  } finally {
    await page.close();
  }
}

/**
 * Measures every scene of a set and sends the findings in one report, as the app does. Faulty
 * scenes are drawn again together in the set's one repair call; the redrawn ones are measured
 * once more, and what is still broken is dropped.
 */
async function check(key) {
  const tally = { scenes: 0, flagged: 0, repaired: 0, dropped: 0, left: 0 };
  tally.scenes = (await readVisuals(key))?.scenes.length ?? 0;
  for (let pass = 0; pass < 2; pass += 1) {
    const set = await readVisuals(key);
    const todo = (set?.scenes ?? []).filter((scene) => !scene.checked);
    if (todo.length === 0) break;
    const reports = [];
    for (const scene of todo) {
      const faults = await measure(scene.html);
      if (pass === 0 && faults.length > 0) tally.flagged += 1;
      if (pass === 1 && faults.length > 0) tally.left += 1;
      reports.push({ id: scene.id, rev: scene.rev, faults });
    }
    const after = await reportSet(key, reports);
    for (const scene of todo) {
      const now = after.scenes.find((item) => item.id === scene.id);
      if (!now) tally.dropped += 1;
      else if (now.rev > scene.rev) tally.repaired += 1;
    }
  }
  return tally;
}

const texts = JSON.parse(readFileSync(textsFile, "utf8"));
const sets = existsSync(setsFile) ? JSON.parse(readFileSync(setsFile, "utf8")) : {};

if (!rebuild) {
  for (const item of texts) {
    if (only && !only.includes(item.name)) continue;
    if (!fresh && sets[item.name]?.version === VISUALS_VERSION) continue;
    process.stdout.write(`${item.name}: drawing… `);
    if (fresh) await forgetVisuals(item.text);
    const answer = await requestVisuals({ text: item.text, title: item.title, context: item.context ?? [], wait: true });
    if (answer.state === "unavailable") {
      console.log(`\n${answer.reason}\nAsk again after ${new Date(answer.retryAt).toLocaleTimeString()}. The page is built from the sets already saved.`);
      break;
    }
    let checked;
    if (!noCheck && answer.state === "ready") {
      try {
        checked = await check(answer.key);
      } catch (error) {
        console.log(`\nThe layout check did not run: ${error instanceof Error ? error.message : error}`);
      }
    }
    const set = await readVisuals(answer.key);
    if (!set) {
      console.log(`nothing drawn${answer.error ? ` (${answer.error})` : ""}`);
      continue;
    }
    sets[item.name] = { ...set, ...(checked ? { check: checked } : {}) };
    writeFileSync(setsFile, JSON.stringify(sets, null, 1));
    console.log(`${set.scenes.length} scenes in ${set.cost?.seconds}s, ${set.cost?.output} tokens out, ${set.model}${checked ? `; check: ${checked.flagged} of ${checked.scenes} flagged, ${checked.repaired} redrawn, ${checked.dropped} dropped, ${checked.left} left with blemishes` : ""}`);
  }
}

const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
let body = "";
let count = 0;
for (const item of texts) {
  const set = sets[item.name];
  if (!set) continue;
  // A set drawn under an older brief is kept on the page, marked, until it is drawn again: the app no longer shows it.
  const older = set.version !== VISUALS_VERSION;
  body += `<section><header><h2>${esc(item.title)}</h2><p class="meta">${set.scenes.length} scenes · ${item.text.length.toLocaleString()} characters of spoken text · drawn in ${set.cost?.seconds ?? "?"}s · ${(set.cost?.output ?? 0).toLocaleString()} tokens out · ${esc(set.model)} · prompt version ${esc(set.version)}${older ? ` (an older brief: words were still allowed inside drawings; not shown by the app)` : ""}${set.check ? ` · layout check: ${set.check.flagged} of ${set.check.scenes} flagged, ${set.check.repaired} redrawn, ${set.check.dropped} dropped` : ""}</p></header><div class="row">`;
  set.scenes.forEach((scene, index) => {
    const html = cleanScene(scene.html) ?? scene.html;
    const next = set.scenes[index + 1]?.at ?? item.text.length;
    const said = item.text.slice(scene.at, Math.min(next, scene.at + 220)).trim();
    count += 1;
    body += `<figure><div class="phone"><iframe sandbox="allow-scripts" srcdoc="${esc(sceneDocument(html, "light"))}"></iframe></div><figcaption><b>${index + 1}. ${esc(scene.title)}</b><span>comes up at: “${esc(said)}${next - scene.at > 220 ? "…" : ""}”</span></figcaption></figure>`;
  });
  body += "</div></section>";
}
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Drawn scenes: the visual sandbox</title>
<style>
:root{--bg:#e9dfc8;--ink:#2b2219;--soft:#6b5f4c;--paper:#f4ecd9;--rule:#2b221933}
body.dark{--bg:#17110b;--ink:#ecdfc6;--soft:#b6a78c;--paper:#271f17;--rule:#ecdfc633}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,sans-serif}
.top{max-width:1500px;margin:0 auto;padding:40px 28px 8px}h1{font:600 40px/1.1 "Iowan Old Style",Palatino,Georgia,serif;margin:0 0 12px}
.lead{max-width:72ch;color:var(--soft);margin:0 0 10px}.bar{position:sticky;top:0;z-index:2;background:var(--bg);padding:12px 28px;border-bottom:1px solid var(--rule);display:flex;gap:12px;align-items:center}
button{font:inherit;border:1px solid var(--rule);background:var(--paper);color:var(--ink);border-radius:999px;padding:8px 16px;cursor:pointer}
section{max-width:1500px;margin:0 auto;padding:28px}h2{font:600 26px/1.2 "Iowan Old Style",Palatino,Georgia,serif;margin:0}.meta{color:var(--soft);font-size:14px;margin:4px 0 16px}
.row{display:flex;gap:24px;overflow-x:auto;padding-bottom:16px;align-items:flex-start}figure{margin:0;flex:0 0 360px}
.phone{width:360px;height:640px;border-radius:28px;border:1px solid var(--rule);background:var(--paper);overflow:hidden;box-shadow:0 10px 30px #0002;padding-top:18px}
iframe{width:100%;height:100%;border:0;display:block}figcaption{font-size:14px;margin-top:10px;display:flex;flex-direction:column;gap:2px}figcaption span{color:var(--soft)}
</style></head><body>
<div class="top"><h1>Drawn scenes</h1>
<p class="lead">${count} scenes the model drew by hand as HTML, CSS and SVG, each for a stretch of spoken text, shown in the same sandboxed frame the app uses: scripts allowed, no network, no access to the page. The model was given a 360-pixel canvas, a palette, a kit of pieces whose words cannot overlap, and one rule: words never go inside a drawing, only numbered markers, with the words on chips under it. Every scene was then laid out and measured.</p>
<p class="lead">Scroll a row sideways. These were drawn by the model named under each title; a stronger model draws better from the same brief. Rebuild with <code>node --experimental-strip-types scripts/visuals-gallery.mjs --fresh</code>.</p></div>
<div class="bar"><button id="t">Evening edition</button><span class="meta" style="margin:0">Switches every frame through the same message the app sends.</span></div>
${body}
<script>
const b=document.getElementById("t");let dark=false;b.onclick=()=>{dark=!dark;document.body.classList.toggle("dark",dark);b.textContent=dark?"Morning edition":"Evening edition";document.querySelectorAll("iframe").forEach(f=>f.contentWindow&&f.contentWindow.postMessage({visual:"theme",theme:dark?"dark":"light"},"*"))};
</script></body></html>`;
writeFileSync(outFile, page);
if (browser) await browser.close();
console.log(`${outFile}: ${count} scenes, ${Math.round(page.length / 1024)} KB`);
process.exit(0);
