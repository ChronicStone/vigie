import { HttpError } from "../lib/http-error.ts";
import { type Permission } from "./permissions.ts";
import { type Place } from "./types.ts";

/** Someone we know asked for something they have no right to. Kept apart from other errors, because the audit log keeps it. */
export class Refused extends HttpError {
  constructor(
    message: string,
    readonly permission: Permission,
    readonly place: Partial<Place> = {},
    /** 404 for what they may not even know exists. */
    status: 403 | 404 = 403,
  ) {
    super(status, message);
  }
}
