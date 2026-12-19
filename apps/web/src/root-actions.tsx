/**
 * The right-hand side of the top bar on the three first pages (Home, Library, Agent): the same actions in the
 * same order on each, so Add and Settings are always where they were. Search is the Library's alone.
 */
import { Plus, Search, X } from "lucide-react";

import { openAdd } from "@/add-sheet";
import { IconButton } from "@/ui";

export function RootActions({ search }: { readonly search?: { readonly on: boolean; readonly toggle: () => void; readonly label: string } }) {
  return (
    <>
      {search ? (
        <IconButton label={search.on ? "Close search" : search.label} pressed={search.on} onPress={search.toggle}>
          {search.on ? <X strokeWidth={1.75} /> : <Search strokeWidth={1.75} />}
        </IconButton>
      ) : null}
      <IconButton label="Add" onPress={() => openAdd()}>
        <Plus strokeWidth={1.75} />
      </IconButton>
    </>
  );
}
