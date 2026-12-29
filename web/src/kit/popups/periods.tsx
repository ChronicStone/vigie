import { Menu } from "@base-ui/react/menu";
import type { ReactElement } from "react";
import { Icon } from "../icon.tsx";
import { useLayer } from "../kit.tsx";
import list from "../list.module.css";
import css from "../segmented.module.css";
import { EDGES, endsInARow } from "./room.ts";

/** The periods behind the arrow of `Range`. `usual`: only listed where the row has no room for it. */
export function Periods<Value extends string>({ trigger, periods, value, pressed, onChange }: { trigger: ReactElement; periods: readonly { value: Value; name: string; usual: boolean }[]; value: Value | null; pressed?: boolean; onChange: (value: Value) => void }) {
  const layer = useLayer();
  return (
    <Menu.Root defaultOpen={pressed}>
      <Menu.Trigger render={trigger} />
      <Menu.Portal container={layer}>
        <Menu.Positioner className={list.place} align="end" sideOffset={8} collisionPadding={EDGES}>
          <Menu.Popup ref={endsInARow} className={list.list} data-keys-stay-here="">
            {periods.map((period) => (
              <Menu.Item key={period.value} className={`${list.item} ${period.usual ? css.usual : ""}`} onClick={() => onChange(period.value)}>
                <span className={list.name}>{period.name}</span>
                {period.value === value && <span className={list.tick}><Icon name="check" size={15} /></span>}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
