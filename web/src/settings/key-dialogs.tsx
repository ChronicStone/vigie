import { useState } from "react";
import type { KeyRow } from "@server/api/keys-page.ts";
import { PERMISSIONS } from "../access/rights.ts";
import { forBuild } from "../lib/site-key.ts";
import { addTokenFn, dropTokenFn, renewTokenFn } from "../fns/admin.ts";
import { keyCallsFn, type keysPageFn } from "../fns/settings.ts";
import { Button, Chips, Code, Confirm, CopyButton, Field, MenuItem, PixelIcon, Select } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { labelIn, type Project } from "./access.ts";
import { useDo } from "./again.tsx";
import css from "./form.module.css";
import { Facts, FormDialog, Give, ReadDialog } from "./form.tsx";
import { PlaceFields, type Place } from "./reach-fields.tsx";
import { counted, date, inWords, longFor, moment } from "./words.ts";

export type Keys = Awaited<ReturnType<typeof keysPageFn>>;
type Kind = KeyRow["kind"];
const DOES: Record<Kind, string> = { ingest: "Sends telemetry", browser: "Sends telemetry, from a page", api: "Reads", mcp: "Reads", deploy: "Declares releases" };
const applies = (permissions: KeyRow["permissions"]) => permissions.includes("project:manage");
export function doesOf({ kind, permissions }: Pick<KeyRow, "kind" | "permissions">) {
  if (kind !== "api" && kind !== "mcp") return DOES[kind];
  return applies(permissions) ? "Applies the definitions" : permissions.some((right) => right.endsWith(":write")) ? "Reads and changes" : DOES[kind];
}

export function whereOf({ project, environments }: Pick<KeyRow, "project" | "environments">, projects: readonly Project[]) {
  const on = projects.find(({ id }) => id === project);
  const names = environments?.map((key) => labelIn(on, key)) ?? on?.environments.map(({ label }) => label) ?? [];
  return [...(projects.length > 1 ? [on?.name ?? project] : []), ...(environments || projects.length < 2 ? names : [])].join(", ");
}
export const hasStopped = ({ revoked, expires }: KeyRow, now: number) => revoked !== null || (expires !== null && expires <= now);

/** How it is given to what uses it: only beside a new key. Afterwards Vigie has no more than its hash, and a line with half a key works nowhere. */
function lineFor({ kind, applied, secret }: Made, { url, ingest }: Pick<Keys, "url" | "ingest">) {
  if (applied) return `VIGIE_URL="${url}"\nVIGIE_TOKEN="${secret}"\nnpx @vigiejs/cli apply`;
  if (kind === "ingest") return `OTEL_EXPORTER_OTLP_ENDPOINT="${ingest}"\nOTEL_EXPORTER_OTLP_HEADERS="authorization=${secret}"`;
  if (kind === "browser") return forBuild(url, secret);
  if (kind === "deploy") return `VIGIE_URL="${url}"\nVIGIE_DEPLOY_TOKEN="${secret}"\nnpx @vigiejs/cli deploy`;
  return `claude mcp add --transport http vigie ${url}/mcp \\\n  --header "authorization: Bearer ${secret}"`;
}

type Made = { name: string; kind: Kind; applied: boolean; secret: string; /** Of the one it replaces. */ oldUntil?: number };
/** The key itself, once. Only its hash is kept. */
function Secret({ made, data, onClose }: { made: Made; data: Keys; onClose: () => void }) {
  const text = lineFor(made, data);
  return (
    <ReadDialog title={made.name} mark={<PixelIcon kind="key" size={18} plain />} onClose={onClose} actions={<><Button kind="quiet" onClick={onClose}>Done</Button><CopyButton kind="primary" text={made.secret}>Copy the key</CopyButton></>}>
      <Give label="Shown once">{made.secret}</Give>
      {made.oldUntil !== undefined && <Facts rows={[["The old one", `Works to ${inWords(made.oldUntil)}`]]} />}
      <div className={css.shown}><span>Use it</span><div className={css.code}><Code lang={made.kind === "browser" || made.kind === "ingest" ? "env" : "bash"}>{text}</Code></div></div>
    </ReadDialog>
  );
}

