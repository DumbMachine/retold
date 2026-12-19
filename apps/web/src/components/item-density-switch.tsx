import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export const itemDensities = ["minimal", "brief", "cards", "roomy"] as const;

export type ItemDensity = (typeof itemDensities)[number];

const options: readonly { readonly value: ItemDensity; readonly label: string }[] = [
  { value: "minimal", label: "Titles only" },
  { value: "brief", label: "One line" },
  { value: "cards", label: "One-line cards" },
  { value: "roomy", label: "Two-line cards" },
];

export function ItemDensitySwitch({
  density,
  onDensity,
}: {
  density: ItemDensity;
  onDensity: (density: ItemDensity) => void;
}) {
  return (
    <ToggleGroup
      aria-label="Item detail"
      spacing={0}
      value={[density]}
      onValueChange={(next) => {
        const picked = next.find(isItemDensity);
        if (picked) onDensity(picked);
      }}
      className="h-9 shrink-0 items-stretch gap-0 rounded-xl bg-muted p-1"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          aria-label={option.label}
          className="peer relative h-7 w-9 rounded-lg border-0 bg-transparent px-0 text-foreground shadow-none hover:bg-transparent! hover:text-foreground before:absolute before:top-1 before:bottom-1 before:left-0 before:w-px before:bg-foreground/15 first:before:hidden aria-pressed:bg-foreground/10! aria-pressed:text-foreground aria-pressed:shadow-sm aria-pressed:before:bg-transparent peer-aria-pressed:before:bg-transparent"
        >
          <DensityMark density={option.value} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function initialItemDensity(): ItemDensity {
  const stored = localStorage.getItem("hello-item-density");
  if (stored && isItemDensity(stored)) return stored;
  return "minimal";
}

function isItemDensity(value: string): value is ItemDensity {
  return itemDensities.some((density) => density === value);
}

function DensityMark({ density }: { density: ItemDensity }) {
  return (
    <svg viewBox="0 0 18 14" className="size-4" aria-hidden="true">
      {barsFor(density).map((bar) => (
        <rect key={`${bar.x}-${bar.y}`} x={bar.x} y={bar.y} width={bar.w} height="1.35" rx="0.45" fill="currentColor" />
      ))}
    </svg>
  );
}

function barsFor(density: ItemDensity): readonly { readonly x: number; readonly y: number; readonly w: number }[] {
  switch (density) {
    case "minimal":
      return [
        { x: 3, y: 2.1, w: 12 },
        { x: 3, y: 6.3, w: 12 },
        { x: 3, y: 10.5, w: 12 },
      ];
    case "brief":
      return [
        { x: 2, y: 2.1, w: 14 },
        { x: 2, y: 6.3, w: 9 },
        { x: 2, y: 10.5, w: 14 },
      ];
    case "cards":
      return [
        { x: 2, y: 1.1, w: 14 },
        { x: 2, y: 4.5, w: 14 },
        { x: 2, y: 7.9, w: 11 },
        { x: 2, y: 11.3, w: 8 },
      ];
    case "roomy":
      return [
        { x: 1, y: 0.6, w: 16 },
        { x: 1, y: 4.2, w: 16 },
        { x: 1, y: 7.8, w: 13 },
        { x: 1, y: 11.4, w: 9 },
      ];
    default: {
      const unreachable: never = density;
      return unreachable;
    }
  }
}
