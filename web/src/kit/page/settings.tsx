import { useState } from "react";
import { Block, Button, Card, Chips, Dots, Editor, Face, Field, Head, Hole, Line, Lines, MenuItem, Nothing, Opens, Pad, Part, Parts, PixelIcon, Rows, Segmented, Select, Sheet, Switch, Tag, Tools, Value, type Column } from "../index.ts";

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
        <Part title="People" tools={<Tools end={<Button kind="primary">Invite</Button>}><Segmented label="Shown" options={CASES} value={shown} onChange={setShown} /><Field label="Find a person" hideLabel icon="search" placeholder="Find a person" /></Tools>}>
          {shown === "none" ? <Nothing action={<Button>Invite</Button>}>Nobody else yet</Nothing> : <Rows label="People" columns={COLUMNS} rows={waits ? undefined : PEOPLE} rowId={({ id }) => id} open={() => <button type="button" />} asks={({ isNew }) => Boolean(isNew)} size="face" />}
        </Part>
        <Part title="Sign in" count={3} side="for everyone" act={<Button>Add one</Button>}>
          <Card>
            <Value name={waits ? <Hole w={120} /> : "New people are"} side="until somebody says another"><Select label="Role" hideLabel options={ROLES} value={role} onChange={setRole} /></Value>
            <Value name="Tell the owners when somebody signs in from a place where nobody was before"><Switch hideLabel on={on} onChange={setOn}>Tell the owners</Switch></Value>
          </Card>
          <Card>
            <Opens mark={<PixelIcon kind="provider" plain />} name={waits ? undefined : "Google"} side="comptoir-lune.example" state="On" tone="lit" />
            <Opens mark={<PixelIcon kind="key" plain />} name={waits ? undefined : "Directory of Manufacture d'instruments de précision"} state="Refused since 24 Dec" tone="bad" />
            <Opens time="14:32" name={waits ? undefined : "Inès Rochebrune changed the role of Yuna Park"} state="Owner" />
          </Card>
        </Part>
        <Part title="Keys"><Nothing action={<Button>New key</Button>}>No key yet</Nothing></Part>
      </Parts>
      <Sheet>
        <Block span={4} title="Somebody"><Pad><Head face name={waits ? undefined : PEOPLE[1]!.name} under={PEOPLE[1]!.address}><Tag tone="quiet">Owner</Tag></Head></Pad></Block>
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
