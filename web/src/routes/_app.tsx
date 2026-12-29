import { createFileRoute, redirect } from "@tanstack/react-router";
import { isLate } from "@web/access/sign-in.ts";
import { queryClient } from "@web/lib/api.ts";
import { openProject, strangerIn } from "@web/lib/project.ts";
import { followPeriod, type RootSearch } from "@web/lib/scope.ts";
import { sessionQuery } from "@web/shell/session.ts";
import { Shell } from "@web/shell/shell.tsx";

export const Route = createFileRoute("/_app")({
  /** Every query is scoped to an environment, so the list must be known before the first one runs. */
  beforeLoad: async ({ search, location, matches }) => {
    const named = search as RootSearch;
    followPeriod(named, matches.at(-1)?.staticData.tools?.includes("period") ?? false);
    const found = await queryClient.ensureQueryData(sessionQuery).catch(() => null);
    // Before anything is drawn: the app, empty, would show for a moment to someone who has to sign in.
    if (found && found.mode !== "local" && !found.actor) throw redirect({ to: "/login", search: { next: location.publicHref } });
    // The sign-in page says who can let them in, or asks for their second factor.
    if (found && (found.ask || isLate(found, Date.now()))) throw redirect({ to: "/login" });
    openProject(found?.projects ?? [], named.project);
    if (!strangerIn(named)) return;
    // It may be younger than this page: its first event can have come a second ago.
    const now = await queryClient.fetchQuery({ ...sessionQuery, staleTime: 5000 }).catch(() => found);
    openProject(now?.projects ?? [], named.project);
  },
  component: Shell,
});
