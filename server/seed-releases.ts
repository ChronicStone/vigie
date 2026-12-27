import { RELEASES } from "./seed-versions.ts";
import { db } from "./state/db.ts";

const HOUR = 3_600_000;
const SERVICES = ["shop-api", "shop-worker"];

/** The demo's releases, as its CI declared them, once. Checkout failed after one of them, fifteen days ago: it was taken back. */
export function seedReleases(environment: string, now: number) {
  if (db.query("SELECT 1 FROM deployments").get()) return;
  const add = db.query("INSERT INTO deployments (project_id, service, environment, version, at, declared_by, made_by) VALUES ('default', ?, ?, ?, ?, 'deploy, GitHub', ?)");
  const bad = new Date(now - 15 * 24 * HOUR).setHours(14, 8, 0, 0);
  const all = [...RELEASES.map(([version, ago, title, by]) => ({ version, at: now - ago * HOUR, title, by })), { version: "b7710e4c", at: bad, title: "Payments in the order they came", by: "Inès Roche" }, { version: "e55b2093", at: bad + 21 * 60_000, title: "Take back payments in the order they came", by: "Inès Roche" }];
  for (const [index, { version, at, title, by }] of all.toSorted((a, b) => a.at - b.at).entries()) {
    const commit = version + new Bun.CryptoHasher("sha1").update(version).digest("hex").slice(8);
    for (const service of SERVICES) add.run(service, environment, version, Math.round(at), JSON.stringify({ title, author: by, commit, branch: "main", url: `https://github.example/comptoir-lune/shop/actions/runs/${4180 + index * 17}`, source: "GitHub Actions" }));
  }
}
