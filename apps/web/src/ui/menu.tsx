/**
 * Menu, MoreButton and ActionSheet: the one way anything "more" is offered.
 * On a phone it is a sheet that rises from the bottom (drag it down, press outside, or Escape to put it away).
 * On a wide screen it is a small popover by the button.
 *
 *   <MoreButton label="More for this book" title="The Polyester Prince" items={[
 *     { label: "Add to queue", icon: ListPlus, onSelect: queue },
 *     "-",
 *     { label: "Remove", icon: Trash2, onSelect: remove, destructive: true },
 *   ]} />
 *
 * MenuItem: { label, icon?, hint?, checked?, disabled?, destructive?, onSelect } or "-" for a rule between groups.
 *   checked  true or false draws a tick slot, for a choice among several.
 *   hint     a quiet second line.
 * Menu props: { items, title?, label, children (the trigger's content), className? (the trigger), align?: "start" | "end" }.
 * MoreButton props: { items, title?, label, className? }. It is Menu with the three dots as its trigger.
 * ActionSheet props: { open, onClose, title?, children }. The bare sheet, for a form or a list that is not a menu.
 *   It is a sheet on a phone and a centred dialog on a wide screen.
 * IconButton props: { label, onPress, children (an icon), pressed?, disabled?, className? }. A 44 px quiet round button.
 */
