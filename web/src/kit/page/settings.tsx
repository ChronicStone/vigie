import { useState } from "react";
import { Block, Button, Card, CardPart, Cards, Chips, Counts, DiskSquares, Dots, Editor, Face, Field, Filled, Head, Hole, Line, Lines, Masked, MenuItem, Nothing, Opens, Pad, Parts, PixelIcon, Rows, Segmented, Select, Setting, Sheet, Switch, Tools, Total, Value, type Column, type Counted } from "../index.ts";

type Person = { id: string; name: string; address: string; role: string; seen: string; isNew?: boolean };
const PEOPLE: Person[] = [
  { id: "1", name: "Inès Rochebrune", address: "ines@comptoir-lune.example", role: "Owner", seen: "2 min ago" },
  { id: "2", name: "Maximilien-Théophile de la Rochefoucauld", address: "maximilien.theophile.de.la.rochefoucauld@manufacture-des-trois-ecluses.example", role: "Reads everything, changes nothing", seen: "24 Dec, 09:07" },
  { id: "3", name: "Yuna Park", address: "yuna@comptoir-lune.example", role: "Asks to come in", seen: "", isNew: true },
];
const ROLES = [{ value: "owner", label: "Owner" }, { value: "reads", label: "Reads everything, changes nothing" }];
const COLUMNS: Column<Person>[] = [
  { head: "Name", width: "minmax(200px, 1.4fr)", mid: "minmax(0, 1fr)", cell: ({ name, address, isNew }) => <Face name={name} under={address} asks={isNew} />, waits: <Face name={undefined} /> },
  { head: "Role", width: "minmax(150px, 1fr)", slim: "under", cell: ({ role }) => role },
  { head: "Seen", width: "120px", mid: false, align: "end", cell: ({ seen }) => seen },
  { head: "More", isBare: true, width: "48px", align: "end", cell: ({ name }) => <Dots label={`More for ${name}`}><MenuItem onSelect={() => {}}>Take away</MenuItem></Dots> },
];
type Right = { id: string; says: string; has: readonly string[] };
const RIGHTS: Right[] = [
  { id: "see", says: "See them", has: ["owner", "reads"] },
  { id: "close", says: "Close and open them again", has: ["owner"] },
  { id: "stop", says: "Stop a queue, start it again", has: ["owner"] },
];
const HELD: Column<Right>[] = [
  { head: "May", width: "minmax(0, 1fr)", cell: ({ says }) => says },
  ...ROLES.map(({ value, label }): Column<Right> => ({ head: label, width: "minmax(0, 120px)", align: "end", cell: ({ has }) => (has.includes(value) ? "Yes" : "") })),
];
const CASES = [{ value: "there", label: "There" }, { value: "waits", label: "Waiting" }, { value: "none", label: "None" }] as const;
const HIDDEN: Counted[] = [
  { id: "1", name: "E-mail addresses", kind: "Always", n: "18,204", part: 1, open: () => {} },
  { id: "2", name: "customer.date_of_birth_as_written_on_the_identity_document", code: true, kind: "In code", n: "214", part: 0.012, open: () => {} },
  { id: "3", name: "Card numbers", kind: "Always", n: "0", part: 0 },
];
const FILES: Counted[] = [{ id: "a", name: "vigie/alerts.ts", code: true, kind: "14 alerts", open: () => {} }, { id: "p", name: "vigie/project.ts", code: true }];
const KEPT = [{ id: "1", before: "Signed in ines@comptoir-lune.example", after: "Signed in i***@comptoir-lune.example" }, { id: "2", field: "http.request.header.authorization", before: "Bearer 9f2c4e81b7a60d35", after: "Bearer [REDACTED]" }];
const QUERY = `select route, quantile(0.95)(took) as p95\nfrom requests\nwhere route = '/v1/organisations/:organisationId/warehouses/:warehouseId/reservations'\ngroup by route -- since 2.31.0`;

/** Settings: its parts, its rows, its values, what opens; and short lists under the heads of their groups. */
export function Settings() {
  const [shown, setShown] = useState<(typeof CASES)[number]["value"]>("there");
  const [role, setRole] = useState("reads");
  const [on, setOn] = useState(true);
  const [domains, setDomains] = useState(["comptoir-lune.example", "manufacture-des-trois-ecluses.example", "lune.example"]);
  const [sql, setSql] = useState(QUERY);
  const waits = shown === "waits";
  return (
    <>
      <Cards>
        <Tools end={<Button kind="primary">Invite</Button>}><Field label="Find a person" hideLabel icon="search" placeholder="Find a person" /><Segmented label="Shown" options={CASES} value={shown} onChange={setShown} /></Tools>
        {shown === "none" ? <Nothing action={<Button>Invite</Button>}>Nobody else yet</Nothing> : <Rows size="face" label="People" columns={COLUMNS} rows={waits ? undefined : PEOPLE} rowId={({ id }) => id} open={() => () => {}} asks={({ isNew }) => Boolean(isNew)} />}
        <CardPart title="Sign in" side="until somebody says another" act={<Button kind="act">Add one</Button>}>
          <Card>
            <Value name={waits ? <Hole w={120} /> : "New people are"}><Select label="Role" hideLabel quiet options={ROLES} value={role} onChange={setRole} /></Value>
            <Value name="Tell the owners when somebody signs in from a place where nobody was before"><Switch hideLabel on={on} onChange={setOn}>Tell the owners</Switch></Value>
          </Card>
          <Card>
            <Opens mark={<PixelIcon kind="provider" plain />} name={waits ? undefined : "Google"} side="comptoir-lune.example" state="On" tone="lit" />
            <Opens mark={<PixelIcon kind="key" plain />} name={waits ? undefined : "Directory of Manufacture d'instruments de précision"} state="Refused since 24 Dec" tone="bad" />
            <Opens time="14:32" name={waits ? undefined : "Inès Rochebrune changed the role of Yuna Park"} state="Owner" />
          </Card>
        </CardPart>
        <CardPart title="Disk"><Card><Total value={waits ? <Hole w={72} as="figure" /> : "1.1 GB"} unit="now" side={waits ? <Hole w={176} /> : "4.2 GB when full, of 401 GB"} parts={waits ? [] : [{ kind: "traces", value: 609 }, { kind: "logs", value: 212 }, { kind: "metrics", value: 90 }, { kind: "totals", value: 148 }]} may={4_200} /></Card></CardPart>
        <CardPart title="Who may do what"><Rows size="check" most={Infinity} label="Who may do what" columns={HELD} rows={waits ? undefined : RIGHTS} rowId={({ id }) => id} /></CardPart>
      </Cards>
      <Sheet>
        <Parts span={4}><Head name={waits ? undefined : PEOPLE[1]!.name} under={PEOPLE[1]!.address} ><Button>Rename</Button></Head><Card><Value name="Role"><b>Owner</b></Value></Card></Parts>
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
