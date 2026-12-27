import { expect, test } from "bun:test";
import { z as whole } from "zod";
import { z as small } from "../../web/src/lib/search.ts";

/** An address is read by a small copy of the few words of zod it needs. It must read as zod does, whatever somebody typed. */
const pageOf = (z: typeof whole) =>
  z.object({
    q: z.coerce.string().optional().catch(undefined),
    at: z.string().optional().catch(undefined),
    n: z.union([z.string(), z.number().transform(String)]).optional().catch(undefined),
    days: z.coerce.number().int().positive().max(3650).optional().catch(undefined),
    top: z.number().int().min(1).max(50).optional().catch(undefined),
    is: z.enum(["open", "fixed"]).optional().catch(undefined),
    only: z.record(z.string(), z.string()).optional().catch(undefined),
    off: z.array(z.string()).optional().catch(undefined),
    box: z.string().regex(/^\d+,\d+$/).optional().catch(undefined),
    edit: z.literal(true).optional().catch(undefined),
    live: z.boolean().optional().catch(undefined),
    route: z.string().catch(""),
    why: z.string().max(5).optional().catch(undefined),
    where: z.array(z.object({ column: z.string(), value: z.string().optional() })).optional().catch(undefined),
  });
const VALUES = [undefined, null, "", "a", "12", "open", "1,2", 0, 1, -1, 1.5, 51, 4000, Number.NaN, Number.POSITIVE_INFINITY, true, false, [], ["a"], [1], {}, { a: "b" }, { a: 1 }, [{ column: "id" }], [{ column: "id", value: "1", more: 2 }], [{ value: "1" }], "a long one"];

test("reads every value of every kind as zod does", () => {
  const [zod, ours] = [pageOf(whole), pageOf(small as unknown as typeof whole)];
  for (const name of Object.keys(zod.shape)) for (const value of VALUES) {
    const address = { [name]: value, unknown: 1 };
    expect(ours.parse(address), `${name}: ${JSON.stringify(value)}`).toStrictEqual(zod.parse(address));
  }
  expect(ours.parse({})).toStrictEqual(zod.parse({}));
});
