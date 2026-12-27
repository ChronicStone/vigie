import { collect } from "../../builder/collect.ts";
import { type ManifestJson } from "../../../sdk/json/index.ts";

export type Shipped = Pick<ManifestJson, "dashboards" | "signals">;
/** The ways one dashboard can be drawn, best first. The first one whose question finds something is shown. */
export type Kit = readonly { shown: Shipped; found: string }[];

/** Signals of these files are named "vigie.…", so that a project can use any other name. */
export const written = (definition: unknown): Shipped => { const { dashboards, signals } = collect([definition]).manifest; return { dashboards, signals }; };
