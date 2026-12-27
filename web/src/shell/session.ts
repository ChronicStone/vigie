import { queryOptions } from "@tanstack/react-query";
import type { Project } from "@web/lib/project.ts";

export interface Session {
  projects?: Project[];
  mode?: "local" | "server";
  actor?: { name: string } | null;
  /** Signed in, and nobody has given access yet. */
  ask?: unknown;
  twoFactorBy?: number | null;
}

/** Who is here and what they may open. Known before the first screen, since every query is scoped to an environment. */
export const sessionQuery = queryOptions({
  queryKey: ["session-environments"],
  queryFn: () => fetch("/api/session").then((response) => response.json() as Promise<Session>),
  staleTime: Infinity,
});
