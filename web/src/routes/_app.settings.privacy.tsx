import { createFileRoute } from "@tanstack/react-router";
import { dataPageFn } from "../fns/settings.ts";
import { Answer, Cards } from "../kit/index.ts";
import type { Data } from "../settings/data.ts";
import { useFn } from "../lib/api.ts";
import { Hidden } from "../settings/hidden.tsx";
import { LeftOut } from "../settings/left-out.tsx";
import { SharedCopies } from "../settings/shared-copies.tsx";

export const Route = createFileRoute("/_app/settings/privacy")({ component: PrivacyPage });

function PrivacyPage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => <Cards grows><Hidden data={data} /><LeftOut left={data?.leftOut} /><SharedCopies /></Cards>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}
