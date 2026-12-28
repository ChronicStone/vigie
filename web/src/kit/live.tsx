import { useLost } from "./answer.ts";
import { Button, Toggle } from "./button.tsx";
import { moment } from "./chart/format.ts";
import css from "./live.module.css";

/** Whether the figures follow. When the newest do not come, this says it for the whole page, on every page, and the figures stay as they are. Pressed then, it asks again. */
export function Live({ on, className, onChange }: { /** Left out: nothing follows on this page. */ on: boolean | undefined; className?: string; onChange: (on: boolean) => void }) {
  const lost = useLost();
  if (lost) return <span role="status"><Button working={lost.asks} title="Try again" onClick={lost.retry}><span className={css.lost}>{!lost.asks && <i aria-hidden="true" />}<b>No answer</b><time>{moment(lost.since, 60_000, [lost.since, lost.since], false)}</time></span></Button></span>;
  if (on === undefined) return null;
  return <span className={className}><Toggle on={on} onChange={onChange}><span className={css.live} data-on={on || undefined}><svg width="7" height="10" viewBox="0 0 7 10" fill="currentColor" aria-hidden="true"><path d="M0 0h2v1h2v2h2v1h1v2H6v1H4v2H2v1H0z" /></svg>Live</span></Toggle></span>;
}
