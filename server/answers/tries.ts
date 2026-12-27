/** Said by a try that is followed by another. */
export const GOES_ON = ["RETRY", "WAIT", "AGAIN", "LEASE_LOST", "REQUEUED"] as const;
/** Said by a try that failed without its job having failed: it is put back, or somebody stopped it. */
export const NOT_FAILED = [...GOES_ON, "SKIP", "SKIPPED", "CANCELLED"] as const;