export function KeyDialog({ row, data, onClose }: { row: KeyRow; data: Keys; onClose: () => void }) {
  const { id, kind, name, prefix, permissions, used, ip, by, at, browser, asked, replaced, expires, revoked } = row;
  const [asking, setAsking] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const isReader = kind === "api" || kind === "mcp";
  const { data: calls } = useFn(keyCallsFn, { id }, { enabled: isReader });
  const renew = useDo(renewTokenFn);
  const drop = useDo(dropTokenFn);
  const now = useNow();
  const project = data.projects.find((one) => one.id === row.project);
  const environments = row.environments?.map((key) => labelIn(project, key)).join(", ");
  const stopped = hasStopped(row, now);
  if (made) return <Secret made={made} data={data} onClose={onClose} />;
  // The old one goes on for a day, so what uses it can change over without stopping.
  const replace = () => renew.run({ id }, (next) => setMade({ name, kind, applied: applies(permissions), secret: next.secret, oldUntil: next.oldUntil }));
  return (
    <>
      <ReadDialog title={name} mark={<PixelIcon kind="key" size={18} plain />} more={!stopped && <MenuItem onSelect={() => setAsking(true)}>Revoke</MenuItem>} onClose={onClose} wrong={renew.wrong} actions={<>{!stopped && !replaced && <Button working={renew.working} onClick={replace}>Replace</Button>}<Button kind="primary" onClick={onClose}>Done</Button></>}>
        <Facts rows={[
          ["Key", <code key="key" className={css.mono}>{prefix}</code>],
          ["Does", doesOf(row)],
          ["Where", `${project?.name ?? row.project}, ${environments ?? "every environment"}`],
          browser && ["From", browser.origins.join(", ")],
          browser?.services && ["Services", browser.services.join(", ")],
          asked[0] && ["Not in the list", `${asked.map((one) => one.name).join(", ")}. Kept as ${asked[0].given}. ${moment(asked[0].at)}`],
          browser && ["At most", `${counted(browser.perMinute, "request")} a minute`],
          ["Last used", used === null ? "Never" : `${moment(used)}${ip ? `, from ${ip}` : ""}`],
          isReader && ["In 24 hours", calls ? counted(calls.calls, "call") : ""],
          ["Made", `${date(at)}${by ? `, by ${by}` : ""}`],
          replaced && !stopped && ["Replaced", "A newer key took over"],
          revoked !== null ? ["Revoked", moment(revoked)] : expires !== null && [stopped ? "Ended" : "Ends", moment(expires)],
        ]} />
        {isReader && <div className={css.shown}><span>{counted(permissions.length, "right")}</span><ul className={css.people}>{permissions.map((right) => <li key={right}><span>{PERMISSIONS[right].says}</span></li>)}</ul></div>}
      </ReadDialog>
      <Confirm open={asking} onOpenChange={(open) => { setAsking(open); drop.reset(); }} title={`Revoke ${name}?`} action="Revoke" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, onClose)}>
        {drop.wrong || (used === null ? "Nothing ever used it." : `What uses it stops now. It was last used ${inWords(used)}${ip ? `, from ${ip}` : ""}.`)}
      </Confirm>
      {renew.again}{drop.again}
    </>
  );
}

const CHOICES = [{ value: "ingest", label: "Sends telemetry" }, { value: "browser", label: "Sends from a web page" }, { value: "read", label: "Reads" }, { value: "write", label: "Reads and changes" }, { value: "deploy", label: "Declares releases" }, { value: "apply", label: "Applies definitions" }] as const;
type Choice = (typeof CHOICES)[number]["value"];
const ALWAYS = "always";

export function NewKey({ data, onClose }: { data: Keys; onClose: () => void }) {
  const [name, setName] = useState("");
  const [does, setDoes] = useState<Choice>("ingest");
  const [place, setPlace] = useState<Place>({ project: data.projects[0]?.id ?? null, environments: null });
  const [sites, setSites] = useState<readonly string[]>([]);
  const [services, setServices] = useState<readonly string[]>([]);
  const [perMinute, setPerMinute] = useState("1000");
  const [checked, setChecked] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const make = useDo(addTokenFn);
  const isSender = does === "ingest" || does === "browser";
  const { mostDays } = data;
  const lives = [...[30, 90, 365].filter((days) => mostDays === null || days <= mostDays).map((days) => ({ value: String(days), label: longFor(days) })), ...(isSender || mostDays === null ? [{ value: ALWAYS, label: "Always" }] : [])];
  const usual = isSender ? ALWAYS : (lives.findLast(({ value }) => Number(value) <= 90) ?? lives[0])?.value;
  const [life, setLife] = useState<string>();
  const chosen = lives.some(({ value }) => value === life) ? life! : (usual ?? ALWAYS);
  if (made) return <Secret made={made} data={data} onClose={onClose} />;

  const missing = (is: unknown) => (checked && !is ? "Fill this in" : undefined);
  const send = () => {
    setChecked(true);
    if (!name.trim() || (does === "browser" && !sites.length)) return;
    const scope = does === "write" || does === "apply" ? does : "read";
    const kind = does === "read" || does === "write" || does === "apply" ? "api" : does;
    make.run(
      { kind, name: name.trim(), scope, project: place.project ?? undefined, environment: place.environments?.[0], days: chosen === ALWAYS ? null : Number(chosen), ...(does === "browser" && { sites: [...sites], ...(services.length && { services: [...services] }), perMinute: Number(perMinute) }) },
      ({ secret }) => setMade({ name: name.trim(), kind, applied: scope === "apply", secret }),
    );
  };
  return (
    <>
      <FormDialog title="Add a key" save="Create" working={make.working} wrong={make.wrong} onSave={send} onClose={onClose}>
        <Field label="Name" placeholder="shop-api" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={missing(name.trim())} />
        <Select label="Does" options={CHOICES} value={does} onChange={setDoes} />
        {does === "browser" && <>
          <Chips label="From these sites" placeholder="https://comptoir-lune.example" values={sites} onChange={setSites} error={missing(sites.length)} />
          <Chips label="Services" placeholder={name.trim() || "shop-web"} values={services} onChange={setServices} />
          <Field label="At most" inputMode="numeric" unit="requests a minute" value={perMinute} onValueChange={(next: string) => setPerMinute(next.replace(/\D/g, ""))} />
        </>}
        <PlaceFields place={place} onChange={setPlace} projects={data.projects} />
        <Select label="Works for" options={lives} value={chosen} onChange={setLife} />
      </FormDialog>
      {make.again}
    </>
  );
}
