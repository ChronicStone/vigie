import { Fragment, type ReactNode } from "react";
import type { View } from "@sdk";
import { bytes, fms } from "@web/lib/format.ts";
import { toOf } from "@web/lib/subject.ts";
import { Go } from "@web/shell/go.tsx";
import { Code, Figures, Pad, Pairs, Read, State } from "../kit/index.ts";
import css from "./definitions.module.css";
import { spoken } from "./order.ts";

type Node = Exclude<View, null | undefined | false | string | number>;
type Is<T extends Node["t"]> = Extract<Node, { t: T }>;

const PAGES: Partial<Record<Is<"link">["kind"], (id: string) => string>> = {
  task: (id) => toOf({ is: "run", id }).to,
  trace: (id) => toOf({ is: "trace", id }).to,
  person: (id) => toOf({ is: "person", id }).to,
  account: (id) => toOf({ is: "account", id }).to,
  process: (id) => toOf({ is: "flow", id }).to,
  page: (id) => `/dashboards/pages/${encodeURIComponent(id)}`,
  issue: (id) => toOf({ is: "issue", id }).to,
};
const isBad = (tone: string | undefined) => tone === "error" || tone === "warn";
const isNode = (view: View): view is Node => typeof view === "object" && view !== null;

/** What a renderer of the first version returned, in the words and lines of a page. It is data: none of its code runs here. */
export function Viewed({ view }: { view: View }): ReactNode {
  if (!isNode(view)) return typeof view === "string" ? view && <Read>{view}</Read> : view || view === 0 ? view : null;
  switch (view.t) {
    case "text": return isBad(view.tone) ? <State tone="bad">{view.text}</State> : <Read>{view.text}</Read>;
    case "badge": return isBad(view.tone) ? <State tone="bad">{view.text}</State> : <Read>{view.text}</Read>;
    case "code": return <Read>{view.text}</Read>;
    case "duration": return fms(view.ms);
    case "bytes": return bytes(view.value);
    case "status": return view.code >= 400 ? <State tone="bad">{view.code}</State> : <Read as="status">{String(view.code)}</Read>;
    case "inline": return view.children.map((child, i) => <Fragment key={i}><Viewed view={child} /></Fragment>);
    case "link": {
      const to = PAGES[view.kind]?.(view.id);
      const text = view.text ?? view.id;
      return to ? <Go to={to} className={css.thing}><Read>{text}</Read></Go> : view.kind === "url" && /^https?:\/\//i.test(view.id) ? <a href={view.id} target="_blank" rel="noreferrer" className={css.thing}><Read>{text}</Read></a> : <Read>{text}</Read>;
    }
    case "meter": return `${Math.round((view.value / (view.max || 1)) * 100)}% ${view.label ?? ""}`;
    default: return <Views views={[view]} />;
  }
}

/** Several of them, one under the other: what is short goes in rows, what is long takes the width. */
export function Views({ views }: { views: readonly View[] }) {
  return views.map((view, i) => <Fragment key={i}>{isNode(view) ? <Long view={view} /> : view ? <Pad>{view}</Pad> : null}</Fragment>);
}
function Long({ view }: { view: Node }): ReactNode {
  switch (view.t) {
    case "stack": return <Views views={view.children} />;
    case "section": return <Views views={view.children} />;
    case "nums": return <Figures label="Figures" figures={view.items.map((item, i) => ({ id: String(i), label: spoken(item.label), value: textOf(item.value), tone: isBad(item.tone) ? "bad" : undefined }))} />;
    case "kv": return <Pairs rows={view.rows.map((row): [string, ReactNode] => [spoken(row.label), <Viewed key={row.label} view={row.value} />])} />;
    case "table": return <Pairs rows={view.rows.map((row): [string, ReactNode] => [textOf(row[0]), row.slice(1).map(textOf).join(" · ")])} />;
    case "sql": return <><Code lang="sql">{view.text}</Code>{view.note && <Pad>{view.note}</Pad>}</>;
    case "json": return <Code lang="json">{JSON.stringify(view.value, null, 2)}</Code>;
    case "callout": return <Pairs rows={[[view.title ?? "Note", <Viewed key="text" view={{ t: "text", text: view.text, tone: view.tone }} />]]} />;
    // The figure it draws is said by the ones beside it.
    case "meter": return view.label ? <Pad><Viewed view={view} /></Pad> : null;
    default: return <Pad><Viewed view={view} /></Pad>;
  }
}

/** Its words alone, where only text fits. */
export function textOf(view: View): string {
  if (!isNode(view)) return view || view === 0 ? String(view) : "";
  switch (view.t) {
    case "text": case "badge": case "code": case "sql": case "callout": return view.text;
    case "duration": return fms(view.ms);
    case "bytes": return bytes(view.value);
    case "status": return String(view.code);
    case "link": return view.text ?? view.id;
    case "meter": return `${Math.round((view.value / (view.max || 1)) * 100)}%`;
    case "json": return JSON.stringify(view.value);
    case "inline": case "stack": case "section": return view.children.map(textOf).join("");
    default: return "";
  }
}
