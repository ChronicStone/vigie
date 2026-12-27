/**
 * Version 1 said "task", and so do the lines written in those days: "task receipts.email ok in 378ms". They are read as
 * what "job receipts.email ok in 378ms" is today, so nothing is new for having another word, and what somebody wrote
 * with one of the two words finds the lines of both. Only the lines of jobs: any other says what it says.
 */
export const asJob = (line: string) => line.replace(/^task /, "job ");
/** The same, for the store. */
export const asJobSql = (line: string) => `replaceRegexpOne(${line}, '^task ', 'job ')`;

/** An expression that reads the line of a job, for lines of both. */
export const eitherWord = (reads: string) => reads.replace(/^(?:job|task) /, "(?:job|task) ");

/** What is looked for, in the word of today. Undefined when it begins with neither of the two: then there is one way to look. */
export const wantedOfJob = (wanted: string) => (/^(task|job)(?= |$)/i.test(wanted) ? wanted.replace(/^task/i, "job") : undefined);

/** The line of a job in the word of today, and '' for any other line. Many are sent without a word, and are read as `saysOf` says them. */
export const JOB_LINE = `multiIf(Kind != 'task', '', trimBoth(Body) = '', concat('job ', TaskKind, ' ', Outcome), ${asJobSql("Body")})`;
/** The same, of the line of a job that arrives. */
export const jobLine = (body: string, attributes: Readonly<Record<string, string>>) => (body.trim() ? asJob(body) : `job ${attributes["task.kind"] ?? ""} ${attributes.outcome ?? ""}`);
