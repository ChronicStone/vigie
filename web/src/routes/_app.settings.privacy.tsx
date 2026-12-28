import { createFileRoute } from "@tanstack/react-router";
import { dataPageFn } from "../fns/settings.ts";
import { Answer, Parts, Sheet } from "../kit/index.ts";
import type { Data } from "../settings/data.ts";
import { useFn } from "../lib/api.ts";
import { Hidden, Written } from "../settings/hidden.tsx";
import { LeftOut } from "../settings/left-out.tsx";
import { SharedCopies } from "../settings/shared-copies.tsx";

export const Route = createFileRoute("/_app/settings/privacy")({ component: PrivacyPage });

function PrivacyPage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => <Sheet><Written data={data} /><Parts span={6}><Hidden hidden={data?.hidden} /></Parts><Parts span={6}><LeftOut left={data?.leftOut} /><SharedCopies /></Parts></Sheet>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}
