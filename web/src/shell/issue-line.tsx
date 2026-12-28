import type { IssueRow } from "@server/api/issues.ts";
import { Hidden, Ident, Read, Tag, Titled } from "../kit/index.ts";

/** An issue in a list, on two lines: what broke, and where. The same in every list of issues. `twin`: another one has the same words at the same place, and only its service tells them apart. */
export function IssueLine({ of: { title, where, kind, state, service }, twin = false, bare = false, under }: { of: Pick<IssueRow, "title" | "where" | "kind" | "state" | "service">; twin?: boolean; /** Where it happens is enough: without the shape of it. */ bare?: boolean; /** The state its group already says. */ under?: IssueRow["state"] }) {
  return <Titled kind={bare ? undefined : kind} bad={state !== null} title={<span title={title}><Read as="error">{title}</Read></span>} tag={state && state !== under && <Tag>{state}</Tag>}><Ident>{where}</Ident>{twin && <small><Read>{service}</Read></small>}<Hidden>{kind === "queue" ? ", a job" : ""}</Hidden></Titled>;
}
