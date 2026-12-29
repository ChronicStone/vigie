import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ReactNode } from "react";
import { Icon } from "./icon.tsx";
import { Hidden } from "./kit.tsx";
import css from "./switch.module.css";

type Props = { /** Its words stand beside it already, as the name of a line. */ hideLabel?: boolean; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; children: ReactNode };

/** Something that is on or off, at once: a rule, a channel. Its words are pressed too. */
export function Switch({ on, hideLabel, onChange, disabled, children }: Props) {
  return (
    <label className={css.line} data-off={disabled || undefined}>
      <BaseSwitch.Root className={css.track} checked={on} onCheckedChange={onChange} disabled={disabled}><BaseSwitch.Thumb className={css.thumb} /></BaseSwitch.Root>
      {hideLabel ? <Hidden>{children}</Hidden> : <span>{children}</span>}
    </label>
  );
}

/** One of several that can be on together, or something to agree to before a save. */
export function Checkbox({ on, onChange, disabled, fixed, children }: Omit<Props, "hideLabel"> & { /** It says what is, and is not changed here. What stands beside it says why. */ fixed?: boolean }) {
  return (
    <label className={css.line} data-off={disabled || undefined} data-fixed={fixed || undefined}>
      <BaseCheckbox.Root className={css.box} checked={on} onCheckedChange={onChange} disabled={disabled} readOnly={fixed}><BaseCheckbox.Indicator className={css.tick}><Icon name="check" size={12} /></BaseCheckbox.Indicator></BaseCheckbox.Root>
      <span>{children}</span>
    </label>
  );
}
