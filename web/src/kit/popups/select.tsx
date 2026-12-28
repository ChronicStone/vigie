import { Select as Base } from "@base-ui/react/select";
import { Button } from "../button.tsx";
import { Icon, type IconName } from "../icon.tsx";
import { Read } from "../ident.tsx";
import { useLayer } from "../kit.tsx";
import { Labelled, type Labelling } from "../labelled.tsx";
import css from "../list.module.css";
import { EDGES, endsInARow } from "./room.ts";

export type Option<Value extends string> = { value: Value; label: string; icon?: IconName; disabled?: boolean };

/** One choice in a list too long to lay out. Up to five short choices, use Segmented. */
export function Select<Value extends string>({ options, value, onChange, disabled, pressed, quiet, ...labelling }: Labelling & { options: readonly Option<Value>[]; value: Value; onChange: (value: Value) => void; disabled?: boolean; /** In a table: words and a caret, the box only under the pointer. */ quiet?: boolean; /** It was pressed before this list was there. */ pressed?: boolean }) {
  const layer = useLayer();
  return (
    <Labelled {...labelling} disabled={disabled}>
      <Base.Root defaultOpen={pressed} items={options} value={value} onValueChange={(next) => next !== null && onChange(next)} disabled={disabled}>
        <Base.Trigger nativeButton render={<Button caret kind={quiet ? "quiet" : undefined} />}>
          <Base.Value>{(chosen: Value) => <Read>{options.find((option) => option.value === chosen)?.label ?? ""}</Read>}</Base.Value>
        </Base.Trigger>
        <Base.Portal container={layer}>
          <Base.Positioner className={css.place} sideOffset={6} collisionPadding={EDGES} alignItemWithTrigger={false}>
            <Base.Popup ref={endsInARow} className={css.list} data-keys-stay-here="">
              <Base.List>
                {options.map((option) => (
                  <Base.Item key={option.value} value={option.value} disabled={option.disabled} className={css.item}>
                    <span className={css.icon}>{option.icon && <Icon name={option.icon} size={15} />}</span>
                    <Base.ItemText className={css.name}><Read>{option.label}</Read></Base.ItemText>
                    {option.value === value && <span className={css.tick}><Icon name="check" size={15} /></span>}
                  </Base.Item>
                ))}
              </Base.List>
            </Base.Popup>
          </Base.Positioner>
        </Base.Portal>
      </Base.Root>
    </Labelled>
  );
}
