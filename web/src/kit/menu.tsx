import { useRender } from "@base-ui/react/use-render";
import type { ComponentProps } from "react";
import { usePopups, useWhenPressed } from "./later.ts";
import type * as Popups from "./popups/menu.tsx";

/** What you can do with one thing. The trigger is a Button or an IconButton; the children are MenuItems. */
export function Menu(menu: Omit<ComponentProps<typeof Popups.Menu>, "pressed">) {
  const [parts, press] = useWhenPressed();
  const trigger = useRender({ render: menu.trigger, props: { "aria-haspopup": "menu", "aria-expanded": false, ...press }, enabled: !parts });
  return parts ? <parts.Menu {...menu} pressed /> : trigger;
}

export function MenuItem(item: ComponentProps<typeof Popups.MenuItem>) {
  const parts = usePopups();
  return parts && <parts.MenuItem {...item} />;
}

/** One choice among several. The one that is on carries the tick. */
export function MenuChoice<Value extends string>(choice: Parameters<typeof Popups.MenuChoice<Value>>[0]) {
  const parts = usePopups();
  return parts && <parts.MenuChoice {...choice} />;
}

/** Several can be on at once, so the menu stays open. */
export function MenuCheck(check: ComponentProps<typeof Popups.MenuCheck>) {
  const parts = usePopups();
  return parts && <parts.MenuCheck {...check} />;
}

export function MenuLine() {
  const parts = usePopups();
  return parts && <parts.MenuLine />;
}
