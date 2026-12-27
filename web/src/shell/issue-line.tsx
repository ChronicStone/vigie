import type { IssueRow } from "@server/api/issues.ts";
import { ago, often } from "@web/lib/say.ts";
import { Hidden, Ident, PixelIcon, Read, Tag } from "../kit/index.ts";
import css from "./issue-line.module.css";

/** An issue in a list, on two lines: what broke, and where. The same in every list of issues. `twin`: another one has the same words at the same place, and only its service tells them apart. */
export function IssueLine({ of: { title, where, kind, state, service }, twin = false }: { of: Pick<IssueRow, "title" | "where" | "kind" | "state" | "service">; twin?: boolean }) {
  return (
    <span className={css.issue}>
      <span className={css.what}><b title={title}><Read as="error">{title}</Read></b>{state && <Tag>{state}</Tag>}</span>
      <span className={css.where}><PixelIcon kind={kind} size={10.8} bad={state !== null} /><Ident>{where}</Ident>{twin && <small><Read>{service}</Read></small>}<Hidden>{kind === "queue" ? ", a job" : ""}</Hidden></span>
    </span>
  );
}

/** How often in this period, and when it was last there. */
export const Seen = ({ last, n }: Pick<IssueRow, "last" | "n">) => <span className={css.seen}>{ago(last)}{n > 0 && <b>{often(n)}</b>}</span>;
