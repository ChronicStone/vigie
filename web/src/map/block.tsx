import { type CSSProperties, memo, type ReactNode } from "react";
import { count } from "@web/lib/say.ts";
import { Ident, PixelIcon, Read, Tag } from "../kit/index.ts";
import { asStep } from "../kit/names.ts";
import { stepPath, thin } from "../kit/step.ts";
import type { Block, Column, Row } from "./city.ts";
import css from "./map.module.css";
import { type Box, LISTED } from "./plan.ts";

const [STEPS, TALL] = [24, 52];
/** So many squares in a line of a queue. The places of a worker have one each, and past eight the figure says it alone. */
const [SQUARES, SLOTS] = [20, 8];

export const placed = ({ x, y, w, h }: Box): CSSProperties => ({ left: x, top: y, width: w, height: h });

/** From far its head is as large as can be read, or as its words have room for. A long name on a tall block has its figure under it. */
const isLong = (name: string, figure: string, { h }: Box) => h > 100 && name.length + figure.length > 16;
const far = (wide: number, said: string) => ({ "--wide": wide, "--letters": said.length }) as CSSProperties;

/** Its traffic over the period, in steps over a ground of dots, and the busiest moment in white. */
function Course({ values, wide }: { values: readonly number[]; wide: number }) {
  // The last step has only begun.
  const steps = thin(values.slice(0, Math.max(2, values.length - 1)), STEPS).map((value) => value ?? 0);
  const top = Math.max(...steps) || 1;
  const { line, rest, area } = stepPath(steps, wide, TALL, top * 1.12);
  const best = steps.indexOf(Math.max(...steps));
  const one = wide / steps.length;
  const high = (steps[best]! / (top * 1.12)) * (TALL - 3);
  return (
    <svg className={css.course} width={wide} height={TALL} aria-hidden="true">
      <path data-is="area" d={area} /><path data-is="dots" d={area} /><path data-is="line" d={line} /><path data-is="line" d={rest} />
      {steps[best]! > 0 && <rect data-is="best" x={Math.round(best * one)} y={TALL - high} width={Math.round(one)} height={high} />}
    </svg>
  );
}

const Facts = ({ of, children }: { of: Block["facts"]; children?: ReactNode }) => <dl className={css.facts}>{of.map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd data-bad={fact.bad || undefined}>{fact.value}{fact.unit && <small>{fact.unit}</small>}</dd></div>)}{children}</dl>;

const Line = ({ row: { id, name, figure, unit, bad, waits = 0 }, code, squares }: { row: Row; code: boolean; squares: boolean }) => (
  <button type="button" className={css.line} data-pick={id} data-bad={bad || undefined} tabIndex={-1}>
    <span>{code ? <Ident>{name}</Ident> : <Read as="text">{name}</Read>}</span>
    {squares && waits > 0 && <i className={css.waits} style={{ "--n": Math.min(waits, SQUARES) } as CSSProperties} aria-hidden="true" />}
    <b>{figure}{unit && <small>{unit}</small>}</b>
  </button>
);

/** How many are in trouble: a press goes to the next one. */
export const Troubles = ({ many, onNext }: { many: number; onNext: () => void }) => <button type="button" className={css.troubles} onClick={onNext}><Tag>{`${count(many)} in trouble`}</Tag></button>;

/** One thing of the map. It is as tall as `tallOf` says, whatever it holds. */
export const MapBlock = memo(function MapBlock({ block, box, isDim, isOn }: { block: Block; box: Box; /** Another one is chosen, and has nothing to do with this one. */ isDim: boolean; isOn: boolean }) {
  const { id, icon, name, figure, unit, bad, course, facts, slots, rows, code, more } = block;
  return (
    <article className={css.block} data-block={id} data-bad={bad || undefined} data-dim={isDim || undefined} data-on={isOn || undefined} data-small={box.w < 200 || undefined} data-long={isLong(name, figure, box) || undefined} style={{ ...placed(box), ...far(box.w, isLong(name, figure, box) || box.w < 200 ? name : `${name} ${figure}`) }}>
      <button type="button" className={css.head} data-pick={id} aria-pressed={isOn} aria-label={`${name}, ${figure} ${unit ?? "a minute"}`}>
        <PixelIcon kind={icon} bad={bad} head /><span><Read as={icon === "queue" ? "text" : asStep(icon)}>{name}</Read></span><b>{figure}{unit && <small>{unit}</small>}</b>
      </button>
      {course && <Course values={course} wide={box.w - 2} />}
      {(facts.length > 0 || slots) && (
        <Facts of={facts}>
          {slots && slots.all <= SLOTS && facts.length < 2 && <i className={css.slots} data-bad={bad || undefined} style={{ "--n": slots.all, "--taken": slots.taken } as CSSProperties} aria-hidden="true" />}
        </Facts>
      )}
      {rows.map((row) => <Line key={row.id} row={row} code={code} squares={icon === "queue" && facts.length === 0} />)}
      {more && <button type="button" className={css.line} data-more={id} tabIndex={-1}><span>{more.name}</span><b>{more.figure}</b></button>}
    </article>
  );
});

/** What many streets use, along all of them. Its head stays in sight while the streets go by. */
export const MapColumn = memo(function MapColumn({ column: { block, parts }, box, places, isOn, isLast, lit }: { lit: ReadonlySet<string> | null; column: Column; box: Box; places: ReadonlyMap<string, Box>; isOn: boolean; isLast: boolean }) {
  // The first street of a row stands where its road comes in.
  const first = new Set([...Map.groupBy([...places], ([, { x }]) => x).values()].flatMap((all) => all.filter(([, at], i) => i === 0 || at.y - all[i - 1]![1].y > all[i - 1]![1].h + 1).map(([street]) => street)));
  return (
    <article className={css.column} data-block={block.id} data-on={isOn || undefined} data-last={isLast || undefined} data-dim={(lit !== null && !lit.has(block.id)) || undefined} style={{ ...placed(box), ...far(box.w, block.name) }}>
      <button type="button" className={css.head} data-pick={block.id} data-bad={block.bad || undefined} data-sticks="" aria-pressed={isOn} aria-label={`${block.name}, ${block.figure} ${block.unit ?? "a minute"}`}>
        <PixelIcon kind={block.icon} bad={block.bad} head /><span><Read as={asStep(block.icon)}>{block.name}</Read></span><b>{block.figure}</b>
      </button>
      {block.facts.length > 0 && <Facts of={block.facts} />}
      {[...parts].map(([street, part]) => {
        const at = places.get(street);
        return at && (
          <div key={street} className={css.part} data-dim={(lit !== null && !(lit.has(block.id) && lit.has(street))) || undefined} data-bad={part.bad || undefined} data-first={first.has(street) || undefined} style={{ top: at.y - box.y, height: at.h }}>
            <p><span><Read as="text">{part.name}</Read></span><b>{part.figure}</b></p>
            {part.rows.slice(0, Math.round(at.h / LISTED) - 1).map((row) => <button key={row.id} type="button" data-pick={row.id} tabIndex={-1}><span><Read as={asStep("database")}>{row.name}</Read></span><b>{row.figure}</b></button>)}
          </div>
        );
      })}
    </article>
  );
});
