import type { IssueRow } from "@server/api/issues.ts";
import { ago, often } from "@web/lib/say.ts";
import { Hidden, Ident, Read, Tag, Titled } from "../kit/index.ts";
import css from "./issue-line.module.css";

/** An issue in a list, on two lines: what broke, and where. The same in every list of issues. `twin`: another one has the same words at the same place, and only its service tells them apart. */
export function IssueLine({ of: { title, where, kind, state, service }, twin = false, under }: { of: Pick<IssueRow, "title" | "where" | "kind" | "state" | "service">; twin?: boolean; /** The state its group already says. */ under?: IssueRow["state"] }) {
  return <Titled kind={kind} bad={state !== null} title={<span title={title}><Read as="error">{title}</Read></span>} tag={state && state !== under && <Tag>{state}</Tag>}><Ident>{where}</Ident>{twin && <small><Read>{service}</Read></small>}<Hidden>{kind === "queue" ? ", a job" : ""}</Hidden></Titled>;
}

/** How often in this period, and when it was last there. */
export const Seen = ({ last, n }: Pick<IssueRow, "last" | "n">) => <span className={css.seen}>{ago(last)}{n > 0 && <b>{often(n)}</b>}</span>;
