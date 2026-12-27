import { type Migration } from "./run.ts";

/** When Vigie itself could not hear: silence then says nothing about an app. */
export const HEARING: Migration<unknown> = {
  name: "when Vigie could not hear",
  up: (db) => db.exec("CREATE TABLE deaf (since INTEGER PRIMARY KEY, until INTEGER NOT NULL)"),
};
