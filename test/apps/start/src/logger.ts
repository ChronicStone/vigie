import { vigie } from "@vigiejs/sdk";
import { Logger } from "tslog";

export const logger = new Logger({ name: "orders", type: "json" });
// It writes the lines of all requests together, and here says whose each one is.
logger.attachTransport(vigie.drain);
