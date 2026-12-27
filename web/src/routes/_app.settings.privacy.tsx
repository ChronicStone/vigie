import { createFileRoute } from "@tanstack/react-router";
import { dataPageFn } from "../fns/settings.ts";
import { Answer, Parts } from "../kit/index.ts";
import type { Data } from "../settings/data.ts";
import { useFn } from "../lib/api.ts";
import { Hidden } from "../settings/hidden.tsx";
import { LeftOut } from "../settings/left-out.tsx";
import { SharedCopies } from "../settings/shared-copies.tsx";

export const Route = createFileRoute("/_app/settings/privacy")({ component: PrivacyPage });

function PrivacyPage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => <Parts><Hidden data={data} /><LeftOut left={data?.leftOut} /><SharedCopies /></Parts>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}
