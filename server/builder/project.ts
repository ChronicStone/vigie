import { type About } from "./about.ts";
import { type Action } from "./action.ts";
import { type DashboardDefinition } from "./dashboard.ts";
import { type AnyEntity } from "./entity.ts";
import { type ChannelJson } from "../../sdk/json/index.ts";
import { type MonitorDefinition } from "./monitor.ts";
import { type Queryable } from "./query.ts";
import { type ScreenDefinition } from "./screen.ts";

export type Definition = Queryable | DashboardDefinition | MonitorDefinition | Action<never> | AnyEntity | About | ScreenDefinition;
/** What a project and a plugin can both bring. */
type Part = {
  /** The hosts your app calls, to the words people use: `{ "api.paynest.example": "Paynest" }`. */
  names?: Readonly<Record<string, string>>;
  /** Never stored. Vigie already leaves out what looks like a password, a token or a card. */
  redact?: { attributes?: readonly string[]; paths?: readonly string[]; patterns?: readonly RegExp[] };
  /** Where alerts go, by the name monitors use. Addresses are secrets, so `slack` and `webhook` name an environment variable of Vigie. */
  notify?: Readonly<Record<string, ChannelJson>>;
};

export interface Plugin {
  readonly vigie: "plugin";
  readonly id: string;
  readonly part: Part & { define?: readonly Definition[] };
}
/** Definitions to share between projects. What it defines gets its name in front: `courier/refusing`. */
export const plugin = (id: string, part: Plugin["part"]): Plugin => ({ vigie: "plugin", id, part });

type ProjectOptions = Part & {
  /** Where your app answers Vigie, by environment, so `load` and `run` can be called. */
  app?: Readonly<Record<string, string>>;
  /** The public status page. A line follows a monitor, or an address that is checked. */
  status?: { title: string; public?: boolean; show: readonly { name: string; from: Queryable | MonitorDefinition }[] };
  plugins?: readonly Plugin[];
};
export interface ProjectDefinition {
  readonly vigie: "project";
  readonly id: string;
  readonly options: ProjectOptions;
}
/** What is true once: words, channels, what to hide, the status page, and plugins. */
export const project = (id: string, options: ProjectOptions): ProjectDefinition => ({ vigie: "project", id, options });
