import type { StatusDesk } from "@server/api/status.ts";
import { pastOf } from "./page.tsx";

/** Who may do what with the page: `publishes`, unless the code decides who opens it, and `changes`. */
export type Buttons = { isPublic: boolean; publishes: boolean; changes: boolean };
export const buttonsOf = ({ isPublic, may, code }: StatusDesk): Buttons => ({ isPublic, publishes: may.set || (code !== null && !code.decidesPublic), changes: may.write || may.set });
/** What has no button of its own on a phone is in the menu. */
export const hasMenu = ({ isPublic, publishes, changes }: Buttons, narrow: boolean) => changes || (publishes && (isPublic || narrow));

/** What the desk had the last time: how many are not told, how many messages each told one has, how many parts, how many things of before, and its buttons. */
type Plan = { untold: number; told: number[]; parts: number; past: number; buttons: Buttons };
export const FIRST: Plan = { untold: 0, told: [], parts: 4, past: 0, buttons: { isPublic: false, publishes: true, changes: true } };
export const planOf = (desk: StatusDesk): Plan => ({ untold: desk.untold.length, told: desk.told.map(({ updates }) => updates.length), parts: desk.page.components.length || desk.offered.length, past: pastOf(desk.model).length, buttons: buttonsOf(desk) });
