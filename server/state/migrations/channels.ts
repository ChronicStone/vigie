import { sealChannel } from "../../lib/seal.ts";
import { type Migration } from "./run.ts";

export const SEALED_CHANNELS: Migration = {
  name: "addresses of channels, sealed",
  up(db) {
    // What a row held before is wiped too, not only let go.
    db.exec("PRAGMA secure_delete = ON");
    const change = db.query("UPDATE channels SET target = ?, secret = ? WHERE id = ?");
    for (const { id, target, secret } of db.query<{ id: string; target: string; secret: string | null }, []>("SELECT id, target, secret FROM channels").all()) change.run(sealChannel(target), secret && sealChannel(secret), id);
  },
};
