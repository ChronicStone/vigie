import { Button } from "./button.tsx";
import css from "./environment.module.css";
import { Menu, MenuChoice } from "./menu.tsx";

/** Green where a mistake is felt, amber for the others. Always beside its name. */
const Mark = ({ isMain }: { isMain: boolean }) => <i className={css.mark} data-main={isMain || undefined} aria-hidden="true" />;

/** Which environment the page is read in, and the menu of the others. */
export function EnvironmentSwitch({ options, value, onChange }: { options: readonly { value: string; label: string; isMain: boolean }[]; value: string; onChange: (value: string) => void }) {
  const { label, isMain } = options.find((option) => option.value === value) ?? options[0]!;
  return (
    <Menu slim trigger={<Button caret aria-label={`${label}, change the environment`}><span className={css.here}><Mark isMain={isMain} /><span className={css.name}>{label}</span></span></Button>}>
      <MenuChoice label="Environment" hideLabel options={options.map((option) => ({ ...option, mark: <Mark isMain={option.isMain} /> }))} value={value} onChange={onChange} />
    </Menu>
  );
}
