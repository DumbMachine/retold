/**
 * Cast: the agents, as soft felt characters. One appears only where AI is at work for the reader: the Agent
 * page, the slips under its replies, a work being prepared, and the notice when the model is away. A feed, a
 * post or a book never gets one; those keep their own icons and covers.
 *
 *   <Agent who="scout" size={32} />
 *   <Agent who="cutter" mood="working" size={40} />
 *   <Agent who="reader" mood="asleep" size={36} />
 *
 * who    editor (a cloud in a beret, the one you talk to), reader (a frog in headphones, the voice), cutter (a
 *        triangle in round glasses, finds the stories in a book), teller (a heart in sunglasses, retells them),
 *        quizzer (a pebble in a mortarboard, writes the questions), scout (a dot with an antenna, finds feeds).
 * mood   idle (blinks now and then), working (looks side to side), asleep (the model is away; a z floats up),
 *        happy (done), worried (needs a look).
 * size   CSS px, square. Default 32.
 *
 * Each is one shape in a Stages colour with felt texture and the same echo as the R behind it.
 */
import { useId } from "react";

import { cn } from "cn";

export type AgentName = "editor" | "reader" | "cutter" | "teller" | "quizzer" | "scout";
export type AgentMood = "idle" | "working" | "asleep" | "happy" | "worried";

export const AGENT_LABEL: Record<AgentName, string> = { editor: "Editor", reader: "Reader", cutter: "Cutter", teller: "Teller", quizzer: "Quizzer", scout: "Scout" };

const INK = "#25233a";

const BODY: Record<AgentName, { readonly shape: string; readonly colour: string; readonly eyes: readonly [number, number][] }> = {
  editor: { colour: "#b7a6dc", eyes: [[51, 82], [75, 82]], shape: '<circle cx="36" cy="82" r="27"/><circle cx="64" cy="64" r="31"/><circle cx="93" cy="84" r="24"/><circle cx="60" cy="100" r="30"/><rect x="10" y="88" width="107" height="40" rx="6"/>' },
  reader: { colour: "#f0a531", eyes: [[35, 57], [85, 57]], shape: '<ellipse cx="60" cy="100" rx="49" ry="42"/><circle cx="35" cy="58" r="18"/><circle cx="85" cy="58" r="18"/><rect x="11" y="100" width="98" height="28"/>' },
  cutter: { colour: "#f2a9a0", eyes: [[49, 86], [71, 86]], shape: '<path d="M60 22c7 0 11 4 15 12l34 74c4 9 0 16-10 16H21c-10 0-14-7-10-16l34-74c4-8 8-12 15-12z"/>' },
  teller: { colour: "#8fc4a8", eyes: [[44, 68], [76, 68]], shape: '<path d="M60 124C28 104 10 86 10 63c0-17 12-29 27-29 11 0 18 6 23 14 5-8 12-14 23-14 15 0 27 12 27 29 0 23-18 41-50 61z"/>' },
  quizzer: { colour: "#7f9ff0", eyes: [[48, 84], [72, 84]], shape: '<rect x="17" y="44" width="86" height="90" rx="36"/>' },
  scout: { colour: "#fbe6a8", eyes: [[50, 80], [70, 80]], shape: '<circle cx="60" cy="82" r="38"/><rect x="22" y="84" width="76" height="44"/>' },
};

