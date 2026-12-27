import { useState, type FormEvent } from "react";
import type { ScheduleFile } from "@server/api/schedules.ts";
import { addHeartbeatFn, dropHeartbeatFn, pauseHeartbeatFn, renewHeartbeatFn } from "@web/fns/sending.ts";
import { NumberField } from "../alerts/number-field.tsx";
import { Block, Button, Code, Confirm, CopyButton, Field, IconButton, Menu, MenuItem, MenuLine, Read, Select } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { useDo } from "../settings/again.tsx";
import { Wrong } from "../settings/bits.tsx";
import form from "../settings/settings.module.css";

const [MINUTE, HOUR, DAY] = [60, 3_600, 86_400];
const UNITS = { minutes: MINUTE, hours: HOUR, days: DAY };
const WHEN = [{ value: "every", label: "At an interval" }, { value: "daily", label: "Once a day" }, { value: "cron", label: "By a cron line" }, { value: "any", label: "At any time" }] as const;
type When = (typeof WHEN)[number]["value"];
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

type Made = { name: string; address: string; cron: string };
/** The address, once. Only its hash is kept. */
export function Address({ name, address, cron = "0 3 * * *", onDone }: Partial<Made> & Pick<Made, "name" | "address"> & { onDone: () => void }) {
  const line = `${cron}  /srv/backup.sh && curl -fsS ${address}`;
  return (
    <>
      <Block kind="clock" title={name} meta="shown once" ruled footer={<><CopyButton kind="primary" text={address}>Copy the address</CopyButton><Button kind="quiet" onClick={onDone}>Done</Button></>}>
        <code className={form.secret}><Read>{address}</Read></code>
      </Block>
      <Block kind="run" title="Call it at the end of the job" actions={<CopyButton kind="quiet" text={line}>Copy</CopyButton>}><Code lang="bash">{line}</Code></Block>
    </>
  );
}

export function NewHeartbeatRail({ env, onClose, onMade }: { env: string; onClose: () => void; onMade: (id: string) => void }) {
  const slim = useSlim();
  const [name, setName] = useState("");
  const [when, setWhen] = useState<When>("every");
  const [every, setEvery] = useState(1);
  const [unit, setUnit] = useState<keyof typeof UNITS>("hours");
  const [at, setAt] = useState("03:00");
  const [cron, setCron] = useState("");
  const [timezone, setTimezone] = useState(here);
  const [late, setLate] = useState(5);
  const [checked, setChecked] = useState(false);
  const [made, setMade] = useState<Made & { id: string }>();
  const add = useDo(addHeartbeatFn);
  if (made) return <Address {...made} onDone={() => onMade(made.id)} />;
  const [, hour, minute] = at.match(/^([01]?\d|2[0-3]):([0-5]\d)$/) ?? [];
  const line = when === "daily" ? `${Number(minute)} ${Number(hour)} * * *` : cron.trim();
  const send = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (!name.trim() || (when === "daily" && !hour) || (when === "cron" && !line)) return;
    const plan = when === "any" ? null : when === "every" ? { every: Math.round(every * UNITS[unit]) } : { cron: line, timezone: timezone.trim() || "UTC" };
    add.run({ name: name.trim(), environment: env, plan, grace: Math.round(late * MINUTE) }, ({ id, address }) => setMade({ id, name: name.trim(), address, cron: when === "daily" || when === "cron" ? line : "0 3 * * *" }));
  };
  return (
    <form noValidate onSubmit={send}>
      <Block kind="clock" title="New heartbeat" actions={!slim && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />} ruled footer={<Button type="submit" kind="primary" working={add.working}>Create</Button>}>
        <div className={form.fields}>
          <Field label="Name" placeholder="Nightly backup" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? "Fill this in" : undefined} />
          <Select label="Runs" options={WHEN} value={when} onChange={setWhen} />
          {when === "every" && <>
            <NumberField label="Every" value={every} onChange={setEvery} />
            <Select label="Unit" options={(["minutes", "hours", "days"] as const).map((value) => ({ value, label: value }))} value={unit} onChange={setUnit} />
          </>}
          {when === "daily" && <Field label="At" placeholder="03:00" inputMode="numeric" value={at} onValueChange={(next: string) => setAt(next)} error={checked && !hour ? "An hour such as 03:00" : undefined} />}
          {when === "cron" && <Field label="Cron line" mono placeholder="0 3 * * 1-5" value={cron} onValueChange={(next: string) => setCron(next)} error={checked && !line ? "Fill this in" : undefined} />}
          {(when === "daily" || when === "cron") && <Field label="Time zone" placeholder="Europe/Paris" value={timezone} onValueChange={(next: string) => setTimezone(next)} />}
          {when !== "any" && <NumberField label="May be late by" unit="min" zero value={late} onChange={setLate} />}
        </div>
        <Wrong>{add.wrong}</Wrong>
      </Block>
      {add.again}
    </form>
  );
}

/** What can be done to one: it stops being expected, its address changes, or it goes. */
export function useHeartbeat(name: string, beat: ScheduleFile["beat"]) {
  const [asking, setAsking] = useState<"address" | "remove">();
  const [address, setAddress] = useState("");
  const pause = useDo(pauseHeartbeatFn);
  const renew = useDo(renewHeartbeatFn);
  const drop = useDo(dropHeartbeatFn);
  if (!beat) return null;
  const { id, paused, fromSdk } = beat;
  const close = () => { setAsking(undefined); renew.reset(); drop.reset(); };
  return {
    address: address && <Address name={name} address={address} onDone={() => setAddress("")} />,
    actions: (
      <>
        <Button kind="quiet" working={pause.working} onClick={() => pause.run({ id, paused: !paused })}>{paused ? "Resume" : "Pause"}</Button>
        <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More about ${name}`} />}>
          {!fromSdk && <><MenuItem onSelect={() => setAsking("address")}>New address</MenuItem><MenuLine /></>}
          <MenuItem onSelect={() => setAsking("remove")}>Remove</MenuItem>
        </Menu>
      </>
    ),
    below: (
      <>
        <Wrong>{pause.wrong}</Wrong>
        <Confirm open={asking === "address"} onOpenChange={(open) => !open && close()} title={`New address for ${name}?`} action="Create a new one" keep="Keep this one" working={renew.working} onConfirm={() => renew.run({ id }, (next) => { close(); setAddress(next.address); })}>
          {renew.wrong || "The address it has now stops working at once."}
        </Confirm>
        <Confirm open={asking === "remove"} onOpenChange={(open) => !open && close()} title={`Remove ${name}?`} action="Remove" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, close)}>
          {drop.wrong || (fromSdk ? "Its runs and its alert go. It comes back the next time its Sentry SDK checks in." : "Its runs, its address and its alert go.")}
        </Confirm>
        {pause.again}{renew.again}{drop.again}
      </>
    ),
  };
}
