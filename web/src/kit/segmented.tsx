import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useRef } from "react";
import { Hole, useCounts } from "./arrive.tsx";
import { Icon, type IconName } from "./icon.tsx";
import css from "./segmented.module.css";

/** Two to five short choices, one always on: a view, a filter. The arrow keys move the choice. */
export function Segmented<Value extends string>({ label, options, value, onChange, disabled }: { /** Said, not drawn. */ label: string; options: readonly { value: Value; label: string; /** How many it would show. */ count?: number; /** A small drawing says it, 26 by 15, and its label is only said. `line`: a stroke, not a shape. */ mark?: { path: string; line?: boolean }; /** Before its word. The one that is on is blue. */ icon?: IconName; /** It says nothing here. */ isOff?: boolean }[]; value: Value; onChange: (value: Value) => void; disabled?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const last = useCounts(track, label, options.map(({ count }) => count));
  return (
    <RadioGroup ref={track} className={css.track} data-marks={options.some(({ mark }) => mark) || undefined} data-signs={options.some(({ icon }) => icon) || undefined} aria-label={label} value={value} onValueChange={onChange} disabled={disabled}>
      {options.map((option, i) => (
        <Radio.Root key={option.value} value={option.value} disabled={option.isOff} title={option.mark && option.label} className={css.option} aria-label={option.count === undefined ? option.label : `${option.label}, ${option.count}`}>
          {option.mark ? <svg width={26} height={15} viewBox="0 0 26 15" aria-hidden="true" data-line={option.mark.line}><path d={option.mark.path} /></svg> : <>{option.icon && <Icon name={option.icon} size={14} />}{option.label}</>}
          {option.count !== undefined ? <small>{option.count.toLocaleString("en-GB")}</small> : last[i] ? <small data-wait=""><Hole w={last[i]} /></small> : null}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
