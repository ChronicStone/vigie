import type { ReactNode } from "react";
import { Hole } from "./arrive.tsx";
import blocks from "./blocks.module.css";
import { blocksOf } from "./blocks.ts";
import css from "./unit.module.css";

/** A percent and a multiple belong to the number: 4.8%, 30.7K, 74% of its budget. */
const PART = /^(?:%|[KMBT]$)/;
/** 319 ms, 212 e-mails: a unit is a word after its figure, in the same size and in grey. */
export const withUnit = (value: ReactNode, unit?: string): ReactNode => (unit ? typeof value === "string" && /\p{L}{2}/u.test(value) ? <Amount key="amount">{`${value}\u00a0${unit}`}</Amount> : [value, PART.test(unit) ? unit : <span key="unit" className={css.unit}>{`\u00a0${unit}`}</span>] : typeof value === "string" ? <Amount key="amount">{value}</Amount> : value);

const MONTH = "(?:Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)\\b";
/** "25 Dec" is a day, not a figure. */
const DAY = new RegExp(`[ \\u00a0]${MONTH}`);
const LASTS = /^[<>~]?\d[\d.,]*[ \u00a0](?:ms|s|min|h|days?|d)(?:[ \u00a0]\d+[ \u00a0](?:s|min|h))*(?:[ \u00a0]ago)?$/;
const IN_DATE = new RegExp(`(?<=\\d) (?=${MONTH})|(?<=\\b${MONTH}) (?=\\d{4}\\b)`, "g");
/** A date and a time that lasted are read at once: neither goes on to the next line, "27" on one and "Dec" on the other. */
export const unbroken = (text: string) => (LASTS.test(text) ? text.replaceAll(" ", "\u00a0") : text.replace(IN_DATE, "\u00a0"));
const AMOUNT = /^[<>~+\u2212×-]?\d[\d.,]*(?:[%KMBT](?![\p{L}]))?×?(?:[ \u00a0]\p{L}[\p{L}/-]*(?:[ \u00a0]\p{L}[\p{L}/-]*){0,2}(?:[ \u00a0]\d[\d.,]*[ \u00a0]\p{L}+)*(?:[ \u00a0]ago)?)?$/u;
/** Its numbers, and at every second place its words. null: it is no amount. */
const partsOf = (text: string) => (!AMOUNT.test(text) || DAY.test(text) || !/\p{L}{2}|[ \u00a0]\p{L}/u.test(text) ? null : text.split(/([ \u00a0]\p{L}[\p{L}/-]*(?:[ \u00a0]\p{L}[\p{L}/-]*)*)/u));
/** A figure written with its unit, "1 min 35 s", "4 h ago": the numbers are read, the words step back. Anything else is left as it is. */
export function Amount({ bad, children }: { /** It is wrong now: all of it is in the red. */ bad?: boolean; children: string }) {
  const text = unbroken(children);
  const read = partsOf(text)?.map((part, i) => (i % 2 ? <span key={i} className={css.unit}>{part}</span> : part)) ?? text;
  return bad ? <span className={css.bad} data-red="">{read}</span> : read;
}

/** "83%" in a column of them: the figure is read, its sign is the same on each row. `main`: the column that is read. */
export const Percent = ({ main, children }: { main?: boolean; children: string }) => <span className={main ? css.main : undefined}>{children.slice(0, -1)}<span className={css.unit}>%</span></span>;

/** A figure after its name, in the words of a head: "Median 42 ms". It is pressed. Without its figure it waits. */
export function Stated({ name, onPress, children }: { name: string; onPress: () => void; children: string | undefined }) {
  if (children === undefined) return <span className={css.stated}>{name} <b><Hole w={40} /></b></span>;
  return <button type="button" className={css.stated} onClick={onPress}>{name} <b><Amount>{children}</Amount></b></button>;
}

/** The same in a node that changes with the cursor, sixty times a second: React is not asked. */
export function writeAmount(node: HTMLElement, text: string) {
  if (node.textContent === text) return;
  node.replaceChildren(...(partsOf(text) ?? [text]).filter(Boolean).map((part, i) => (i % 2 ? Object.assign(document.createElement("span"), { className: css.unit, textContent: part }) : part)));
}

/** A figure that is read against those above and under it, with its bar. `share`: of the largest, from 0 to 1, and the largest is white. Red: it is wrong, not only the largest. */
export function Compared({ share, bad, children }: { share: number; bad?: boolean; children: string }) {
  return <span className={css.compared} data-red={bad || undefined}><i className={blocks.blocks} style={blocksOf(share > 0 ? [{ to: share, hue: bad ? "var(--k-bad)" : share >= 1 ? "var(--k-lit)" : "var(--k-blue)" }] : [])} aria-hidden="true" /><b><Amount>{children}</Amount></b></span>;
}
/** The same before it comes. */
export const ComparedToCome = () => <span className={css.compared}><i><Hole w="100%" as="bar" /></i><b><Hole w={40} /></b></span>;
