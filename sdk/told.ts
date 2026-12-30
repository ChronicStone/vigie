/** What an app gives to `vigie.drain`, from a logger of its own. */
import { hasSaid } from "./evlog.ts";
import { hears, moment } from "./lines.ts";
import { quietly } from "./quietly.ts";
import { shapeOf } from "./shapes.ts";
import { wasGiven } from "./twice.ts";
import { written } from "./written.ts";

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isEvent = (value: unknown): value is Fields => isFields(value) && typeof value.timestamp === "string" && typeof value.level === "string";

export function tell(record: unknown): void {
  if (!hears()) return;
  quietly(() => {
    const all: unknown[] = Array.isArray(record) ? record : [record];
    for (const one of all) {
      const { event } = isFields(one) ? one : {};
      if (isEvent(event)) hasSaid(event, all.length > 1);
      else {
        const text = typeof one === "string" ? one : isFields(one) ? written(one) : "";
        // Nothing can be read of it.
        if (!text || text === "{}") continue;
        const { time, message } = (isFields(one) && shapeOf(one, true)) || {};
        wasGiven({ text, size: text.length, isOneOf: all.length, isLine: true }, moment(), time, message);
      }
    }
  });
}
