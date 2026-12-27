import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { endShare, type NewShare, openShared, share, sharingHere, snapshots } from "@server/api/snapshots.ts";
import { actorOf } from "@server/auth.ts";
import { may } from "./auth.ts";

/** What "Copy link" may offer: whether sharing is on, with whom, and for how long. */
export const sharingFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string() })).handler(({ data, context }) => sharingHere(data, context.actor));
/** Freezes the page as it is now and answers its link. */
export const shareFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator((data: NewShare) => z.record(z.string(), z.unknown()).parse(data) as NewShare).handler(({ data, context }) => share(data, context.actor));
export const snapshotsFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ person: z.string().max(300).optional() })).handler(({ data, context }) => snapshots(data, context.actor));
export const endShareFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => endShare(data, context.actor));
/** The page behind a link, with or without someone signed in. */
export const sharedPageFn = createServerFn().validator(z.object({ token: z.string().max(100) })).handler(async ({ data }) => openShared(data.token, await actorOf(getRequest())));
