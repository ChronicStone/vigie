import { reach } from "../access/can.ts";
import { type Actor } from "../api/http.ts";
import { type Tool, waysToUse } from "./tool.ts";

/** On the server itself, above every setting on screen: "off" closes the door to agents, "read" lets them change nothing. */
export const allowed = (): "all" | "read" | "off" => {
  const said = process.env.VIGIE_MCP;
  return said === "off" || said === "read" ? said : "all";
};
export const isOpen = () => allowed() !== "off";

/** Offered when the caller holds its rights somewhere, and the server allows changes if it makes one. */
export const offered = (tool: Tool, { access }: Actor) => (!tool.changes || allowed() === "all") && waysToUse(tool).some((rights) => rights.every((permission) => reach(access, permission).length > 0));
