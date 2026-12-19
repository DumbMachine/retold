// Draws the Echo R as the clipper's icons (16, 32, 48, 96 and 128 px) into public/icon. Needs Playwright, which
// the repo's visuals gallery also uses; install it globally with `npm i -g playwright`.
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const R = "M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z";
const require = createRequire(path.join(execSync("npm root -g").toString().trim(), "/"));
const { chromium } = require("playwright");
const out = path.join(import.meta.dirname, "..", "public", "icon");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const size of [16, 32, 48, 96, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  // Small sizes move the echo closer, as the Mark does under 21 px, so the letter stays sharp.
  const shift = size <= 20 ? "translate(3 2)" : "translate(5 3)";
  await page.setContent(`<html><body style="margin:0;background:transparent"><svg width="${size}" height="${size}" viewBox="-2 0 68 64"><path fill="#1c2a66" fill-rule="evenodd" transform="${shift}" d="${R}"/><path fill="#f0a531" fill-rule="evenodd" d="${R}"/></svg></body></html>`);
  await page.screenshot({ path: path.join(out, `${size}.png`), omitBackground: true });
  await page.close();
}
await browser.close();
console.log("Icons written to", out);
