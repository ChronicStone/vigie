/** The queue of this shop is a table, which nothing follows by itself. */
import { DatabaseSync } from "node:sqlite";
import { vigie } from "@vigiejs/sdk";

type Job = { order_id: string; tries: number; vigie: string | null };

const TRIES = 3;
const db = new DatabaseSync("shop.db");
db.exec("CREATE TABLE IF NOT EXISTS jobs (order_id TEXT PRIMARY KEY, tries INTEGER DEFAULT 0, due INTEGER, vigie TEXT, note TEXT)");

export function addJob(order: string) {
  db.prepare("INSERT INTO jobs (order_id, due, vigie) VALUES (?, ?, ?)").run(order, Date.now(), vigie.carrier() ?? null);
}

async function ship(order: string) {
  const answer = await fetch(`${process.env.PARCELO_URL}/labels`, { method: "POST", body: JSON.stringify({ order }) });
  if (!answer.ok) throw new Error(`Parcelo answered ${answer.status}`);
  let note = "";
  for await (const words of vigie.call("Wordsmith", { operation: "notes.write" }, () => write(order))) note += words;
  db.prepare("UPDATE jobs SET note = ? WHERE order_id = ?").run(note, order);
}

/** What a model says comes word by word. */
async function* write(order: string) {
  const { body } = await fetch(`${process.env.PARCELO_URL}/notes`, { method: "POST", body: JSON.stringify({ order }) });
  yield* body!.pipeThrough(new TextDecoderStream());
}

async function work({ order_id: order, tries, vigie: from }: Job) {
  const attempt = tries + 1;
  const about = { queue: "parcels", id: `parcel:${order}`, attempt, last: attempt === TRIES, about: `order:${order}`, from: from ?? undefined };
  try {
    await vigie.run("parcels.ship", about, () => ship(order));
    db.prepare("DELETE FROM jobs WHERE order_id = ?").run(order);
  } catch {
    db.prepare("UPDATE jobs SET tries = ?, due = ? WHERE order_id = ?").run(attempt, attempt < TRIES ? Date.now() + 300 : null, order);
  }
}

let isOpen = true;
async function loop() {
  while (isOpen) {
    const jobs = db.prepare("SELECT * FROM jobs WHERE due <= ? LIMIT 10").all(Date.now()) as Job[];
    await Promise.all(jobs.map(work));
    await new Promise((next) => setTimeout(next, 100));
  }
}
const working = loop();

/** Ends once the jobs in hand are done. */
export async function stopWork() {
  isOpen = false;
  await working;
}
