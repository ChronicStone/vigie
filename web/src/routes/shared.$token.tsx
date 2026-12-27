import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { sharedPageFn } from "@web/fns/sharing.ts";
import { errorStatus, errorText } from "@web/lib/api.ts";
import { clock, day } from "@web/lib/say.ts";
import { Ashore } from "../access/ashore.tsx";
import { Button, ButtonLink, Hole, Kit } from "../kit/index.ts";
import { Frozen } from "../sharing/frozen.tsx";
import css from "../sharing/sharing.module.css";
import { Mark } from "../shell/mark.tsx";
import { useTheme } from "../shell/theme.ts";

/** A page as it was when someone shared it. It stands on its own: whoever opens it may have no account here. */
export const Route = createFileRoute("/shared/$token")({ head: () => ({ meta: [{ name: "robots", content: "noindex" }] }), component: SharedPage });

/** Read days later, so the day is always said. */
const on = (at: number) => `${day(at)}, ${clock(at)}`;

function SharedPage() {
  const { token } = Route.useParams();
  const asked = useQuery({ queryKey: ["shared", token], queryFn: () => sharedPageFn({ data: { token } }), staleTime: Infinity, retry: false });
  const theme = useTheme();
  const { data, error } = asked;
  useEffect(() => { document.title = data ? `${data.title} · Vigie` : "Vigie"; }, [data]);
  if (error) {
    const status = errorStatus(error);
    if (status === 401) return <Ashore title="Sign in to open this" footer={<ButtonLink kind="primary" render={<a href={`/login?${new URLSearchParams({ next: `/shared/${token}` })}`} />}>Sign in</ButtonLink>} />;
    return status && status < 500 ? <Ashore title={errorText(error)} /> : <Ashore title="Vigie does not answer" footer={<Button icon="retry" working={asked.isFetching} onClick={() => void asked.refetch()}>Try again</Button>} />;
  }
  return (
    <Kit theme={theme}>
      <div className={css.page}>
        <header className={css.bar}>
          <Mark />
          {!data ? <b><Hole w={168} /></b> : <><b>{`As it was on ${on(data.at)}`}</b>{data.live && <span>{`Shared by ${data.live.by}`}</span>}<span className={css.end}>{`Ends ${on(data.ends)}`}</span></>}
        </header>
        <main className={css.body}>
          {data ? <Frozen page={data.page} title={data.title} span={[data.from, data.to]} /> : <Frozen />}
        </main>
      </div>
    </Kit>
  );
}
