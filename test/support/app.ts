import { type AppJson } from "../../sdk/json/index.ts";
import { NO_APP } from "../../server/definitions/store.ts";

/** What an app says of itself, with only what a test is about. */
export const app = (says: Partial<AppJson> = {}): AppJson => ({ ...NO_APP, ...says });
