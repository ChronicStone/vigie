import type { ReactNode } from "react";
import { Go } from "@web/lib/go.tsx";
import { toOf } from "@web/lib/subject.ts";
import { ButtonLink, Recorded } from "../kit/index.ts";
import { thingAt, useLayouts, type Filled } from "@web/lib/definitions.ts";
import css from "./definitions.module.css";
import type { Piece } from "./order.ts";

/** What the definitions give a page, by the place of each piece. Every page reads this; the blocks themselves come only where there are some. */
export type Values = Readonly<Record<string, Filled>> | undefined;
export const at = (place: readonly (string | number)[]) => JSON.stringify(place);

// ── The name of a thing, as a link to its page ───────────────────────────────────────────────────────────────────────

export function Thing({ entity, id, children }: { entity: string; id: string; children?: ReactNode }) {
  return <Go to={toOf({ is: "entity", of: entity, id }).to} data-thing={entity} className={css.thing}>{children ?? id}</Go>;
}

/** Which of your things an attribute names, if any. */
export const useThing = (name: string, value: string) => thingAt(useLayouts().layouts.entities, name, value);

/** The value of an attribute. When it is the id of one of your things, it is a link to it. */
export function Known({ name, value }: { /** "order.id" */ name: string; value: string }) {
  const thing = useThing(name, value);
  return thing ? <Thing {...thing}>{value}</Thing> : <Recorded name={name}>{value}</Recorded>;
}

export const linked = (found: readonly { value?: Filled }[]) => found.flatMap(({ value }) => (value && "link" in value && "to" in value && value.to ? [{ label: value.link, to: value.to }] : []));
export const toLinks = (links: readonly { label: string; to: string }[]) => links.map(({ label, to }) => <ButtonLink key={label} render={<a href={to} target={to.startsWith("/") ? undefined : "_blank"} rel="noreferrer" />}>{label}</ButtonLink>);
/** The links of the pieces that have nothing else, for the block of the page that holds them. null: there is none. */
export function linksIn(pieces: readonly Piece[], values: Values): ReactNode {
  const links = linked(pieces.flatMap((piece) => (piece.is === "card" ? piece.items.map(({ at: place }) => ({ value: values?.[at(place)] })) : [])));
  return links.length ? toLinks(links) : null;
}
