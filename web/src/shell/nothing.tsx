import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, use, useEffect, useLayoutEffect, useState } from "react";
import type { Part } from "@server/api/last.ts";
import { lastOfFn } from "@web/fns/last.ts";
import { askAgain, useFn } from "@web/lib/api.ts";
import { clock } from "@web/lib/clock.ts";
import { Go, useStep } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { notConnected, useScope } from "@web/lib/scope.ts";
import { Button, ButtonLink, CopyLine, Empty, EmptyToCome, type Kind, Place } from "../kit/index.ts";

const [HALF, DAY] = [30 * 60_000, 86_400_000];
export const since = (at: number, now = Date.now()) => (now - at > DAY && now - at < 6 * DAY ? `${say.weekday(at)} ${say.clock(at)}` : say.at(at, "full", now));

/** When each page was last asked again because of what came meanwhile. */
const ASKED = new Map<string, number>();
const PATIENCE = 15_000;
/**
 * The page found nothing, and the last one stands in its period: it came while the page was looking. So everything is asked once more,
 * and this is true until it is answered. When there is nothing still, what came is of another kind than what the page shows.
 */
function useCameMeanwhile(page: string, came: boolean, custom: boolean) {
  const client = useQueryClient();
  const isFetching = useIsFetching() > 0;
  const [asks, setAsks] = useState(false);
  useLayoutEffect(() => {
    if (!came || Date.now() - (ASKED.get(page) ?? 0) < PATIENCE) return;
    ASKED.set(page, Date.now());
    setAsks(true);
    // A period that ends now goes on to now. One with an end of its own is asked as it is.
    if (custom) void askAgain(client);
    else clock.acted();
  }, [client, page, came, custom]);
  useEffect(() => {
    if (!asks || isFetching) return;
    const answered = setTimeout(() => setAsks(false), 200);
    return () => clearTimeout(answered);
  }, [asks, isFetching]);
  return asks;
}

/**
 * A page with nothing on it says which nothing it is, and has the one button for it: they never came, so here is how to have some;
 * they came before this period, so here is when; none from the services that are chosen. A filter of the page's own is the page's to clear.
 */
export function Nothing({ one, part, entity, kind, code, calm, waiting = null, page }: { /** What there is none of: "query". Left out, there is nothing at all. */ one?: string; part: Part; /** Which kind of thing, or the runs of which job. */ entity?: string; kind: Kind; /** The line that sends them, for an app that is connected already. */ code?: string; /** Things came and none is one of these: "No open issue". */ calm?: string; /** The page as it waited: it stays until it is known which nothing it is, then still, under what is said. */ waiting?: ReactNode; /** In place of that, once something came before: the page as it stands with nothing in the period. What is of now is in it, and can be used. */ page?: ReactNode }) {
  const { env, services, from, to, custom, params } = useScope();
  const step = useStep();
  const asked = useFn(lastOfFn, { ...params, part, entity }, { enabled: !services, refetchInterval: false });
  const isPage = use(Place) === "page";
  const last = asked.data?.last ?? 0;
  const isHere = last >= from && (!custom || last <= to);
  const asksAgain = useCameMeanwhile(`${env} ${part} ${entity ?? ""}`, isHere && !calm && !services, custom);
  const said = { kind, behind: page ? undefined : waiting };
  const above = (band: ReactNode) => <>{band}{page}</>;
  const none = one ? `No ${one}` : "Nothing";
  if (services) {
    const chosen = services.split(",");
    return above(<Empty {...said} action={<Button onClick={() => step({ svc: undefined })}>All services</Button>}>{`${none} from ${chosen.length > 1 ? `these ${chosen.length} services` : chosen[0]}`}</Empty>);
  }
  // In a list its line is there at once, and what it says comes.
  if (asked.isPending || asksAgain) return waiting ?? (isPage ? null : <EmptyToCome />);
  if (!asked.data) return above(<Empty {...said}>{`${none} in this period`}</Empty>);
  const { sends } = asked.data;
  if (calm && last >= from) return <Empty {...said}>{calm}</Empty>;
  if (calm && last) return <Empty {...said} note={`Nothing came since ${since(last)}`}>{calm}</Empty>;
  if (isHere) return above(<Empty {...said}>{`${none} in this period`}</Empty>);
  if (last) return above(<Empty {...said} note={`Last one ${since(last)}`} action={<Button onClick={() => step({ range: undefined, from: last - HALF, to: last + HALF })}>{`Go to ${since(last)}`}</Button>}>{`${none} in this period`}</Empty>);
  // Nothing at all comes from here: what is missing is the app, not its first visit or its first line. The pages that read what comes are not even drawn then: `isSilent`.
  if (!sends) return <Empty {...said} action={<ButtonLink kind="primary" render={<Go to="/services/connect" />}>Connect an app</ButtonLink>}>{notConnected("app", env)}</Empty>;
  // This job alone: the app is connected.
  if (part === "run" && entity) return above(<Empty {...said}>{`${none} yet`}</Empty>);
  return <Empty {...said} action={code ? <CopyLine lang="ts">{code}</CopyLine> : <ButtonLink render={<Go to="/services/connect" />}>Connect an app</ButtonLink>}>{`${none} yet`}</Empty>;
}

/** An app sends "order.id" by setting it where it works. */
export const setting = (field: string) => {
  const [of, id] = field.split(".");
  return `log.set({ ${of}: { ${id}: ${of}.${id} } })`;
};
