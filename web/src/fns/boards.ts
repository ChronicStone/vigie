import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { board, boardList, boardPicture, boardTile } from "@server/api/boards.ts";
import { type BoardFile, copyTo, copyToEdit, emptyThere, exported, imported } from "@server/api/board-files.ts";
import { saveDashboard } from "@server/api/dashboards.ts";
import { changeDraft, draftOf, dropDraft, saveDraft, useVersion, versionOf, versionsOf } from "@server/api/drafts.ts";
import { type Board, LOOKS, type Tile } from "@server/boards/board.ts";
import { LEAST_H, MOST_H, type Node, order } from "@server/boards/sheet.ts";
import { metricsHere } from "@server/boards/catalog.ts";
import type { Op, Step } from "@server/boards/steps.ts";
import { HttpError } from "@server/lib/http-error.ts";
import { question } from "./asking.ts";
import { may, scoped } from "./auth.ts";

const named = { id: z.string().min(1).max(60), title: z.string().trim().max(200), as: z.enum(LOOKS) };
const tile = z.union([z.strictObject({ ...named, ask: question, limit: z.number().optional(), against: z.enum(["day", "week"]).optional() }), z.strictObject({ ...named, sql: z.string().max(20_000), unit: z.string().max(30).optional(), tone: z.string().max(20).optional(), format: z.enum(["number", "ms", "percent"]).optional() })]) as unknown as z.ZodType<Tile>;
const id = z.string().min(1).max(60);
const node: z.ZodType<Node> = z.union([id, z.strictObject({ dir: z.enum(["row", "col"]), get kids() { return z.array(z.strictObject({ size: z.number().positive().max(1), node })).min(2).max(24); } })]) as never;
/** Each place has its chart, and each chart one place: anything else would lose one of them in silence. */
const sheet = z.strictObject({ sheet: z.array(z.strictObject({ id: z.string().min(1).max(120), h: z.number().int().min(LEAST_H).max(MOST_H), node })).max(200), tiles: z.record(id, tile) }).refine(({ sheet: bands, tiles }) => { const placed = order(bands); return placed.length === new Set(placed).size && placed.length === Object.keys(tiles).length && placed.every((one) => tiles[one]?.id === one); }, "Each chart needs one place.") as unknown as z.ZodType<Board>;
const period = z.enum(["15m", "1h", "6h", "24h", "7d", "30d"]);

export const boardListFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => boardList(context.actor));
export const boardFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => board(data.id, context.actor));
export const boardPictureFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string().max(400), env: z.string() })).handler(({ data, context }) => boardPicture(data, context.actor));
export const boardTileFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(scoped({ tile })).handler(({ data, context }) => boardTile(data, context.actor));
export const metricsFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(scoped({ q: z.string().max(200).optional(), keys: z.array(z.string().max(400)).max(200).optional() })).handler(({ data, context }) => metricsHere(data, context.actor));
export const saveBoardFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id: z.string().optional(), title: z.string().max(200), board: sheet.optional(), period: period.optional() })).handler(({ data, context }) => saveDashboard(data, context.actor));

// ── What is not saved yet ────────────────────────────────────────────────────────────────────────────────────────────

