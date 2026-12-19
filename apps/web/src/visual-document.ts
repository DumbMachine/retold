/**
 * The page a drawn scene lives in, inside its sandboxed frame. The model writes only the
 * scene; this supplies the palette, the type, a few classes, and the small script that
 * talks to the app: theme and progress come in, height and errors go out.
 *
 * It has no imports, so the same function builds the page in the app, in the gallery
 * under reports/, and in the script that renders scenes to check them.
 */

export type VisualTheme = "light" | "dark";

/**
 * Nothing loads from anywhere. Inline style and script are allowed because the frame
 * has no same-origin access: a scene's script can reach nothing but its own page.
 */
export const VISUAL_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

/**
 * Newsreader, the app's headline face, cannot be loaded here: the frame has no origin,
 * and a font is a network request. Iowan Old Style ships with macOS and iOS and is its
 * near cousin, so the stack starts there.
 */
export const VISUAL_STYLE = `
:root {
  color-scheme: light;
  --paper: #f7f4ef; --card: #ffffff; --ink: #25233a; --ink-soft: #6c6878; --rule: #25233a40;
  --accent: #c9771a; --accent-2: #1c2a66; --accent-3: #3f8a66; --accent-4: #c9564a; --accent-5: #6e58b0;
  --font-display: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
  --font-text: ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --progress: 0;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --paper: #16171f; --card: #1e2029; --ink: #f3efe9; --ink-soft: #a9a9b8; --rule: #f3efe940;
  --accent: #f0a531; --accent-2: #b7a6dc; --accent-3: #8fc4a8; --accent-4: #f2a9a0; --accent-5: #7f9ff0;
}
:root {
  --tint: color-mix(in srgb, var(--accent) 24%, var(--paper));
  --tint-2: color-mix(in srgb, var(--accent-2) 24%, var(--paper));
  --tint-3: color-mix(in srgb, var(--accent-3) 26%, var(--paper));
  --tint-4: color-mix(in srgb, var(--accent-4) 30%, var(--paper));
  --tint-5: color-mix(in srgb, var(--accent-5) 22%, var(--paper));
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
html, body { margin: 0; padding: 0; background: var(--paper); }
body { color: var(--ink); font: 17px/1.45 var(--font-text); overflow-x: hidden; overflow-wrap: break-word; -webkit-font-smoothing: antialiased; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; cursor: default; }
#scene { max-width: 720px; margin: 0 auto; padding: 12px 16px 12px; }
#scene > :first-child { margin-top: 0; }
h1 { font: 600 24px/1.14 var(--font-display); letter-spacing: -0.01em; margin: 0 0 10px; text-wrap: balance; }
h2 { font: 600 21px/1.2 var(--font-display); margin: 18px 0 8px; text-wrap: balance; }
h3 { font: 700 15px/1.3 var(--font-text); margin: 14px 0 6px; }
p { margin: 10px 0; text-wrap: pretty; }
#scene > p { font-size: 16px; line-height: 1.35; }
small, .soft { color: var(--ink-soft); }
small { font-size: 14px; }
strong, b { font-weight: 700; }
figure { margin: 14px 0; }
figcaption { color: var(--ink-soft); font-size: 14px; margin-top: 8px; text-align: center; }
svg { display: block; max-width: 100%; height: auto; overflow: visible; }
svg text { font-family: var(--font-text); font-weight: 700; font-size: 16px; fill: var(--paper); text-anchor: middle; dominant-baseline: central; }
.v-drawn text { font-size: 22px; }
svg text.halo, svg .halo text { paint-order: stroke fill; stroke: var(--paper); stroke-width: 3.5px; stroke-linejoin: round; }
img, canvas, video, table { max-width: 100%; }
table { border-collapse: collapse; width: 100%; font-size: 15px; }
th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--rule); vertical-align: top; }
th { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-soft); font-weight: 700; }
button { font: inherit; color: inherit; }
a { color: inherit; text-decoration: none; pointer-events: none; }
.eyebrow { font: 700 12px/1.2 var(--font-text); letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); margin: 0 0 6px; }
.card { background: var(--card); border: 1px solid var(--rule); border-radius: 16px; padding: 16px; }
.big { font: 600 56px/1 var(--font-display); letter-spacing: -0.02em; }
/* The kit: pieces laid out with flex and grid, so their words wrap and can never land on each other. */
#scene :is(.v-legend, .v-steps, .v-flow, .v-compare, .v-timeline, .v-bars, .v-cast, .v-cycle, .v-hub, .v-stats) > :nth-child(5n+1) { --c: var(--accent); --t: var(--tint); }
#scene :is(.v-legend, .v-steps, .v-flow, .v-compare, .v-timeline, .v-bars, .v-cast, .v-cycle, .v-hub, .v-stats) > :nth-child(5n+2) { --c: var(--accent-2); --t: var(--tint-2); }
#scene :is(.v-legend, .v-steps, .v-flow, .v-compare, .v-timeline, .v-bars, .v-cast, .v-cycle, .v-hub, .v-stats) > :nth-child(5n+3) { --c: var(--accent-3); --t: var(--tint-3); }
#scene :is(.v-legend, .v-steps, .v-flow, .v-compare, .v-timeline, .v-bars, .v-cast, .v-cycle, .v-hub, .v-stats) > :nth-child(5n+4) { --c: var(--accent-4); --t: var(--tint-4); }
#scene :is(.v-legend, .v-steps, .v-flow, .v-compare, .v-timeline, .v-bars, .v-cast, .v-cycle, .v-hub, .v-stats) > :nth-child(5n+5) { --c: var(--accent-5); --t: var(--tint-5); }
ol:is(.v-steps, .v-timeline, .v-cycle, .v-hub), ul:is(.v-cast, .v-legend) { list-style: none; margin: 12px 0; padding: 0; }
.v-n { flex: none; display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--c, var(--accent)); color: var(--paper); font: 700 13px/1 var(--font-text); }
.v-legend, .v-cycle, .v-hub { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin: 8px 0 0; }
.v-legend.col { flex-direction: column; align-items: stretch; }
.v-chip, .v-legend > *, .v-cycle > li, .v-hub > li { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; border: 1px solid var(--rule); background: var(--card); border-radius: 16px; padding: 4px 10px; font-size: 15px; line-height: 1.25; text-align: left; }
.v-chip > b:first-child, .v-legend > * > b:first-child { flex: none; display: inline-grid; place-items: center; width: 24px; height: 24px; margin-left: -4px; border-radius: 50%; background: var(--c, var(--accent)); color: var(--paper); font: 700 13px/1 var(--font-text); }
.v-cycle, .v-hub { counter-reset: v; }
.v-cycle > li, .v-hub > li { counter-increment: v; }
.v-cycle > li::before, .v-hub > li::before { content: counter(v); flex: none; display: inline-grid; place-items: center; width: 24px; height: 24px; margin-left: -4px; border-radius: 50%; background: var(--c); color: var(--paper); font: 700 13px/1 var(--font-text); }
.v-drawn { display: block; width: 100%; max-width: 250px; margin: 0 auto; }
.v-centre { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 4px 0 0; font-weight: 700; font-size: 16px; }
.v-centre::before { content: ""; width: 14px; height: 14px; border-radius: 50%; background: var(--ink); flex: none; }
.v-steps { counter-reset: v; display: grid; gap: 8px; }
.v-steps > li { counter-increment: v; position: relative; display: grid; grid-template-columns: 30px minmax(0, 1fr); column-gap: 12px; align-items: start; font-size: 15px; line-height: 1.3; }
.v-steps > li::before { content: counter(v); grid-row: 1 / span 2; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: var(--c); color: var(--paper); font: 700 15px/1 var(--font-text); }
.v-steps > li:not(:last-child)::after { content: ""; position: absolute; left: 14px; top: 34px; bottom: -8px; width: 2px; background: var(--rule); }
.v-steps > li > * { grid-column: 2; min-width: 0; }
.v-steps > li > b { font-size: 16px; padding-top: 4px; }
.v-steps > li > span { color: var(--ink-soft); }
.v-flow { display: flex; flex-direction: column; gap: 22px; margin: 10px 0; }
.v-flow > * { position: relative; min-width: 0; border: 1.5px solid var(--c, var(--rule)); background: var(--t, var(--card)); border-radius: 12px; padding: 7px 12px; font-size: 15px; line-height: 1.3; text-align: center; }
.v-flow > * > b { display: block; font-size: 16px; }
.v-flow > * + *::before { content: "\\2193"; position: absolute; left: 50%; top: -23px; width: 24px; margin-left: -12px; text-align: center; font: 700 17px/24px var(--font-text); color: var(--ink-soft); }
.v-flow.h:not(:has(> :nth-child(4))) { flex-direction: row; align-items: stretch; gap: 26px; }
.v-flow.h:not(:has(> :nth-child(4))) > * { flex: 1 1 0; display: flex; flex-direction: column; justify-content: center; padding: 10px 8px; }
.v-flow.h:not(:has(> :nth-child(4))) > * + *::before { content: "\\2192"; left: -26px; top: 50%; width: 26px; margin: -12px 0 0; }
.v-compare { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin: 12px 0; }
.v-compare > * { min-width: 0; background: var(--card); border: 1px solid var(--rule); border-top: 5px solid var(--c); border-radius: 12px; padding: 10px 12px 12px; font-size: 15px; line-height: 1.3; }
.v-compare > * > :first-child { margin-top: 0; }
.v-compare h3 { font: 600 18px/1.15 var(--font-display); margin: 0 0 6px; }
.v-compare p { margin: 6px 0 0; }
.v-compare ul { margin: 6px 0 0; padding-left: 18px; }
.v-timeline { display: grid; gap: 0; }
.v-timeline > li { position: relative; display: grid; grid-template-columns: 78px minmax(0, 1fr); column-gap: 22px; padding: 6px 0; font-size: 15px; line-height: 1.3; }
.v-timeline > li > :first-child { font: 600 17px/1.2 var(--font-display); text-align: right; color: var(--c); }
.v-timeline > li::before { content: ""; position: absolute; left: 84px; top: 11px; width: 10px; height: 10px; border-radius: 50%; background: var(--c); }
.v-timeline > li:not(:last-child)::after { content: ""; position: absolute; left: 88px; top: 22px; bottom: -10px; width: 2px; background: var(--rule); }
.v-bars { display: grid; gap: 12px; margin: 12px 0; }
.v-bars > * { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; align-items: baseline; font-size: 15px; line-height: 1.25; }
.v-bars > * > b { font: 600 19px/1 var(--font-display); }
.v-bars > * > i { grid-column: 1 / -1; position: relative; height: 14px; border-radius: 7px; background: color-mix(in srgb, var(--ink) 9%, var(--paper)); overflow: hidden; }
.v-bars > * > i::after { content: ""; position: absolute; inset: 0 auto 0 0; width: clamp(3%, calc(var(--v, 50) * 1%), 100%); border-radius: 7px; background: var(--c); }
.v-stat { margin: 12px 0; }
.v-stat > b { display: block; font: 600 clamp(40px, 16vw, 64px)/1 var(--font-display); letter-spacing: -0.02em; color: var(--accent); overflow-wrap: anywhere; }
.v-stat > span { display: block; margin-top: 6px; font-size: 17px; color: var(--ink-soft); }
.v-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin: 12px 0; }
.v-stats > * { min-width: 0; background: var(--card); border: 1px solid var(--rule); border-radius: 12px; padding: 12px; }
.v-stats > * > b { display: block; font: 600 32px/1 var(--font-display); color: var(--c); overflow-wrap: anywhere; }
.v-stats > * > span { display: block; margin-top: 6px; font-size: 15px; line-height: 1.25; color: var(--ink-soft); }
.v-cast { display: grid; gap: 10px; }
.v-cast > li { display: grid; grid-template-columns: 40px minmax(0, 1fr); column-gap: 12px; align-items: center; font-size: 15px; line-height: 1.25; }
.v-cast > li::before { content: attr(data-i); grid-row: 1 / span 2; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: var(--t); border: 2px solid var(--c); font: 700 14px/1 var(--font-text); }
.v-cast > li > * { grid-column: 2; min-width: 0; }
.v-cast > li > b { font-size: 16px; }
.v-cast > li > span { color: var(--ink-soft); }
.v-quote { margin: 12px 0; padding: 4px 0 4px 16px; border-left: 4px solid var(--accent); font: 500 22px/1.25 var(--font-display); text-wrap: balance; }
.v-quote cite { display: block; margin-top: 10px; font: 400 15px/1.3 var(--font-text); color: var(--ink-soft); }
.v-formula { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; margin: 12px 0; }
.v-formula > span { min-width: 0; background: var(--card); border: 1px solid var(--rule); border-radius: 12px; padding: 8px 12px; font-size: 15px; line-height: 1.2; text-align: center; }
.v-formula > span > b { display: block; font: 600 22px/1.1 var(--font-display); }
.v-formula > i { font: 600 20px/1 var(--font-text); color: var(--ink-soft); }
.v-formula > .v-result { background: var(--tint); border-color: var(--accent); }
@media (prefers-reduced-motion: no-preference) {
  .draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: host-draw 0.9s ease-out 0.15s forwards; }
  @keyframes host-draw { to { stroke-dashoffset: 0; } }
}
`;

