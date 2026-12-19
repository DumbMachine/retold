/**
 * Mark: the Echo R, the brand. A heavy saffron R with the same R behind it, down and to the right: the original
 * and its retelling. The echo is night blue by day and lavender at night (--echo).
 *
 *   <Mark size={28} />            the R alone
 *   <Mark size={28} wordmark />   the R and "retold" beside it, plain
 *   <Mark size={64} breathe />    the echo drifts while something plays
 *
 * Under 21 px the echo moves in from 5, 3 to 3, 2 on the 64 grid so the letter stays sharp.
 */
import { cn } from "cn";

const R_BODY = "M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z";
const R_COUNTER = "M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z";
const R_PATH = `${R_BODY} ${R_COUNTER}`;

export interface MarkProps {
  readonly size?: number;
  readonly wordmark?: boolean;
  readonly breathe?: boolean;
  readonly className?: string;
}

export function Mark({ size = 28, wordmark = false, breathe = false, className }: MarkProps) {
  const small = size <= 20;
  const glyph = (
    <svg viewBox="-2 0 68 64" width={size} height={size} aria-hidden="true" className="shrink-0 overflow-visible" data-ui="mark">
      <path d={R_PATH} fillRule="evenodd" fill="var(--echo)" className={cn(breathe && "mark-breathe")} transform={small ? "translate(3 2)" : "translate(5 3)"} />
      <path d={R_PATH} fillRule="evenodd" fill="var(--pen)" />
    </svg>
  );
  if (!wordmark) return <span className={cn("inline-flex", className)} role="img" aria-label="Retold">{glyph}</span>;
  return (
    <span className={cn("inline-flex items-center gap-[0.3em] font-heading font-extrabold tracking-[-0.045em] text-foreground", className)} role="img" aria-label="Retold">
      {glyph}
      <span aria-hidden="true">retold</span>
    </span>
  );
}
