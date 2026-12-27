import { type Migration } from "./run.ts";

/** How the queue of an app stood when it last said so: how many wait, its switches and its clocks. */
export const STANDS: Migration = {
  name: "how the queues of an app stand",
  up: (db) =>
    db.exec(`
CREATE TABLE queue_stands (
  project_id TEXT NOT NULL,
  environment TEXT NOT NULL,
  service TEXT NOT NULL,
  at INTEGER NOT NULL,
  said TEXT NOT NULL,
  PRIMARY KEY (project_id, environment, service)
);
`),
};
