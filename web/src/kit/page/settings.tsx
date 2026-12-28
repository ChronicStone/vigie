import { useState } from "react";
import { Block, Button, Chips, Counts, type Counted, DiskSquares, Editor, Filled, Hole, Line, Lines, Masked, MenuItem, NothingYet, Pad, RightLines, Segmented, Select, Setting, Sheet, Switch, type ThingProps, Things } from "../index.ts";

const LONG = "Maximilien-Théophile de la Rochefoucauld";
const PEOPLE = [{ name: "Inès Rochebrune", under: "ines@comptoir-lune.example", role: "Owner", seen: "2 min ago" }, { name: LONG, under: "maximilien.theophile.de.la.rochefoucauld@manufacture-des-trois-ecluses.example", role: "Reads everything, changes nothing", seen: "24 Dec, 09:07" }];
const WAYS: ThingProps[] = [{ icon: "provider", name: "Google", under: "comptoir-lune.example" }, { icon: "key", tone: "wrong", name: "Directory of Manufacture d'instruments de précision", under: "Refused since 24 Dec" }, { icon: "key", tone: "quiet", name: "Password", under: "Nobody" }];
const RIGHTS: [string, boolean[]][] = [["See them", [true, true]], ["Close and open them again", [true, false]], ["Stop a queue, start it again", [true, false]]];
const ROLES = [{ value: "owner", label: "Owner" }, { value: "reads", label: "Reads everything, changes nothing" }];
const CASES = [{ value: "there", label: "There" }, { value: "waits", label: "Waiting" }, { value: "none", label: "None" }] as const;
const HIDDEN: Counted[] = [
  { id: "1", name: "E-mail addresses", kind: "Always", n: "18,204", part: 1, open: () => {} },
  { id: "2", name: "customer.date_of_birth_as_written_on_the_identity_document", code: true, kind: "In code", n: "214", part: 0.012, open: () => {} },
  { id: "3", name: "Card numbers", kind: "Always", n: "0", part: 0 },
];
const FILES: Counted[] = [{ id: "a", name: "vigie/alerts.ts", code: true, kind: "14 alerts", open: () => {} }, { id: "p", name: "vigie/project.ts", code: true }];
const KEPT = [{ id: "1", before: "Signed in ines@comptoir-lune.example", after: "Signed in i***@comptoir-lune.example" }, { id: "2", field: "http.request.header.authorization", before: "Bearer 9f2c4e81b7a60d35", after: "Bearer [REDACTED]" }];
const QUERY = `select route, quantile(0.95)(took) as p95\nfrom requests\nwhere route = '/v1/organisations/:organisationId/warehouses/:warehouseId/reservations'\ngroup by route -- since 2.31.0`;

/** Settings: its things, what is set, its rights, its values; and short lists under the heads of their groups. */
export function Settings() {
  const [shown, setShown] = useState<(typeof CASES)[number]["value"]>("there");
  const [role, setRole] = useState("reads");
  const [on, setOn] = useState(true);
  const [domains, setDomains] = useState(["comptoir-lune.example", "manufacture-des-trois-ecluses.example", "lune.example"]);
  const [sql, setSql] = useState(QUERY);
  const waits = shown === "waits";
  return (
    <>
      <Sheet>
        <Block span={8} kind="people" title="People" meta={shown === "there" ? PEOPLE.length : undefined} actions={<Segmented label="Shown" options={CASES} value={shown} onChange={setShown} />}>
          {shown === "none" ? <NothingYet icon="people" action={<Button>Invite</Button>}>Nobody else yet</NothingYet> : <Things label="People" lanes={[400, 160, 90]} rows={waits ? undefined : PEOPLE} rowId={({ name }) => name} thing={({ name, under, role: held, seen }) => ({ who: name, name, under, lanes: [["Role", held], ["Seen", seen]], open: () => {}, menu: <MenuItem onSelect={() => {}}>Take away</MenuItem> })} />}
        </Block>
        <Block span={4} kind="key" title="Sign in">
          <Things label="Ways in" icon="key" rows={waits ? undefined : WAYS} rowId={({ name }) => name!} thing={(way) => ({ ...way, open: () => {} })} />
          <Setting name={waits ? <Hole w={120} /> : "New people are"}><Select label="Role" hideLabel options={ROLES} value={role} onChange={setRole} /></Setting>
          <Setting name="Tell the owners"><Switch hideLabel on={on} onChange={setOn}>Tell the owners</Switch></Setting>
        </Block>
        <Block kind="roles" title="Who may do what"><RightLines label="Who may do what" roles={ROLES.map(({ label }) => label)} rows={RIGHTS.map(([says, has]) => ({ id: says, says, has: waits ? undefined : has }))} /></Block>
        <Block span={4} kind="queue" title="Queues">
          <Lines headed={{ tone: "bad", count: 2, note: "worst 41 min" }} label="Blocked"><Line name="receipts.email" figure="14" bad onPress={() => {}} /><Line name="tallio.customer.sync" figure="2" bad onPress={() => {}} isOn /></Lines>
          <Lines headed={{ tone: "new", count: 11 }} label="Active"><Line name="paynest.payment.ingest" figure="170 ms" onPress={() => {}} /></Lines>
          <Lines headed={{ tone: "quiet", count: 1_204, isFolded: true }} label="Idle"><Line name="receipts.render" figure="0" onPress={() => {}} /></Lines>
        </Block>
        <Block span={4} kind="mail" title="Who may come in"><Pad><Chips label="Domains" hideLabel values={domains} onChange={setDomains} /></Pad></Block>
        <Block span={4} mark={6} title="Logs">
          <Filled tone={6} figure={waits ? undefined : "21.8 MB"} part={waits ? undefined : 0.19} aside={waits ? <Hole w={72} /> : "1.3 MB a day"} under={waits ? <Hole w={104} /> : "116 MB when full"} />
          <Setting quiet name="Kept for">{waits ? <Hole w={176} as="control" /> : <Select hideLabel label="Logs are kept for" options={[{ value: "90", label: "90 days" }]} value="90" onChange={() => {}} />}</Setting>
        </Block>
        <Block span={4} kind="database" tone="bad" title="Disk of ClickHouse"><Filled tall bad figure={waits ? undefined : "2.1 GB"} label="free of 80 GB" part={waits ? undefined : 0.97} /></Block>
        <Block span={4} mark="main" title="Prod"><Counts fine label="Files" rows={waits ? undefined : FILES} /></Block>
        <Block span={8} kind="hidden" title="Hidden"><Counts gauges label="Hidden" rows={waits ? undefined : HIDDEN} /></Block>
        <Block span={4} kind="logs" title="Written like this"><Masked label="Written like this" lines={waits ? undefined : KEPT} /></Block>
        <Block span={4} kind="service" title="Disk"><DiskSquares {...(waits ? {} : { own: { name: "Vigie", part: 0.04, says: "3.2 GB" }, other: { name: "Other", part: 0.61, says: "48.8 GB" } })} /></Block>
        <Block kind="database" title="A statement to write"><Editor value={sql} waiting={waits} onChange={setSql} /></Block>
      </Sheet>
    </>
  );
}
