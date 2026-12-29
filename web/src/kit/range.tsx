import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Icon } from "./icon.tsx";
import { useWhenPressed } from "./later.ts";
import css from "./segmented.module.css";

type Option<Value extends string> = { value: Value; label: string; name: string; /** Laid out on the bar. The others are behind the arrow. */ usual?: boolean };

/** The period of the page: the usual lengths laid out, the others behind the arrow. A period picked by hand takes the arrow's place, in words. On a phone it is one button, and the room goes to the name of the page: a period picked by hand is a clock where its days have no room. */
export function Range<Value extends string>({ options, value, custom, days, onChange }: { /** The shortest first. */ options: readonly Option<Value>[]; value: Value | null; /** "09:10 to 11:40" */ custom?: string; /** The same with less room: "25 Dec to 26 Dec". */ days?: string; onChange: (value: Value) => void }) {
  const [parts, press] = useWhenPressed();
  const chosen = options.find((option) => option.value === value);
  const other = value === null ? custom : chosen?.usual ? undefined : chosen?.label;
  const usual = chosen?.usual ? chosen.label : undefined;
  const every = options.map((option) => ({ ...option, usual: option.usual === true }));
  const trigger = <button type="button" className={css.option} data-square={other ? undefined : ""} data-checked={other ? "" : undefined} aria-label={other ? `Period, ${other}` : usual ? `Period, ${usual}` : "Other periods"} aria-haspopup="menu" aria-expanded={parts ? undefined : false} {...(!parts && press)}>{value === null && days ? <><span className={css.whole}>{other}</span><span className={css.usual}>{days}</span></> : other}{value === null && <span className={css.clock}><Icon name="clock" size={16} /></span>}{usual && <span className={css.usual}>{usual}</span>}<Icon name="chevron" size={12} /></button>;
  return (
    <div className={css.track} data-period="">
      <RadioGroup className={css.group} aria-label="Period" value={value} onValueChange={(next) => next !== null && onChange(next)}>
        {options.filter((option) => option.usual).map((option) => <Radio.Root key={option.value} value={option.value} className={css.option} aria-label={option.label}>{option.label}</Radio.Root>)}
      </RadioGroup>
      {parts ? <parts.Periods trigger={trigger} periods={every} value={value} pressed onChange={onChange} /> : trigger}
    </div>
  );
}
