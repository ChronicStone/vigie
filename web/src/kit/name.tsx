import type { ReactNode } from "react";
import { Go } from "../lib/go.tsx";
import { type Subject, toOf } from "../lib/subject.ts";
import css from "./name.module.css";
import { Ident } from "./ident.tsx";
import { asOf } from "./names.ts";
import { PixelIcon, type Kind } from "./pixel.tsx";

/** The shape of each thing, the same in a row, on a block and in a header. */
const SHAPES: Record<Subject["is"], Kind> = {
  route: "service", job: "queue", service: "service", provider: "provider", release: "release", worker: "worker", table: "database", query: "database", run: "run", trace: "traces", issue: "issue", alert: "bell", incident: "alert",
  trigger: "bell", approval: "lock", event: "logs", dashboard: "boards", flow: "steps", road: "steps", account: "person", person: "person", entity: "file", field: "find", page: "browser", visits: "person",
};
export const shapeOf = (of: Subject): Kind => SHAPES[of.is];

/** Its name is a sentence, not a word of the code: it is read, not compared letter by letter. */
const SPOKEN = new Set<Subject["is"]>(["issue", "alert", "incident", "trigger", "approval", "dashboard", "flow", "account", "person", "entity"]);
/** DELETE and OPTIONS, with air after them. */
const METHOD = 60;
/** What it is called. The method of a route is apart: it has a column of its own. */
export function calledOf(of: Subject): string {
  switch (of.is) {
    case "route": return of.route;
    case "page": return of.page;
    case "field": return of.value;
    case "query": return of.name ?? of.hash;
    default: return ("name" in of && of.name) || ("id" in of ? of.id : "");
  }
}

/**
 * The name of a thing Vigie knows: its shape, its words, its page. Whole on hover, cut before its last letters, a link that opens it.
 * `plain`: no link, we are on its page or the whole row is one. `bare`: no shape, every row of the list is of this kind. `inline`: among words, where the method of a route stands beside it and not in a column.
 */
export function Name({ of, plain = false, bare = false, inline = false, bad, after }: { of: Subject; plain?: boolean; bare?: boolean; inline?: boolean; /** Wrong now: only its shape says so. */ bad?: boolean; /** Beside it, never cut: a tag. */ after?: ReactNode }) {
  const called = of.is === "route" && inline ? `${of.method} ${of.route}` : calledOf(of);
  const words = SPOKEN.has(of.is) && called.includes(" ") ? <span className={css.words} title={called}>{called}</span> : <Ident lead={of.is === "route" && !inline ? of.method : undefined} leadWidth={METHOD} as={asOf(SHAPES[of.is])}>{called}</Ident>;
  const inside = <>{!bare && <PixelIcon kind={SHAPES[of.is]} size={12.6} bad={bad} />}{words}</>;
  const { to, search } = toOf(of);
  const name = plain ? <span className={css.name}>{inside}</span> : <Go to={to} search={search} className={css.name} data-link="">{inside}</Go>;
  return after === undefined ? name : <span className={css.with}>{name}{after}</span>;
}
