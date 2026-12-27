import { Tooltip as Base } from "@base-ui/react/tooltip";
import type { ReactNode } from "react";
import { nameIn } from "../ident.tsx";
import { Kbd } from "../kbd.tsx";
import { useLayer } from "../kit.tsx";
import css from "../tooltip.module.css";

/** The words of a tooltip, over what they name. */
export function Tooltip({ over, shortcut, children }: { over: HTMLElement; shortcut?: string; children: ReactNode }) {
  const layer = useLayer();
  return (
    <Base.Root open>
      <Base.Portal container={layer}>
        <Base.Positioner anchor={over} className={css.place} sideOffset={8} collisionPadding={8}>
          <Base.Popup className={css.tip} data-key={shortcut ? "" : undefined}>
            {nameIn(children)}
            {shortcut && <Kbd keys={shortcut} />}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
