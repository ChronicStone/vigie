type Answer = { rows: readonly Record<string, unknown>[]; columns: readonly { name: string }[] };

/** A spreadsheet runs a cell that starts like a formula, and these values can come from outside. Signed numbers stay numbers. */
const NUMBER = /^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const inert = (text: string) => (/^[=+\-@\t\r]/.test(text) && !NUMBER.test(text) ? `'${text}` : text);
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : inert(typeof value === "object" ? JSON.stringify(value) : String(value));
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const csvOf = ({ rows, columns }: Answer) => [columns.map(({ name }) => cell(name)).join(","), ...rows.map((row) => columns.map(({ name }) => cell(row[name])).join(","))].join("\r\n");

/** Gives the rows as a file. */
export function exported(answer: Answer, name = "vigie") {
  const safe = name.replace(/[^\w.-]+/g, "-").replace(/^-|-$/g, "") || "vigie";
  const url = URL.createObjectURL(new Blob([csvOf(answer)], { type: "text/csv; charset=utf-8" }));
  Object.assign(document.createElement("a"), { href: url, download: `${safe}.csv` }).click();
  URL.revokeObjectURL(url);
}
