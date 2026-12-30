import { createEvlog } from "evlog/next";

export const { withEvlog, useLogger, log } = createEvlog({ service: "shop-next" });
