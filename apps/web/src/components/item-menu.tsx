import type { ReactNode } from "react";

import { ContextMenu, ContextMenuContent, ContextMenuLinkItem, ContextMenuTrigger } from "@/components/ui/context-menu";

export function ItemMenu({
  href,
  className,
  children,
}: {
  readonly href?: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  if (!href) return <div className={className}>{children}</div>;
  return (
    <ContextMenu>
      <ContextMenuTrigger className={className}>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuLinkItem href={href} target="_blank" rel="noreferrer" closeOnClick>
          Open
        </ContextMenuLinkItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
