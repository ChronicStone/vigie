import { useState } from "react";
import type { SharedPage } from "@server/api/snapshot-pages.ts";
import { shareFn, sharingFn } from "@web/fns/sharing.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { useOwnLink } from "../shell/bar.tsx";
import { Button, Dialog, Select, Segmented, Switch, useCopied } from "../kit/index.ts";

const KEPT = [1, 7, 30, 90, 365];
const spoken = (days: number) => (days === 365 ? "1 year" : times(days, "day"));

/**
 * "Copy link", on any page that can be frozen. It copies the live address, or a copy of the page as it is now that
 * someone else can open. Where the organisation shares nothing, it is a plain copy of the address.
 */
export function ShareButton({ page, what }: { page: SharedPage; /** "this trace" */ what: string }) {
  const { env, from, to } = useScope();
  useOwnLink();
  const [open, setOpen] = useState(false);
  const [said, copy] = useCopied();
  const rules = useFn(sharingFn, { env }, { staleTime: 60_000, refetchInterval: false }).data;
  if (!rules?.on) return <Button onClick={() => copy(location.href)}>{said || "Copy link"}</Button>;
  return (
    <>
      <Button onClick={() => setOpen(true)}>{said || "Copy link"}</Button>
      <Choices key={String(open)} open={open} onOpenChange={setOpen} what={what} rules={rules} onLive={() => { copy(location.href); setOpen(false); }} onCopied={copy} ask={{ page, env, from: Math.floor(from), to: Math.ceil(to) }} />
    </>
  );
}

type Rules = NonNullable<ReturnType<typeof useFn<typeof sharingFn>>["data"]>;
function Choices({ open, onOpenChange, what, rules, ask, onLive, onCopied }: { open: boolean; onOpenChange: (open: boolean) => void; what: string; rules: Rules; ask: { page: SharedPage; env: string; from: number; to: number }; onLive: () => void; onCopied: (address: Promise<string>) => void }) {
  const [audience, setAudience] = useState<"team" | "anyone">("team");
  const [people, setPeople] = useState(false);
  const [days, setDays] = useState(String(rules.days));
  const share = useAct(shareFn);
  const kept = [...new Set([...KEPT.filter((each) => each < rules.mostDays), rules.days, rules.mostDays])].toSorted((a, b) => a - b);
  const freeze = () => {
    const made = share.mutateAsync({ ...ask, audience, days: Number(days), people: people && audience === "team" ? "shown" : "hidden" });
    onCopied(made.then(({ address }) => new URL(new URL(address).pathname, location.origin).href));
    // What refused it stands in the dialog.
    made.then(() => onOpenChange(false), () => {});
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} kind="provider" title={`Share ${what} as it is now`} description={share.error ? errorText(share.error) : undefined} actions={<><Button kind="quiet" onClick={onLive}>Copy the live address</Button><Button kind="primary" working={share.isPending} onClick={freeze}>Copy link</Button></>}>
      {rules.anyone && <Segmented label="Who can open it" options={[{ value: "team", label: "The team" }, { value: "anyone", label: "Anyone with the link" }]} value={audience} onChange={setAudience} />}
      <Select label="Until" options={kept.map((each) => ({ value: String(each), label: spoken(each) }))} value={days} onChange={setDays} />
      {rules.people && <Switch on={people && audience === "team"} disabled={audience === "anyone"} onChange={setPeople}>Show who people are</Switch>}
    </Dialog>
  );
}
