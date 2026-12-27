import { can } from "../access/can.ts";
import type { Doer } from "../access/types.ts";
import { appDb } from "../lib/appdb.ts";
import { APPLICATION } from "./place.ts";

/** The rows of the application are about its customers: only its own environment has them, and only for someone who may read them. */
export const opensRows = (environment: string, by: Doer) => environment === APPLICATION.environment && can(by.access, "app-data:read", APPLICATION) && appDb() !== null;
