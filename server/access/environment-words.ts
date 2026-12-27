import { type Database } from "bun:sqlite";

/** What V1 called these three on screen. Any other name is shown as it is. */
const LABELS: Record<string, string> = { PRD: "Prod", STG: "Test", DEV: "Local" };
export const labelFor = (environment: string) => LABELS[environment] ?? environment;
/** What the pages of a project call one of its environments. Its key is what events carry, and is on no page. */
export const labelOf = (db: Database, project: string, environment: string) => db.query<{ label: string }, [string, string]>("SELECT label FROM environment WHERE project_id = ? AND key = ?").get(project, environment)?.label ?? labelFor(environment);
