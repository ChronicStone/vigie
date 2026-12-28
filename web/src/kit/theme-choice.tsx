import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { Theme } from "./kit.tsx";
import css from "./theme-choice.module.css";

/** How the app looks: each theme is the app itself, small, in its own colours. `system` is half of each. The arrow keys move the choice. */
export function ThemeChoice<Value extends Theme | "system">({ label, options, value, onChange }: { /** Said, not drawn. */ label: string; options: readonly { value: Value; label: string }[]; value: Value; onChange: (value: Value) => void }) {
  return (
    <RadioGroup className={css.themes} aria-label={label} value={value} onValueChange={onChange}>
      {options.map((option) => (
        <Radio.Root key={option.value} value={option.value} className={css.theme} aria-label={option.label}>
          <span className={css.app} aria-hidden="true">{option.value === "system" ? <><App look="dark" to={55} /><App look="light" from={55} /></> : <App look={option.value} />}</span>
          <span>{option.label}</span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

const BARS = [8, 14, 11, 22, 30, 18, 40, 26];
const LINES = [44, 30, 52, 36];
/** The menu, a chart and a list, or what is between two edges of it. It is a kit of its own, so that its colours are those of its theme on any page. */
function App({ look, from = 0, to = 110 }: { look: Theme; from?: number; to?: number }) {
  return (
    <svg data-kit={look} viewBox={`${from} 0 ${to - from} 150`}>
      <path d="M0 0h26v150H0z" data-is="side" />
      <path d="M6 14h11v3H6zM6 34h11v3H6zM6 44h11v3H6zM6 54h11v3H6z" data-is="word" />
      <path d="M6 24h14v3H6z" data-is="lit" />
      <path d="M32.5 10.5h71v65h-71zM32.5 82.5h71v57h-71z" data-is="block" />
      <path d={BARS.map((tall, i) => `M${38 + i * 8} ${70 - tall}h6v${tall}h-6z`).join("")} data-is="lit" />
      <path d={LINES.map((wide, i) => `M38 ${92 + i * 12}h${wide}v3h-${wide}z`).join("")} data-is="word" />
    </svg>
  );
}
