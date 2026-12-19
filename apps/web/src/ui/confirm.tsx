/**
 * ConfirmSheet: the one way the app asks before something that cannot be put back by a press.
 *   <ConfirmSheet open={asking} title="Unfollow Stratechery?" text="…" confirm="Unfollow" destructive onConfirm={…} onClose={…} />
 * Props: open, title, text?, confirm (the word on the button), destructive?, busy?, onConfirm, onClose.
 */
import { ActionSheet } from "./menu";
import { cn } from "cn";

export function ConfirmSheet({
  open,
  title,
  text,
  confirm,
  destructive,
  busy,
  onConfirm,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly text?: string;
  readonly confirm: string;
  readonly destructive?: boolean;
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  return (
    <ActionSheet open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-4 px-5 pb-5">
        {text ? <p className="text-[0.9375rem] font-semibold text-muted-foreground">{text}</p> : null}
        <div className="flex gap-2">
          <button type="button" className="btn btn-line lip h-12 flex-1" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={busy} className={cn("btn lip h-12 flex-1 disabled:opacity-50", destructive ? "bg-destructive text-white [--lip-colour:color-mix(in_oklch,var(--destructive)_70%,black)]" : "btn-pen")} onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </div>
    </ActionSheet>
  );
}
