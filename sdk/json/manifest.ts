import { type ActionJson, type ChannelJson, type DashboardJson, type EntityJson, type KnownJson, type MonitorJson, type ProbeJson, type ScheduleJson } from "./definition.ts";
import { type BlockJson } from "./screen.ts";
import { type FlowJson, type SignalJson } from "./signal.ts";

type ById<T> = Readonly<Record<string, T>>;

export type ProjectJson = {
  id: string;
  /** The hosts your app calls, to the words people use: `{ "api.paynest.example": "Paynest" }`. */
  names?: ById<string>;
  redact?: { attributes?: readonly string[]; paths?: readonly string[]; /** Regular expressions. */ patterns?: readonly { source: string; flags: string }[] };
  /** Secrets are named, never held: `slack` is the name of an environment variable. */
  notify?: ById<ChannelJson>;
  /** Where the app answers, by environment. */
  app?: ById<string>;
  status?: { title: string; public?: boolean; show: readonly { name: string; from: { monitor: string } | { probe: string } }[] };
};

/** Everything a project defines, as data. This is what is sent, versioned and compared. A server reads every format of its major version. */
export type ManifestJson = {
  format: 1;
  signals: ById<SignalJson>;
  flows: ById<FlowJson>;
  entities: ById<EntityJson>;
  probes: ById<ProbeJson>;
  dashboards: ById<DashboardJson>;
  monitors: ById<MonitorJson>;
  schedules: ById<ScheduleJson>;
  actions: ById<ActionJson>;
  /** By the name each one has in the app. */
  jobs: ById<KnownJson>;
  routes: ById<KnownJson>;
  errors: ById<KnownJson>;
  /** Built-in screens somebody changed. */
  screens: ById<readonly BlockJson[]>;
  /** React components, bundled. */
  components: ById<{ script: string }>;
  project?: ProjectJson;
};
