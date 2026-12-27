/** After an upgrade, what came before it is counted while Vigie runs, the last day first. The day before which it is not yet, for each. */
export const uncounted: { jobs: string | null; metrics: string | null } = { jobs: null, metrics: null };
