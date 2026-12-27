import type { z } from "zod";
import type { AskJson } from "../../../sdk/json/index.ts";
import { askJson } from "@server/contract/schemas.ts";

/** A question of a chart is the same as one of Explore. SQL has its own right, so it does not travel inside one. */
export const question = askJson.refine((ask) => !JSON.stringify(ask).includes('"$sql"'), "SQL is written on its own.") as unknown as z.ZodType<AskJson, AskJson>;