function accessory(who: AgentName): string {
  switch (who) {
    case "editor":
      return `<ellipse cx="58" cy="35" rx="35" ry="13" fill="${INK}" transform="rotate(-9 58 35)"/><circle cx="52" cy="20" r="6" fill="${INK}"/>`;
    case "reader":
      return `<path d="M14 68C12 22 108 22 106 68" fill="none" stroke="${INK}" stroke-width="6"/><rect x="6" y="60" width="15" height="28" rx="7" fill="${INK}"/><rect x="99" y="60" width="15" height="28" rx="7" fill="${INK}"/>`;
    case "cutter":
      return `<circle cx="49" cy="86" r="11.5" fill="none" stroke="${INK}" stroke-width="3.6"/><circle cx="71" cy="86" r="11.5" fill="none" stroke="${INK}" stroke-width="3.6"/><path d="M57.5 84q2.5-3 5 0M37.5 85l-9-2M82.5 85l9-2" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/>`;
    case "teller":
      return `<circle cx="44" cy="68" r="12.5" fill="${INK}"/><circle cx="76" cy="68" r="12.5" fill="${INK}"/><path d="M56 66q4-4 8 0M31.5 66l-15-3M88.5 66l15-3" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/><circle cx="40" cy="64" r="3" fill="#fff" opacity=".35"/><circle cx="72" cy="64" r="3" fill="#fff" opacity=".35"/>`;
    case "quizzer":
      return `<rect x="38" y="36" width="44" height="14" rx="3" fill="${INK}"/><path d="M18 38l42-17 42 17-42 17z" fill="${INK}"/><path d="M60 38l33 5v18" fill="none" stroke="#f0a531" stroke-width="2.6" stroke-linecap="round"/><circle cx="93" cy="63" r="4" fill="#f0a531"/>`;
    case "scout":
      return `<path d="M64 46l10-28" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><circle cx="75" cy="15" r="7" fill="#f0a531"/><path d="M86 8q6 7 0 14M93 3q10 12 0 24" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
  }
}

function eyes(who: AgentName, mood: AgentMood): string {
  const [[x1, y1], [x2, y2]] = BODY[who].eyes;
  let out = "";
  for (const [x, y] of [[x1, y1], [x2, y2]] as const) {
    if (mood === "asleep") out += `<path d="M${x - 9} ${y}q9 9 18 0" fill="none" stroke="${INK}" stroke-width="5.5" stroke-linecap="round"/>`;
    else if (mood === "happy") out += `<path d="M${x - 6} ${y + 3}q6-9 12 0" fill="none" stroke="${INK}" stroke-width="3.4" stroke-linecap="round"/>`;
    else if (who === "reader") out += `<circle cx="${x}" cy="${y}" r="12.5" fill="#fff"/><circle class="cast-pupil" cx="${x + 1}" cy="${y + 1}" r="6.5" fill="#111"/><circle cx="${x + 3}" cy="${y - 1.5}" r="1.8" fill="#fff"/>`;
    else if (who === "cutter" && mood === "idle") out += `<path d="M${x - 5} ${y - 1}q5 5 10 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
    else if (who === "teller") out += "";
    else out += `<ellipse class="cast-pupil" cx="${x}" cy="${y}" rx="4.2" ry="6.2" fill="${INK}"/>`;
  }
  if (mood === "worried") out += `<path d="M${x1 - 7} ${y1 - 12}l11 3M${x2 + 7} ${y2 - 12}l-11 3" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
  if (mood === "happy") out += `<path d="M${(x1 + x2) / 2 - 7} ${y1 + 13}q7 7 14 0" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linecap="round"/>`;
  return `<g class="cast-eyes">${out}</g>`;
}

export function Agent({ who, mood = "idle", size = 32, className }: { readonly who: AgentName; readonly mood?: AgentMood; readonly size?: number; readonly className?: string }) {
  const id = useId().replace(/:/g, "");
  const body = BODY[who];
  const markup =
    `<defs><filter id="${id}f" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="4.5" xChannelSelector="R" yChannelSelector="G" result="d"/><feTurbulence type="fractalNoise" baseFrequency="2.4" numOctaves="1" seed="9" result="t"/><feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .5 -.12" result="ta"/><feComposite in="ta" in2="d" operator="in" result="tin"/><feBlend in="tin" in2="d" mode="multiply"/></filter>` +
    `<radialGradient id="${id}v" gradientUnits="userSpaceOnUse" cx="44" cy="46" r="96"><stop offset="0" stop-color="#fff" stop-opacity=".4"/><stop offset=".42" stop-color="#fff" stop-opacity="0"/><stop offset=".78" stop-color="#000" stop-opacity=".07"/><stop offset="1" stop-color="#000" stop-opacity=".34"/></radialGradient>` +
    `<clipPath id="${id}c">${body.shape}</clipPath></defs>` +
    `<g fill="var(--echo)" transform="translate(7 5)" opacity=".9">${body.shape}</g>` +
    `<g fill="${body.colour}" filter="url(#${id}f)">${body.shape}</g>` +
    `<rect width="120" height="130" fill="url(#${id}v)" clip-path="url(#${id}c)"/>` +
    eyes(who, mood) +
    accessory(who) +
    // Asleep: lids shut, a small open mouth, and two Zs big enough to read at the size of a line of text.
    (mood === "asleep"
      ? `<ellipse cx="${(body.eyes[0][0] + body.eyes[1][0]) / 2}" cy="${body.eyes[0][1] + 22}" rx="5" ry="6" fill="${INK}"/>` +
        `<g class="cast-z" fill="var(--foreground)" font-family="inherit" font-weight="900"><text x="88" y="34" font-size="44">Z</text><text x="116" y="4" font-size="28" opacity=".7">z</text></g>`
      : "");
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-label={`${AGENT_LABEL[who]}${mood === "asleep" ? ", waiting for the model" : mood === "working" ? ", working" : ""}`}
      data-ui="agent"
      className={cn("shrink-0 overflow-visible", `cast-${mood}`, className)}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