import { Check, Ellipsis, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "cn";

export interface MenuAction {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly hint?: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
  readonly onSelect: () => void;
}

export type MenuItem = MenuAction | "-";

export function IconButton({
  label,
  onPress,
  children,
  pressed,
  disabled,
  className,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
  readonly pressed?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      className={cn("grid size-11 shrink-0 place-items-center rounded-2xl text-foreground/75 active:bg-foreground/12 disabled:opacity-40 [&_svg]:size-[1.375rem] [&_svg]:stroke-[2.5] [@media(hover:hover)]:hover:bg-foreground/8 [@media(hover:hover)]:hover:text-foreground", pressed && "text-pen-ink", className)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

export function ActionSheet({ open, onClose, title, eyebrow, children }: { readonly open: boolean; readonly onClose: () => void; readonly title?: string; readonly eyebrow?: string; readonly children: ReactNode }) {
  const phone = useIsMobile();
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ readonly from: number; by: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    sheet.current?.querySelector<HTMLElement>("button:not([disabled]), input, [href]")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("keydown", onKey, true);
      before?.focus({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 motion-safe:animate-[fade-in_140ms_ease-out] md:items-center" onClick={onClose}>
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? "More"}
        className={cn(
          "flex max-h-[85svh] w-full flex-col overflow-hidden bg-popover text-popover-foreground shadow-2xl",
          phone ? "rounded-t-[1.75rem] border-x-2 border-t-2 border-line pb-[env(safe-area-inset-bottom)] motion-safe:animate-[sheet-up_200ms_cubic-bezier(0.2,0.8,0.2,1)]" : "max-w-md rounded-3xl border-2 border-line",
        )}
        onClick={(event) => event.stopPropagation()}
      >
        {phone ? (
          <div
            className="grid h-6 shrink-0 cursor-grab touch-none place-items-center"
            onPointerDown={(event) => {
              drag.current = { from: event.clientY, by: 0 };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!drag.current || !sheet.current) return;
              drag.current.by = Math.max(0, event.clientY - drag.current.from);
              sheet.current.style.transform = `translateY(${drag.current.by}px)`;
            }}
            onPointerUp={() => {
              const moved = drag.current?.by ?? 0;
              drag.current = null;
              if (moved > 70) onClose();
              else if (sheet.current) sheet.current.style.transform = "";
            }}
          >
            <span className="h-1.5 w-10 rounded-full bg-line" />
          </div>
        ) : null}
        {title ? (
          <div className={cn("flex items-center gap-2 pr-2 pb-2 pl-5", phone ? "pt-1" : "pt-4")}>
            <div className="min-w-0 flex-1">
              {eyebrow ? <p className="t-eyebrow text-muted-foreground">{eyebrow}</p> : null}
              <p className="truncate text-base font-extrabold">{title}</p>
            </div>
            {/* Every sheet closes the same three ways: drag the grabber, press outside, or this. */}
            <button type="button" data-ui="sheet-close" aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-muted [@media(hover:hover)]:hover:bg-muted" onClick={onClose}>
              <X className="size-5" strokeWidth={2.75} />
            </button>
          </div>
        ) : null}
        <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

function Items({ items, onDone, roomy }: { readonly items: readonly MenuItem[]; readonly onDone: () => void; readonly roomy: boolean }) {
  const ticks = items.some((item) => item !== "-" && item.checked !== undefined);
  return (
    <div role="menu" className={cn("flex flex-col", roomy ? "px-2 pb-3" : "p-1")}>
      {items.map((item, index) =>
        item === "-" ? (
          <div key={`rule-${index}`} role="separator" className="mx-3 my-1.5 border-t-2 border-line" />
        ) : (
          <button
            key={item.label}
            type="button"
            role={item.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={item.checked}
            disabled={item.disabled}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl text-left font-bold disabled:opacity-40 [@media(hover:hover)]:hover:bg-muted",
              roomy ? "min-h-12 px-3 py-2 text-[0.9375rem]" : "min-h-9 px-2.5 py-1.5 text-sm",
              item.destructive ? "text-destructive" : "text-foreground",
            )}
            onClick={() => {
              onDone();
              item.onSelect();
            }}
          >
            {ticks ? <Check className={cn("size-4 shrink-0 text-pen-ink", item.checked ? "opacity-100" : "opacity-0")} /> : null}
            {item.icon ? <item.icon className={cn("shrink-0 opacity-70", roomy ? "size-5" : "size-4")} strokeWidth={2.25} /> : null}
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{item.label}</span>
              {item.hint ? <span className="truncate text-xs text-muted-foreground">{item.hint}</span> : null}
            </span>
          </button>
        ),
      )}
    </div>
  );
}

export function Menu({
  items,
  title,
  eyebrow,
  label,
  children,
  className,
  align = "end",
}: {
  readonly items: readonly MenuItem[];
  readonly title?: string;
  /** One short word above the title for what the thing is ("Story", "Post"). */
  readonly eyebrow?: string;
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly align?: "start" | "end";
}) {
  const phone = useIsMobile();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ readonly left: number; readonly top: number } | null>(null);
  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    if (!open || phone) return;
    const button = trigger.current?.getBoundingClientRect();
    const box = popup.current?.getBoundingClientRect();
    if (!button || !box) return;
    const left = align === "end" ? button.right - box.width : button.left;
    const below = button.bottom + 6;
    const top = below + box.height > window.innerHeight - 8 ? Math.max(8, button.top - box.height - 6) : below;
    setAt({ left: Math.min(Math.max(8, left), window.innerWidth - box.width - 8), top });
  }, [open, phone, align, items.length]);

  useEffect(() => {
    if (!open || phone) return;
    const onPointer = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (popup.current?.contains(event.target) || trigger.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    // A page still settling from the press that opened the menu must not close it again.
    const since = performance.now();
    const away = () => {
      if (performance.now() - since > 250) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", away);
    window.addEventListener("scroll", away, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", away);
      window.removeEventListener("scroll", away, true);
    };
  }, [open, phone]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={className}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setAt(null);
          setOpen((current) => !current);
        }}
      >
        {children}
      </button>
      {phone ? (
        <ActionSheet open={open} onClose={close} {...(title ? { title } : {})} {...(eyebrow ? { eyebrow } : {})}>
          <Items items={items} onDone={close} roomy />
        </ActionSheet>
      ) : open ? (
        createPortal(
          <div
            ref={popup}
            className={cn("fixed z-[80] max-w-72 min-w-48 rounded-2xl border-2 border-line bg-popover text-popover-foreground shadow-[0_4px_0_var(--line)]", at ? "opacity-100" : "opacity-0")}
            style={{ left: at?.left ?? 0, top: at?.top ?? 0 }}
            onClick={(event) => event.stopPropagation()}
          >
            <Items items={items} onDone={close} roomy={false} />
          </div>,
          document.body,
        )
      ) : null}
    </>
  );
}

export function MoreButton({ items, title, eyebrow, label, className }: { readonly items: readonly MenuItem[]; readonly title?: string; readonly eyebrow?: string; readonly label: string; readonly className?: string }) {
  if (items.length === 0) return null;
  return (
    <Menu
      items={items}
      label={label}
      {...(title ? { title } : {})}
      {...(eyebrow ? { eyebrow } : {})}
      className={cn("grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-foreground/12 [@media(hover:hover)]:hover:bg-foreground/8 [@media(hover:hover)]:hover:text-foreground", className)}
    >
      <Ellipsis className="size-6" strokeWidth={2.25} />
    </Menu>
  );
}
