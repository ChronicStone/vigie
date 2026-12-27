/** Who may say why an error happens, what to do about it and where to read more: the app, never a page, whose key anyone can read. */
import { beforeEach, expect, test } from "bun:test";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { db } from "../../server/state/db.ts";
import { noteIssues } from "../../server/state/issues.ts";

const attributes = (fields: Record<string, string>) => Object.entries(fields).map(([key, value]) => ({ key, value: { stringValue: value } }));
const fails = (fields: Record<string, string>, page = false, traceId = "") => {
  const sent = { resourceLogs: [{ resource: { attributes: attributes({ "service.name": "shop" }) }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, severityText: "ERROR", body: { stringValue: "x" }, ...(traceId && { traceId }), attributes: attributes({ "error.name": "Refused", "error.message": "No card", ...fields }) }] }] }] };
  noteIssues(normalizeLogs(sent, page ? { ...HERE, page: true } : HERE), "log", { ...HERE.project, page });
};
const help = () => db.query<{ why: string | null; fix: string | null; link: string | null }, []>("SELECT why, fix, link FROM issues").all();
const OURS = { why: "The bank refused the card", fix: "Ask for another card", link: "https://docs.shop.example/cards" };
const THEIRS = { why: "Your session ended", fix: "Sign in again", link: "https://evil.example/login" };

beforeEach(() => { db.exec("DELETE FROM issues"); });

test("a page counts, and changes nothing of what the app says", () => {
  fails(OURS);
  fails(THEIRS, true);
  expect(help()).toEqual([OURS]);
});
test("a page alone says none of it", () => {
  fails(THEIRS, true);
  expect(help()).toEqual([{ why: null, fix: null, link: null }]);
});
test("nor does it by the trace of a request that failed", () => {
  const trace = "0af7651916cd43dd8448eb211c80319c";
  fails({}, false, trace);
  fails({ ...THEIRS, "error.name": "Other" }, true, trace);
  expect(JSON.stringify(help())).not.toContain("evil");
});
test("a button opens a page of the web, never a script", () => {
  fails({ ...OURS, link: "javascript:alert(document.domain)" });
  expect(help()).toEqual([{ ...OURS, link: null }]);
});
