/** The same as `cli/drivers.ts`: two packages, and neither has the other. */
/** What OpenTelemetry follows, by its name on npm. */
const DRIVERS = ["pg", "mysql2", "mysql", "mongodb", "mongoose", "ioredis", "redis", "knex", "tedious", "oracledb"];
export const driversIn = (dependencies: Record<string, string> = {}) => DRIVERS.filter((name) => name in dependencies);
