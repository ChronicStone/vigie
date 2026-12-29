import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { IssuePage } from "@server/api/issues.ts";
import * as occurrences from "@web/issues/occurrences.tsx";

const { Occurrences, Record } = occurrences;
/** The newest first, as the server gives them: e149, e148… */
const timesOf = (n: number, from = 100) => Array.from({ length: n }, (_, i) => ({ event: `e${from + n - 1 - i}`, trace: "", task: "", customer: "", version: "", at: Date.UTC(2026, 11, 29, 8, from + n - 1 - i) }));
/** `errors`: those of 30 days, as its tab counts them. */
const issueOf = (latest: IssuePage["latest"], errors = latest.length) => ({ fp: "f1", kind: "request", errors, latest }) as unknown as IssuePage;

/** The words of the page, between bars. */
async function read(of: typeof Occurrences | typeof Record, issue: IssuePage | undefined, picked?: string) {
  const Screen = () => createElement(of as typeof Occurrences, { fp: "f1", issue, picked, onPick: () => {}, open: false, onClose: () => {} });
  const router = createRouter({ routeTree: createRootRoute({ component: Screen }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  await router.load();
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RouterProvider, { router } as never))).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}
const GONE = "|This occurrence is gone|Latest occurrence|";
const timesIn = (page: string, words: string) => page.split(words).length - 1;

test("a list that holds the last ones of many says so where it ends", async () => {
  for (const of of [Occurrences, Record]) {
    expect(await read(of, issueOf(timesOf(50), 1186))).toContain("|Last 50|");
    // Fewer in 30 days than there are here: there may be older ones all the same.
    expect(await read(of, issueOf(timesOf(50), 3))).toContain("|Last 50|");
    // Some of them are not kept any more.
    expect(await read(of, issueOf(timesOf(12), 95))).toContain("|Last 12|");
    for (const issue of [issueOf(timesOf(7)), issueOf([]), undefined]) expect(await read(of, issue)).not.toContain("|Last ");
  }
});

test("a link to one that is not there any more says it once, with the way to the latest, and reads no other in its place", async () => {
  const issue = issueOf(timesOf(50), 1186);
  const [list, record] = [await read(Occurrences, issue, "e3"), await read(Record, issue, "e3")];
  for (const page of [list, record]) expect(timesIn(page, GONE)).toBe(1);
  expect(list).not.toContain("Before it broke");
  expect(record).not.toContain("|Record|");
  for (const of of [Occurrences, Record]) for (const picked of ["e120", undefined]) expect(await read(of, issue, picked)).not.toContain("is gone");
  // Nothing is known yet, or nothing is kept at all: the list says that by itself.
  for (const none of [undefined, issueOf([], 4)]) for (const of of [Occurrences, Record]) expect(await read(of, none, "e3")).not.toContain("is gone");
});

test("the one that is read stays while newer ones push it out of the list", () => {
  const said: (string | undefined)[] = [];
  const answers = [undefined, timesOf(50, 100), timesOf(50, 149), timesOf(50, 300)].map((latest) => latest && issueOf(latest, 1186));
  function Screen() {
    const [at, go] = useState(0);
    const { read: one, isGone } = occurrences.useRead(answers[at], "e120");
    said[at] = isGone ? "gone" : one?.event;
    if (at < answers.length - 1) go(at + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Screen));
  expect(said).toEqual([undefined, "e120", "e120", "e120"]);
});