const ids = z.array(id).min(1).max(200);
const at = z.union([z.strictObject({ under: z.string().max(120).nullable() }), z.strictObject({ beside: ids, side: z.enum(["left", "right", "top", "bottom"]) }), z.strictObject({ swap: id })]);
const band = z.string().min(1).max(120);
const h = z.number().int().min(LEAST_H).max(MOST_H);
const change = z.strictObject({ title: z.string().max(200), as: z.enum(LOOKS), ask: question, limit: z.number().nullable(), against: z.enum(["day", "week"]).nullable(), sql: z.string().max(20_000), unit: z.string().max(30).nullable(), tone: z.string().max(20).nullable(), format: z.enum(["number", "ms", "percent"]).nullable() }).partial();
const op = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("add"), all: z.array(z.strictObject({ tiles: z.array(tile).min(1).max(200), at, band, h: h.optional() })).min(1).max(200) }),
  z.strictObject({ do: z.literal("move"), ids, at, band }),
  z.strictObject({ do: z.literal("size"), bands: z.array(z.strictObject({ id: band, h, node })).min(1).max(200) }),
  z.strictObject({ do: z.literal("set"), id, to: change }),
  z.strictObject({ do: z.literal("remove"), ids }),
  z.strictObject({ do: z.literal("title"), title: z.string().trim().min(1).max(200) }),
  z.strictObject({ do: z.literal("phone"), order: ids.nullable() }),
  z.strictObject({ do: z.literal("back"), ids: z.array(id).min(1).max(2_000) }),
]) as unknown as z.ZodType<Op>;
const step = z.strictObject({ id, at: z.number(), op, agent: z.string().max(200).optional(), why: z.string().max(500).optional(), undone: z.literal(true).optional(), key: z.string().max(200).optional() }) as unknown as z.ZodType<Step>;

export const draftFn = createServerFn().middleware([may("dashboards:write")]).validator(z.object({ id })).handler(({ data, context }) => draftOf(data.id, context.actor));
export const changeDraftFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id, put: z.array(step).max(500), gone: z.array(id).max(2_000) })).handler(({ data, context }) => changeDraft(data, context.actor));
export const dropDraftFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id })).handler(({ data, context }) => dropDraft(data.id, context.actor));
export const saveDraftFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id, seen: z.number().int().min(0), period: period.optional() })).handler(({ data, context }) => saveDraft(data, context.actor));

export const versionsFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id })).handler(({ data }) => versionsOf(data.id));
export const versionFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id, version: z.number().int().min(1) })).handler(({ data }) => versionOf(data.id, data.version));
export const useVersionFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ id, version: z.number().int().min(1) })).handler(({ data, context }) => useVersion(data, context.actor));

// ── As a file, in another project, and from code ─────────────────────────────────────────────────────────────────────

const made = z.strictObject({ id: z.string().startsWith("made:").max(80), label: z.string().trim().min(1).max(100), description: z.string().max(300).optional(), ask: question });
const file = z.looseObject({ vigie: z.literal("dashboard", "This is not a dashboard of Vigie."), title: z.string().trim().min(1).max(200), sheet: z.unknown(), tiles: z.unknown(), period: period.optional(), phone: ids.optional(), metrics: z.array(made).max(100).optional() }).transform(({ vigie, title, sheet: bands, tiles, ...rest }, ctx) => {
  const board = sheet.safeParse({ sheet: bands, tiles });
  if (!board.success) { ctx.addIssue({ code: "custom", message: board.error.issues[0]!.message }); return z.NEVER; }
  return { vigie, title, ...board.data, period: rest.period, phone: rest.phone, metrics: rest.metrics };
}) as unknown as z.ZodType<BoardFile>;
export const exportFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id })).handler(({ data }) => JSON.stringify(exported(data.id), null, 2));
export const importFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ file: z.string().max(2_000_000) })).handler(({ data, context }) => {
  const read = file.safeParse((() => { try { return JSON.parse(data.file) as unknown; } catch { return null; } })());
  if (!read.success) throw new HttpError(400, read.error.issues[0]?.message ?? "This is not a dashboard of Vigie.");
  return imported(read.data, context.actor);
});
const there = { id, project: z.string().min(1).max(200) };
export const emptyThereFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ ...there, env: z.string(), from: z.number(), to: z.number() })).handler(({ data, context }) => emptyThere(data, context.actor));
export const copyToFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object(there)).handler(({ data, context }) => copyTo(data, context.actor));
export const copyToEditFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(z.object({ to: z.string().max(400) })).handler(({ data, context }) => copyToEdit(data, context.actor));
