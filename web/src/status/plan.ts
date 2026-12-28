import type { StatusDesk } from "@server/api/status.ts";
import { pastOf } from "./page.tsx";

/** What the desk had the last time: how many are not told, how many messages each told one has, how many parts, how many things of before. */
export type Plan = { untold: number; told: number[]; parts: number; past: number };
export const FIRST: Plan = { untold: 0, told: [], parts: 4, past: 0 };
export const planOf = ({ untold, told, page, offered, model }: StatusDesk): Plan => ({ untold: untold.length, told: told.map(({ updates }) => updates.length), parts: page.components.length || offered.length, past: pastOf(model).length });
