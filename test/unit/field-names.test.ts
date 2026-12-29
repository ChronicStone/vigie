import { expect, test } from "bun:test";
import { partsOfField } from "../../web/src/kit/names.ts";

test("the name of a field breaks after a dot or a line, or before a capital, and never inside a word", () => {
  expect(partsOfField("vitals.lcpElement")).toEqual(["vitals.", "lcp", "Element"]);
  expect(partsOfField("workspace.accountId")).toEqual(["workspace.", "account", "Id"]);
  expect(partsOfField("http.response.status_code")).toEqual(["http.", "response.", "status_", "code"]);
  // Letters that stand for words stay together, and so do figures.
  expect(partsOfField("db.requestURLPath")).toEqual(["db.", "request", "URL", "Path"]);
  expect(partsOfField("utm2Source")).toEqual(["utm2", "Source"]);
  expect(partsOfField("__proto.__x")).toEqual(["__", "proto.__", "x"]);
  for (const whole of ["durationmilliseconds", "MAX", "Said", "content-type", ""]) expect(partsOfField(whole)).toEqual([whole]);
});
