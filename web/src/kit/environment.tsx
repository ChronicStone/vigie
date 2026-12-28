import css from "./environment.module.css";
import { Menu, MenuChoice } from "./menu.tsx";
import { EnvironmentMark, type EnvironmentLook, PixelCaret } from "./pixel.tsx";

/** Which environment the page is read in, before the name of the page, and the menu of the others. */
export function EnvironmentSwitch({ options, value, one = false, onChange }: { options: readonly { value: string; label: string; look: EnvironmentLook }[]; value: string; /** The page is about one thing, whose name needs the room of a phone. */ one?: boolean; onChange: (value: string) => void }) {
  const { label, look } = options.find((option) => option.value === value) ?? options[0]!;
  return (
    <div className={css.here} data-one={one || undefined}>
      <Menu slim trigger={<button type="button" className={css.env} aria-label={`${label}, change the environment`}><EnvironmentMark look={look} /><span className={css.name}>{label}</span><PixelCaret /></button>}>
        <MenuChoice label="Environment" hideLabel options={options.map((option) => ({ ...option, mark: <EnvironmentMark look={option.look} /> }))} value={value} onChange={onChange} />
      </Menu>
      <span className={css.slash} aria-hidden="true">/</span>
    </div>
  );
}
