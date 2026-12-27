import { type Block } from "./block.ts";
import { type Data, type Groups, type Listing, type Look, type One, type PeriodJson, type Permission, type Series } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { type Question } from "./query.ts";
import { type Refs } from "../../sdk/ref.ts";

/** Only the drawings that can show this answer. One number cannot be a pie. */
type LookOf<D extends Data> = Look & (D extends One ? "number" | "meter" : D extends Groups ? "bars" | "table" | "pie" : D extends Series ? "lines" | "bars" | "area" | "heatmap" : "table" | "events" | "cards");

type PanelOptions<D extends Data> = {
  as?: LookOf<D>;
  title?: string;
  note?: string;
  /** Twelfths of the width. */
  span?: number;
  /** What to put at the end of each row: an action, a link. */
  each?: D extends Listing<infer Row> ? (row: Refs<Row>) => readonly Block[] : never;
};
export interface Panel {
  readonly vigie: "panel";
  readonly ask: Question;
  readonly options: PanelOptions<Listing>;
}
/** A question alone is already a panel, drawn from the shape of its answer. Use this to say more. */
export const panel = <D extends Data>(ask: Question<D>, options: PanelOptions<D> = {}): Panel => ({ vigie: "panel", ask, options: options as unknown as PanelOptions<Listing> });

type DashboardOptions = { title?: string; group?: string; /** What it opens on. The reader can change it. */ period?: PeriodJson; /** "telemetry:read" unless said otherwise. */ needs?: Permission };
export interface DashboardDefinition {
  readonly vigie: "dashboard";
  readonly id: string;
  readonly show: readonly Block[];
  readonly options: DashboardOptions;
}
export const dashboard = (id: string, show: readonly Block[], options: DashboardOptions = {}): DashboardDefinition => made({ vigie: "dashboard", id, show, options });
