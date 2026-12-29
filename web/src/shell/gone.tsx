import type { ReactNode } from "react";
import { errorStatus, errorText } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { ButtonLink, Empty } from "../kit/index.ts";
import { PageName } from "./bar.tsx";

/** The page of one thing, or, when there is no such thing, what the server says of it and the way to the others. */
export function OrGone({ error, name, up, to, all, children }: { error: unknown; /** What the bar says: its id, more often than not. */ name: string; /** What the bar says before it, where the menu does not. null when nothing is above it. */ up?: { label: string; to: string } | null; /** The list of the others, and its button: "All alerts". */ to: string; all: string; children: ReactNode }) {
  if (!error || errorStatus(error) !== 404) return children;
  return <><PageName up={up}>{name}</PageName><Empty action={<ButtonLink render={<Go to={to} />}>{all}</ButtonLink>}>{errorText(error).replace(/\.$/, "")}</Empty></>;
}
