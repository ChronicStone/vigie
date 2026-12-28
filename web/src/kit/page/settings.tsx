import { useState } from "react";
import { Bar, Block, Button, Card, Chips, Dots, Editor, Empty, Face, Field, Has, Head, Hole, Line, Lines, MenuItem, Opens, Pad, Parts, PixelIcon, Rows, Segmented, Select, Sheet, Switch, Tag, Value, type Column } from "../index.ts";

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
type Right = { id: string; group: string; says: string; has: readonly string[] };
const RIGHTS: Right[] = [
  { id: "see", group: "Issues", says: "See them", has: ["owner", "reads"] },
  { id: "close", group: "Issues", says: "Close and open them again", has: ["owner"] },
  { id: "stop", group: "Queues and everything that runs by itself", says: "Stop a queue, start it again", has: ["owner"] },
];
const HELD: Column<Right>[] = [
  { head: "May", width: "minmax(0, 1fr)", cell: ({ says }) => says },
  ...ROLES.map(({ value, label }): Column<Right> => ({ head: label, under: value === "owner" ? "2 people" : "You", width: "minmax(0, 120px)", align: "end", cell: ({ has }) => <Has on={has.includes(value)}>{label}</Has> })),
];
const CASES = [{ value: "there", label: "There" }, { value: "waits", label: "Waiting" }, { value: "none", label: "None" }] as const;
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
      <Parts>
        <Block list title="People">
          <Bar end={<Button kind="primary">Invite</Button>}><Field label="Find a person" hideLabel icon="search" placeholder="Find a person" /><Segmented label="Shown" options={CASES} value={shown} onChange={setShown} /></Bar>
          {shown === "none" ? <Empty kind="people" action={<Button>Invite</Button>}>Nobody else yet</Empty> : <Rows label="People" columns={COLUMNS} rows={waits ? undefined : PEOPLE} rowId={({ id }) => id} open={() => () => {}} asks={({ isNew }) => Boolean(isNew)} />}
        </Block>
        <Block kind="lock" title="Sign in" actions={<Button>Add one</Button>}>
          <Card>
            <Value name={waits ? <Hole w={120} /> : "New people are"} side="until somebody says another"><Select label="Role" hideLabel options={ROLES} value={role} onChange={setRole} /></Value>
            <Value name="Tell the owners when somebody signs in from a place where nobody was before"><Switch hideLabel on={on} onChange={setOn}>Tell the owners</Switch></Value>
          </Card>
          <Card>
            <Opens mark={<PixelIcon kind="provider" plain />} name={waits ? undefined : "Google"} side="comptoir-lune.example" state="On" tone="lit" />
            <Opens mark={<PixelIcon kind="provider" plain />} name={waits ? undefined : "Comptoir Lune"} under="comptoir-lune.example, manufacture-des-trois-ecluses.example" state="4 people" tag={<Tag tone="warn">Required</Tag>} />
            <Opens mark={<PixelIcon kind="key" plain />} name={waits ? undefined : "Directory of Manufacture d'instruments de précision"} state="Refused since 24 Dec" tone="bad" />
            <Opens time="14:32" name={waits ? undefined : "Inès Rochebrune changed the role of Yuna Park"} state="Owner" />
          </Card>
        </Block>
        <Block list kind="lock" title="Who may do what"><Rows size="line" most={Infinity} label="Who may do what" columns={HELD} rows={waits ? undefined : RIGHTS} rowId={({ id }) => id} band={({ group }) => group} /></Block>
        <Block kind="key" title="Keys"><Empty kind="key" action={<Button>New key</Button>}>No key yet</Empty></Block>
        <Block kind="clock" title="Kept"><Card>
          <Value name="Traces" side="17.3 MB a day" fill={waits ? { tone: 1 } : { value: 609, of: 609, tone: 1, now: "609 MB now", whole: "609 MB when full" }}><Select label="Kept for" hideLabel options={[{ value: "30", label: "30 days" }]} value="30" onChange={() => {}} /></Value>
          <Value name="Totals" side="3.3 MB a day" fill={waits ? { tone: 7 } : { value: 148, of: 1331, tone: 7, now: "148 MB now", whole: "1.3 GB when full" }}><Select label="Kept for" hideLabel options={[{ value: "400", label: "400 days" }]} value="400" onChange={() => {}} /></Value>
        </Card></Block>
      </Parts>
      <Sheet>
        <Parts span={4}><Head name={waits ? undefined : PEOPLE[1]!.name} under={PEOPLE[1]!.address} actions={<Button>Rename</Button>}><Card><Value name="Role"><b>Owner</b></Value></Card></Head></Parts>
        <Block span={4} kind="queue" title="Queues">
          <Lines headed={{ tone: "bad", count: 2, note: "worst 41 min" }} label="Blocked"><Line name="receipts.email" figure="14" bad onPress={() => {}} /><Line name="tallio.customer.sync" figure="2" bad onPress={() => {}} isOn /></Lines>
          <Lines headed={{ tone: "new", count: 11 }} label="Active"><Line name="paynest.payment.ingest" figure="170 ms" onPress={() => {}} /></Lines>
          <Lines headed={{ tone: "quiet", count: 1_204, isFolded: true }} label="Idle"><Line name="receipts.render" figure="0" onPress={() => {}} /></Lines>
        </Block>
        <Block span={4} kind="mail" title="Who may come in"><Pad><Chips label="Domains" hideLabel values={domains} onChange={setDomains} /></Pad></Block>
        <Block kind="database" title="A statement to write"><Editor value={sql} waiting={waits} onChange={setSql} /></Block>
      </Sheet>
    </>
  );
}
