import { type Data, type QueryJson } from "../../sdk/json/index.ts";
import { HttpError } from "../lib/http-error.ts";
import { type Bounds } from "../query/bounds.ts";
import { answer } from "../query/index.ts";

type Shaped<S extends Data["shape"]> = Extract<Data, { shape: S }>;
/** The answer in the shape that was asked for, or null when there is nothing. One that failed is an error: read as nothing, it would say "none is stuck". */
export async function asked<S extends Data["shape"]>(shape: S, query: QueryJson, bounds: Bounds): Promise<Shaped<S> | null> {
  const told = await answer(query, bounds);
  if (told.state === "failed") throw new HttpError(422, [told.problem.says, told.problem.fix].filter(Boolean).join(" "));
  return told.state === "measured" && told.data.shape === shape ? (told.data as Shaped<S>) : null;
}