const HOST_SCRIPT = `
(function () {
  var root = document.documentElement;
  function send(message) { try { parent.postMessage(message, "*"); } catch (error) {} }
  window.addEventListener("error", function (event) { send({ visual: "error", message: String(event.message || "error") }); });
  window.addEventListener("unhandledrejection", function (event) { send({ visual: "error", message: String(event.reason || "error") }); });
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.visual === "theme") root.dataset.theme = data.theme === "dark" ? "dark" : "light";
    if (data.visual === "progress") {
      var p = Math.max(0, Math.min(1, Number(data.value) || 0));
      root.style.setProperty("--progress", String(p));
      if (typeof window.onprogress === "function") { try { window.onprogress(p); } catch (error) { send({ visual: "error", message: String(error) }); } }
    }
  });
  // A column squeezed to nothing sets its words one letter to a line. That scene cannot be read.
  function squeezed(scene) {
    if (!scene) return false;
    var nodes = scene.querySelectorAll("h1,h2,h3,p,span,div,li,b,strong,td,th,figcaption");
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (node.children.length > 0) continue;
      var words = (node.textContent || "").trim();
      if (words.length < 8) continue;
      var box = node.getBoundingClientRect();
      var size = parseFloat(getComputedStyle(node).fontSize) || 16;
      if (box.width > 0 && box.width < size * 2.2 && box.height > size * 5) return true;
    }
    return false;
  }
  function measure() {
    var scene = document.getElementById("scene");
    var height = scene ? Math.ceil(scene.getBoundingClientRect().height) : 0;
    var wide = scene ? scene.scrollWidth > root.clientWidth + 1 || root.scrollWidth > root.clientWidth + 1 : false;
    send({ visual: "size", height: height, overflow: wide, squeezed: squeezed(scene) });
  }
  // The scene as it was really laid out: where every piece of text landed, and what it landed on.
  // Reading the HTML cannot see two labels on top of each other; this can. The app sends what is
  // found back to be drawn again.
  function shortened(words) { words = String(words || "").replace(/\\s+/g, " ").trim(); return words.length > 40 ? words.slice(0, 39) + "…" : words; }
  function shown(element) {
    var style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && parseFloat(style.opacity) !== 0;
  }
  function textBoxes(scene) {
    var boxes = [];
    var walker = document.createTreeWalker(scene, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var words = (node.nodeValue || "").replace(/\\s+/g, " ").trim();
      var owner = node.parentElement;
      if (!words || !owner || owner.closest("style,script,svg,title,desc,noscript") || !shown(owner)) continue;
      var range = document.createRange();
      range.selectNodeContents(node);
      var rects = range.getClientRects();
      var size = parseFloat(getComputedStyle(owner).fontSize) || 16;
      for (var i = 0; i < rects.length; i++) {
        var r = rects[i];
        if (r.width > 1 && r.height > 1) boxes.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, text: words, owner: owner, from: node, size: size, svg: false, halo: false });
      }
    }
    var labels = scene.querySelectorAll("svg text");
    for (var j = 0; j < labels.length; j++) {
      var label = labels[j];
      var said = (label.textContent || "").replace(/\\s+/g, " ").trim();
      if (!said || label.closest("defs,marker,clipPath,mask,pattern") || !shown(label)) continue;
      var box = label.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      var m = label.getScreenCTM();
      var scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
      boxes.push({ l: box.left, t: box.top, r: box.right, b: box.bottom, text: said, owner: label, from: label, size: (parseFloat(getComputedStyle(label).fontSize) || 16) * scale, svg: true, halo: !!label.closest(".halo") });
    }
    return boxes;
  }
  // Points along every stroked line and outline, in screen pixels.
  function strokes(scene) {
    var out = [];
    var shapes = scene.querySelectorAll("svg line, svg path, svg polyline, svg polygon, svg rect, svg circle, svg ellipse");
    for (var i = 0; i < shapes.length && i < 400; i++) {
      var shape = shapes[i];
      if (shape.closest("defs,marker,clipPath,mask,pattern") || !shown(shape) || typeof shape.getTotalLength !== "function") continue;
      var style = getComputedStyle(shape);
      if (!style.stroke || style.stroke === "none" || parseFloat(style.strokeWidth) === 0 || parseFloat(style.strokeOpacity) === 0) continue;
      var m = shape.getScreenCTM();
      if (!m) continue;
      var length = 0;
      try { length = shape.getTotalLength(); } catch (error) { continue; }
      if (!(length > 0)) continue;
      var scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
      var steps = Math.max(2, Math.min(300, Math.ceil((length * scale) / 4)));
      var points = [];
      for (var k = 0; k <= steps; k++) {
        var p = shape.getPointAtLength((length * k) / steps);
        points.push([p.x * m.a + p.y * m.c + m.e, p.x * m.b + p.y * m.d + m.f]);
      }
      out.push({ box: shape.getBoundingClientRect(), points: points });
    }
    return out;
  }
  function holder(box, scene) {
    // The smallest drawn shape or bordered box this text sits in.
    if (box.svg) {
      var svg = box.owner.ownerSVGElement;
      if (!svg) return null;
      var cx = (box.l + box.r) / 2, cy = (box.t + box.b) / 2, best = null, area = Infinity;
      var whole = svg.getBoundingClientRect();
      var shapes = svg.querySelectorAll("rect, circle, ellipse");
      for (var i = 0; i < shapes.length; i++) {
        var shape = shapes[i];
        if (shape.closest("defs,marker,clipPath,mask,pattern") || !shown(shape)) continue;
        var r = shape.getBoundingClientRect();
        var a = r.width * r.height;
        if (a < 60 || a > whole.width * whole.height * 0.6) continue;
        if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom && a < area) { best = r; area = a; }
      }
      return best ? { rect: best, clips: false } : null;
    }
    for (var el = box.owner; el && el !== scene; el = el.parentElement) {
      var style = getComputedStyle(el);
      if (style.display === "inline") continue;
      var clips = /hidden|clip/.test(style.overflowX);
      var boxed = parseFloat(style.borderLeftWidth) > 0 || parseFloat(style.borderRightWidth) > 0 || (style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent");
      if (clips || boxed) return { rect: el.getBoundingClientRect(), clips: clips };
    }
    return null;
  }
  function inspect() {
    var scene = document.getElementById("scene");
    var width = root.clientWidth;
    if (!scene || width < 200) return;
    var boxes = textBoxes(scene), lines = strokes(scene), faults = [], seen = {};
    function add(kind, text, other, px, blocking) {
      var name = kind + "|" + text + "|" + (other || "");
      if (seen[name]) return;
      seen[name] = true;
      faults.push({ kind: kind, text: shortened(text), other: other ? shortened(other) : undefined, px: px === undefined ? undefined : Math.round(px), blocking: !!blocking });
    }
    if (scene.scrollWidth > width + 1 || root.scrollWidth > width + 1) add("wide", "", "", undefined, true);
    for (var i = 0; i < boxes.length; i++) {
      var a = boxes[i];
      var h = a.b - a.t;
      if (a.l < -2 || a.r > width + 2) add("off-canvas", a.text, "", Math.max(-a.l, a.r - width), true);
      if (a.size < 11.5) add("small", a.text, "", a.size, a.size < 10);
      var held = holder(a, scene);
      if (held) {
        var over = Math.max(held.rect.left - a.l, a.r - held.rect.right);
        if (over > 3) add("spill", a.text, "", over, held.clips || over > 8);
      }
      for (var j = i + 1; j < boxes.length; j++) {
        var b = boxes[j];
        if (a.from === b.from) continue;
        var ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        var iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ix > 4 && iy > Math.max(4, 0.3 * Math.min(h, b.b - b.t))) add("overlap", a.text, b.text, Math.min(ix, iy), true);
      }
      if (a.r - a.l > 10 && h > 6) {
        var il = a.l + 3, ir = a.r - 3, it = a.t + h * 0.25, ib = a.b - h * 0.25, hit = false;
        for (var s = 0; s < lines.length && !hit; s++) {
          var line = lines[s];
          if (line.box.right < il || line.box.left > ir || line.box.bottom < it || line.box.top > ib) continue;
          for (var k = 0; k < line.points.length; k++) {
            var p = line.points[k];
            if (p[0] > il && p[0] < ir && p[1] > it && p[1] < ib) { hit = true; break; }
          }
        }
        if (hit) add("crossed", a.text, "", undefined, !a.halo);
      }
    }
    faults.sort(function (x, y) { return (y.blocking ? 1 : 0) - (x.blocking ? 1 : 0); });
    send({ visual: "faults", faults: faults.slice(0, 12), width: width });
  }
  // Measured once, after fonts are in and entrance animations have run their two seconds.
  function inspectSoon() {
    var go = function () { setTimeout(function () { try { inspect(); } catch (error) { send({ visual: "faults", faults: [], width: 0, failed: String(error) }); } }, 2400); };
    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") document.fonts.ready.then(go, go);
    else go();
  }
  // The drawn pieces of the kit. A list marked v-cycle or v-hub gets its ring or its spokes
  // drawn above it, with a numbered marker for each item; the words stay in the list below.
  var HUES = ["--accent", "--accent-2", "--accent-3", "--accent-4", "--accent-5"];
  function el(name, attrs) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (var key in attrs) node.setAttribute(key, attrs[key]);
    return node;
  }
  function marker(svg, x, y, n) {
    svg.appendChild(el("circle", { cx: x, cy: y, r: 22, fill: "var(" + HUES[(n - 1) % 5] + ")", stroke: "var(--ink)", "stroke-width": 2 }));
    var label = el("text", { x: x, y: y, "font-size": 22 });
    label.textContent = String(n);
    svg.appendChild(label);
  }
  function arrowhead(svg, id) {
    var defs = el("defs", {});
    var head = el("marker", { id: id, viewBox: "0 0 10 10", refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" });
    head.appendChild(el("path", { d: "M0 0L10 5L0 10z", fill: "var(--ink)" }));
    defs.appendChild(head);
    svg.appendChild(defs);
  }
  var drawnCount = 0;
  function drawKit() {
    var lists = document.querySelectorAll(".v-cycle, .v-hub");
    for (var i = 0; i < lists.length; i++) {
      var list = lists[i];
      if (list.dataset.drawn) continue;
      list.dataset.drawn = "1";
      var n = Math.min(6, list.children.length);
      if (n < 2) continue;
      var hub = list.classList.contains("v-hub");
      var svg = el("svg", { viewBox: "0 0 340 190", "class": "v-drawn", role: "img", "aria-hidden": "true" });
      var id = "v-head-" + (drawnCount++);
      arrowhead(svg, id);
      var cx = 170, cy = 95, rx = hub ? 122 : 72, ry = 66, k, a, x, y;
      var points = [];
      for (k = 0; k < n; k++) {
        a = -Math.PI / 2 + (2 * Math.PI * k) / n + (hub && n % 2 === 0 ? Math.PI / n : 0);
        points.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a), a]);
      }
      if (hub) {
        for (k = 0; k < n; k++) {
          var dx = points[k][0] - cx, dy = points[k][1] - cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
          svg.appendChild(el("line", { x1: cx + (dx / d) * 24, y1: cy + (dy / d) * 24, x2: points[k][0] - (dx / d) * 22, y2: points[k][1] - (dy / d) * 22, stroke: "var(--ink)", "stroke-width": 2.2, "stroke-linecap": "round" }));
        }
        svg.appendChild(el("circle", { cx: cx, cy: cy, r: 24, fill: "var(--ink)" }));
      } else {
        var gap = 0.36;
        for (k = 0; k < n; k++) {
          var from = points[k][2] + gap, to = points[(k + 1) % n][2] - gap + (k === n - 1 ? 2 * Math.PI : 0);
          if (n === 2) to = from + Math.PI - 2 * gap;
          svg.appendChild(el("path", { d: "M" + (cx + rx * Math.cos(from)).toFixed(1) + " " + (cy + ry * Math.sin(from)).toFixed(1) + "A" + rx + " " + ry + " 0 0 1 " + (cx + rx * Math.cos(to)).toFixed(1) + " " + (cy + ry * Math.sin(to)).toFixed(1), fill: "none", stroke: "var(--ink)", "stroke-width": 2.2, "stroke-linecap": "round", "marker-end": "url(#" + id + ")" }));
        }
      }
      for (k = 0; k < n; k++) marker(svg, points[k][0].toFixed(1), points[k][1].toFixed(1), k + 1);
      list.parentNode.insertBefore(svg, list);
      var centre = list.getAttribute("data-centre");
      if (hub && centre) {
        var line = document.createElement("p");
        line.className = "v-centre";
        line.textContent = centre;
        list.parentNode.insertBefore(line, list);
      }
    }
    var cast = document.querySelectorAll(".v-cast > li");
    for (var c = 0; c < cast.length; c++) {
      if (cast[c].getAttribute("data-i")) continue;
      var name = ((cast[c].querySelector("b") || cast[c]).textContent || "").trim().split(/ +/);
      cast[c].setAttribute("data-i", ((name[0] || "").charAt(0) + (name.length > 1 ? name[name.length - 1].charAt(0) : "")).toUpperCase());
    }
  }
  window.addEventListener("load", inspectSoon);
  window.addEventListener("DOMContentLoaded", function () {
    try { drawKit(); } catch (error) { send({ visual: "error", message: String(error) }); }
    // .draw paths are measured so one rule can draw any of them in.
    document.querySelectorAll("svg .draw").forEach(function (node) { if (!node.getAttribute("pathLength")) node.setAttribute("pathLength", "1"); });
    measure();
    if (typeof ResizeObserver === "function") new ResizeObserver(measure).observe(document.getElementById("scene") || document.body);
    send({ visual: "ready" });
  });
  window.addEventListener("load", measure);
})();
`;

/** The whole document for one scene: the policy, the host's style and script, then the scene. */
export function sceneDocument(html: string, theme: VisualTheme = "light"): string {
  return [
    "<!doctype html>",
    `<html lang="en" data-theme="${theme === "dark" ? "dark" : "light"}">`,
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${VISUAL_CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${VISUAL_STYLE}</style>`,
    `<script>${HOST_SCRIPT}</script>`,
    "</head>",
    "<body>",
    `<main id="scene">${html}</main>`,
    "</body>",
    "</html>",
  ].join("\n");
}
