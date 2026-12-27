import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { z } from "@web/lib/search.ts";
import { statusPageFn } from "@web/fns/reliability.ts";
import { Ashore } from "../access/ashore.tsx";
import { Button, ButtonLink, Kit } from "../kit/index.ts";
import { useTheme } from "../shell/theme.ts";
import { StatusPage } from "../status/page.tsx";
import css from "../status/status.module.css";
import { headline } from "../status/words.ts";

export const Route = createFileRoute("/status")({ validateSearch: z.object({ project: z.string().optional().catch(undefined) }), component: Public });

function Public() {
  const { project } = Route.useSearch();
  const theme = useTheme();
  const asked = useQuery({ queryKey: ["status-page", project], queryFn: () => statusPageFn({ data: { project } }), refetchInterval: 60_000, retry: false });
  const model = asked.data;
  useEffect(() => { document.title = model ? `${headline(model)} · ${model.title}` : "Status"; }, [model]);
  if (model) return <Kit theme={theme}><div className={css.alone}><main><StatusPage model={model} now={asked.dataUpdatedAt} name="h1" /></main></div></Kit>;
  if (!asked.error) return <Kit theme={theme}><div className={css.alone} aria-busy="true" /></Kit>;
  const isPrivate = /private/.test(asked.error.message);
  return isPrivate ? <Ashore title="This status page is private" footer={<ButtonLink render={<a href="/login?next=/status" />}>Sign in</ButtonLink>} /> : <Ashore title="This page does not answer" footer={<Button icon="retry" working={asked.isFetching} onClick={() => void asked.refetch()}>Try again</Button>} />;
}
