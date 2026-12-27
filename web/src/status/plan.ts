import type { StatusDesk } from "@server/api/status.ts";

/** What the desk had the last time: how many are not told, how many messages each told one has, how many parts. */
export type Plan = { untold: number; told: number[]; parts: number; isPublic: boolean };
export const FIRST: Plan = { untold: 0, told: [], parts: 4, isPublic: true };
export const planOf = ({ untold, told, page, isPublic }: StatusDesk): Plan => ({ untold: untold.length, told: told.map(({ updates }) => updates.length), parts: page.components.length, isPublic });
