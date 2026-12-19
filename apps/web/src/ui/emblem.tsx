/**
 * Emblem: the brand's small illustrated marks, used where a plain line icon would be flat.
 *
 *   <Emblem kind="calendar" day={18} month="Dec" size={56} />
 *   <Emblem kind="clock" size={16} />
 *
 * kind   "calendar" (an issue's day: a card with the month on a saffron band, the day under it, and its echo behind),
 *        "clock" (time left), "retold" (a pen with a spark), "original" (an open book), "stories" (a stack of pages).
 * size   CSS px, square. Default 24.
 *
 * Every mark is drawn the same way: a body in a soft tone, a heavier line, one saffron accent, and the echo
 * behind it, as the R has. Colours are the theme's variables, so dark mode needs nothing extra.
 */
import { useId } from "react";

import { cn } from "cn";

export type EmblemKind = "calendar" | "clock" | "retold" | "original" | "stories";

export interface EmblemProps {
  readonly kind: EmblemKind;
  readonly size?: number;
  readonly day?: number | string;
  readonly month?: string;
  readonly className?: string;
}

const INK = "var(--foreground)";
const LINE = "var(--line)";
const PEN = "var(--pen)";
const LIP = "var(--pen-lip)";
const SOFT = "var(--pen-soft)";

export function Emblem({ kind, size = 24, day, month, className }: EmblemProps) {
  if (kind === "calendar") return <Calendar size={size} day={day} month={month} className={className} />;
  const stroke = { fill: "none", stroke: INK, strokeWidth: 2.25, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" width={size} height={size} className={cn("shrink-0", className)}>
      {kind === "clock" ? (
        <>
          <circle cx="16" cy="18" r="11" fill={LIP} opacity="0.35" />
          <circle cx="16" cy="16.5" r="11" fill={SOFT} stroke={PEN} strokeWidth="2.5" />
          <path d="M12.5 3.5h7" {...stroke} stroke={PEN} />
          <path d="M16 9.5v7l4.5 2.5" {...stroke} />
        </>
      ) : kind === "retold" ? (
        <>
          <path d="M5 27l1.5-6.5L20 7l5 5L11.5 25.5z" fill={SOFT} stroke={PEN} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M18 9l5 5" {...stroke} stroke={PEN} />
          <path d="M26 3v6M23 6h6" {...stroke} stroke={LIP} strokeWidth={2} />
        </>
      ) : kind === "original" ? (
        <>
          <path d="M3 8c4-1.5 9-1.5 13 1.5v17c-4-3-9-3-13-1.5z" fill={SOFT} stroke={INK} strokeWidth="2.25" strokeLinejoin="round" />
          <path d="M29 8c-4-1.5-9-1.5-13 1.5v17c4-3 9-3 13-1.5z" fill="var(--card)" stroke={INK} strokeWidth="2.25" strokeLinejoin="round" />
          <path d="M16 9.5v17" stroke={PEN} strokeWidth="2.25" />
        </>
      ) : (
        <>
          <rect x="7" y="8" width="20" height="20" rx="4" fill={LINE} />
          <rect x="4" y="4" width="20" height="20" rx="4" fill={SOFT} stroke={PEN} strokeWidth="2.5" />
          <path d="M9 11h10M9 16h7" {...stroke} stroke={PEN} />
        </>
      )}
    </svg>
  );
}

/**
 * A page torn from a desk calendar: a card on its lip, the month on a green band that is part of the
 * card (its edge turns the band's darker green), and the day large under it. One drawing at every size,
 * so it stays crisp; below 40 px the band carries no month, since it could not be read.
 */
function Calendar({ size, day, month, className }: { readonly size: number; readonly day: number | string | undefined; readonly month: string | undefined; readonly className: string | undefined }) {
  const id = useId().replace(/:/g, "");
  const named = size >= 40 && Boolean(month);
  const band = named ? 21 : 16;
  const text = String(day ?? "");
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" width={size} height={size} className={cn("shrink-0 overflow-visible select-none", className)}>
      <defs>
        <clipPath id={`${id}-card`}><rect x="2" y="2" width="60" height="57" rx="13" /></clipPath>
        <clipPath id={`${id}-top`}><rect x="0" y="0" width="64" height={band + 1} /></clipPath>
        <clipPath id={`${id}-foot`}><rect x="0" y={band + 1} width="64" height={64 - band} /></clipPath>
      </defs>
      {/* The echo: the same card, behind, down and to the right. */}
      <rect x="5" y="4.5" width="60" height="57" rx="13" fill={LIP} />
      <rect x="2" y="2" width="60" height="57" rx="13" fill="var(--card)" />
      <g clipPath={`url(#${id}-card)`}>
        <rect x="0" y="0" width="64" height={band} fill={PEN} />
      </g>
      <rect x="2" y="2" width="60" height="57" rx="13" fill="none" stroke={PEN} strokeWidth="2" clipPath={`url(#${id}-top)`} />
      <rect x="2" y="2" width="60" height="57" rx="13" fill="none" stroke={LINE} strokeWidth="2" clipPath={`url(#${id}-foot)`} />
      {named ? (
        <text x="32" y={band / 2 + 0.5} textAnchor="middle" dominantBaseline="central" fill="var(--on-pen)" style={{ font: "700 11px var(--font-sans, inherit)", letterSpacing: "0.12em" }}>
          {month?.slice(0, 3).toUpperCase()}
        </text>
      ) : null}
      <text x="32" y={band + (59 - band) / 2 + 1} textAnchor="middle" dominantBaseline="central" fill={INK} style={{ font: `800 ${text.length > 1 ? 27 : 30}px var(--font-heading, inherit)`, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>
        {text}
      </text>
    </svg>
  );
}
