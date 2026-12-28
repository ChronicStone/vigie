import { useLost } from "../kit/answer.ts";
import { errorStatus, errorText } from "@web/lib/api.ts";
import { since, times } from "@web/lib/say.ts";
import { Button, ButtonLink, PixelIcon } from "../kit/index.ts";
import { uncountedSaid, type ShellData } from "./data.ts";
import { Go } from "./go.tsx";
import css from "./notices.module.css";

const QUIET = 10 * 60_000;
const isQuiet = (last: number | null) => Boolean(last) && Date.now() - Number(last) > QUIET;

/** What is wrong with Vigie itself, on every page: without it, an empty chart looks like a calm app. At its foot, so that what one reads does not move when it comes. */
export function Notices({ shell, error, retry }: { shell: ShellData | undefined; error: Error | null; retry: () => void }) {
  // The figures of the page are still there: `Live` says it, and it is said once.
  const isSaid = useLost() !== null;
  if (error && errorStatus(error) === 401) return null;
  const why = error ? errorText(error) : shell?.unread;
  if (why) return isSaid ? null : <Notice down title={why} action={<Button kind="quiet" icon="retry" onClick={retry}>Try again</Button>}>{error ? "Vigie does not answer" : "Vigie cannot read its data"}</Notice>;
  const ingest = shell?.ingest;
  if (!ingest) return null;
  if (ingest.flushErrors > 0 && ingest.spooled > 0) return <Notice title={ingest.lastError ?? undefined} action={shell.me.may.includes("system:read") && <ButtonLink kind="quiet" render={<Go to="/settings/server" />}>Open</ButtonLink>}>{/memory.limit/i.test(ingest.lastError ?? "") ? "ClickHouse is out of memory" : "ClickHouse refuses writes"}, {times(ingest.spooled, "row")} waiting on disk</Notice>;
  const [service] = ingest.tooManyLabels;
  if (service !== undefined) return <Notice title="More than 100,000 of them, one for each value of a label. An id in a label does that.">Too many labels in {service || "a service without a name"}, its counters are too low</Notice>;
  if (isQuiet(ingest.lastEventAt)) return <Notice title="Do your services still send to Vigie?">Nothing came for {since(Number(ingest.lastEventAt), Date.now())}</Notice>;
  const uncounted = uncountedSaid(shell.uncounted);
  if (uncounted) return <Notice calm title="Vigie was upgraded. A longer period misses some until it has counted them all.">Still counting {uncounted}</Notice>;
  return null;
}

function Notice({ calm, down, title, action, children }: { /** Nothing is wrong. */ calm?: boolean; /** The page may say it already, in the place of what it shows. */ down?: boolean; title?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <div className={css.notice} data-calm={calm} data-down={down} role="status" title={title}><PixelIcon kind={calm ? "clock" : "alert"} bad={!calm} head /><p>{children}</p>{action}</div>;
}
