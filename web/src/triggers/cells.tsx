import type { ReactNode } from "react";
import { Hole, Icon, Menu } from "../kit/index.ts";
import css from "./triggers.module.css";

/** A choice in a ruled cell: what it is over what it says. Without anything to choose from it is only read. */
export function Cell({ label, value, children }: { label: string; value: string; /** What the menu holds. */ children?: ReactNode }) {
  const words = <><span>{label}</span>{" "}<b title={value}>{value}</b></>;
  if (!children) return <div className={css.cell}>{words}</div>;
  return <Menu trigger={<button type="button" className={css.cell} aria-label={`${label} ${value}`}>{words}<Icon name="chevron" size={14} /></button>}>{children}</Menu>;
}
export const CellWait = ({ label }: { label: string }) => <div className={css.cell}><span>{label}</span><b><Hole w="60%" /></b></div>;
export const Cells = ({ label, children }: { label: string; children: ReactNode }) => <div className={css.cells} role="group" aria-label={label}>{children}</div>;
