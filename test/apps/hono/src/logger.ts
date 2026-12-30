import { configure, getConsoleSink, getLogger, jsonLinesFormatter } from "@logtape/logtape";

await configure({
  sinks: { console: getConsoleSink({ formatter: jsonLinesFormatter }) },
  loggers: [
    { category: "shop", sinks: ["console"], lowestLevel: "info" },
    { category: ["logtape", "meta"], sinks: ["console"], lowestLevel: "warning" },
  ],
});
export const logger = getLogger(["shop", "orders"]);
