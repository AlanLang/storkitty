import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface MenuItem {
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
  variant?: "default" | "destructive";
  onClick: () => void;
}

interface MenuSeparator {
  type: "separator";
}

export interface MenuListProps {
  type: "context" | "dropdown";
  items: (MenuItem | MenuSeparator)[];
  children: React.ReactNode;
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  className?: string;
}

function isSeparator(item: MenuItem | MenuSeparator): item is MenuSeparator {
  return "type" in item && item.type === "separator";
}

export function MenuList({
  type,
  items,
  children,
  className,
  onClick,
  onDoubleClick,
}: MenuListProps) {
  if (type === "context") {
    return (
      <ContextMenu>
        <ContextMenuTrigger
          asChild
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          className={className}
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          {items.map((item, index) => {
            if (isSeparator(item)) {
              return <ContextMenuSeparator key={index} />;
            }
            return (
              <ContextMenuItem
                key={item.label}
                variant={item.variant}
                onClick={(e) => {
                  e.stopPropagation();
                  item.onClick();
                }}
              >
                {item.icon}
                {item.label}
                {item.shortcut && <ContextMenuShortcut>{item.shortcut}</ContextMenuShortcut>}
              </ContextMenuItem>
            );
          })}
        </ContextMenuContent>
      </ContextMenu>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {items.map((item, index) => {
          if (isSeparator(item)) {
            return <DropdownMenuSeparator key={index} />;
          }
          return (
            <DropdownMenuItem
              key={item.label}
              variant={item.variant}
              onClick={(e) => {
                e.stopPropagation();
                item.onClick();
              }}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
