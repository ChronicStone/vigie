import { Fragment } from "react";
import css from "./among.module.css";
import { Hole } from "./arrive.tsx";
import { blocksOf } from "./blocks.ts";
import blocks from "./blocks.module.css";
import { withUnit } from "./unit.tsx";

type AmongProps = { waiting?: undefined; value: number; /** What the mark is, when it is not this one: "Avg", and then its figure stands with it. */ name?: string; /** Left out: all of them are lit up to where nearly all end. */ p50?: number; p95: number; most: number; format: (value: number) => string; /** The same in words, for who cannot see it. */ label: string };
/** This one among the others: lit up to where half of them end, dim up to where nearly all do, and a mark where this one ends. */
export function Among(props: AmongProps | { waiting: true; name?: string }) {
  const { name } = props;
  if (props.waiting) return <div className={css.among} data-wait=""><span /><Hole w="100%" as="bar" /><p>{(name ? ["p95", "Max"] : ["p50", "p95", "Max"]).map((name) => <span key={name}>{name} <Hole w={32} /></span>)}</p></div>;
  const { value, p50, p95, most, format, label } = props;
  const whole = Math.max(value, most) || 1;
  const at = `${(value / whole) * 100}%`;
  return (
    <div className={css.among} role="img" aria-label={label}>
      <span style={{ left: at, translate: `-${at}` }}>{name ? <>{name} <b>{withUnit(format(value))}</b></> : "this one"}</span>
      <i className={blocks.blocks} style={blocksOf([...(p50 === undefined ? [] : [{ to: p50 / whole, hue: "var(--k-blue)" }]), { to: p95 / whole, hue: p50 === undefined ? "var(--k-blue)" : "var(--k-blue-dim)" }])}><u style={{ left: at }} /></i>
      <p>{([["p50", p50, 0], ["p95", p95, p50 ?? 0], ["Max", most]] as const).map(([name, took, before]) => took !== undefined && <Fragment key={name}>{before !== undefined && <i style={{ flexBasis: `calc(${((took - before) / whole) * 100}% - ${before ? 88 : 36}px)` }} />}<span>{name} <b>{withUnit(format(took))}</b></span></Fragment>)}</p>
    </div>
  );
}
