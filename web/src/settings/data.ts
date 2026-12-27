import type { dataPageFn } from "../fns/settings.ts";

export type Data = Awaited<ReturnType<typeof dataPageFn>>;
export type Rules = Data["hidden"]["rules"];
