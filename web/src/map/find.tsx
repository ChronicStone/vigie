import { Button, IconButton, Pick } from "../kit/index.ts";
import type { City } from "./city.ts";

const GROUPS = { service: "Services", queue: "Queues", worker: "Workers", database: "Databases", cache: "Caches", provider: "Providers", caller: "Callers" } as const;

/** Any block of the map, by its name: the view goes to it. */
export function FindPlace({ city, small, onFind }: { /** On a phone it is a square. */ small: boolean; city: City; onFind: (id: string) => void }) {
  const all = [...city.blocks.values()].flatMap(({ id, name, holds, rows }) => [{ id, label: name }, ...rows.filter((row) => row.id.startsWith("queue:") && holds.includes(row.id)).map((row) => ({ id: row.id, label: row.name, mono: true }))]).filter(({ id }) => id.split(":")[0]! in GROUPS);
  const groups = Object.entries(GROUPS).flatMap(([kind, label]) => { const items = all.filter(({ id }) => id.startsWith(`${kind}:`)); return items.length ? [{ label, items }] : []; });
  return <Pick label="Find on the map" value="" hint="Find a service, a queue" groups={groups} chosen={NONE} onChoose={onFind} empty="Nothing by this name" trigger={small ? <IconButton icon="search" label="Find" /> : <Button icon="search">Find</Button>} />;
}
const NONE = new Set<string>();
