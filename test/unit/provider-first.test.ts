import { expect, test } from "bun:test";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useFirst } from "../../web/src/services/first.ts";

/** What is read after each answer, one after another on the same page. */
function read(answers: readonly { place: string; hosts?: readonly string[] }[]) {
  const said: (string | undefined)[] = [];
  function Screen() {
    const [at, go] = useState(0);
    const { place, hosts } = answers[at]!;
    said[at] = useFirst(place, hosts?.[0]);
    if (at < answers.length - 1) go(at + 1);
    return null;
  }
  renderToStaticMarkup(createElement(Screen));
  return said;
}

test("the provider that opens by itself stays while one reads, whatever gets into trouble", () => {
  expect(read([{ place: "PRD", hosts: ["paynest", "parcelo"] }, { place: "PRD", hosts: ["paynest", "parcelo"] }, { place: "PRD", hosts: ["parcelo", "paynest"] }]).at(-1)).toBe("paynest");
});

test("another environment begins with its own first provider, and with none until it answers", () => {
  expect(read([{ place: "PRD", hosts: ["paynest"] }, { place: "STG" }]).at(-1)).toBeUndefined();
  expect(read([{ place: "PRD", hosts: ["paynest"] }, { place: "STG" }, { place: "STG", hosts: ["parcelo"] }, { place: "STG", hosts: ["parcelo"] }]).at(-1)).toBe("parcelo");
});
