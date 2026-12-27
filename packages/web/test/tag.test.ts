/** The tag that a build writes in its pages, changed for where they go. */
import { expect, test } from "bun:test";
import { changeTag } from "@vigiejs/web/tag";

const OPTIONS = { service: "shop", url: "https://vigie.example.com", key: "vb_1", environment: "production", words: ["d'accord", 'a"b', "R&D"] };
const written = JSON.stringify(OPTIONS);
const escaped = written.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const page = (tag: string) => `<!doctype html><head><script>if (1 < 2) document.title = "id=vigie data-options";</script>${tag}<script id="app" data-options="{}" src="/a.js"></script></head><body>&amp;</body>`;
const toStaging = (options: object) => ({ ...options, environment: "staging", key: "vb_2" });

test.each([
  ["as Vite writes it", `<script id="vigie" data-options="${escaped}" data-src="/assets/vigie-1.js">(function(){let a=1<2})();</script>`],
  ["as Nuxt writes it", `<script nonce="n1" id="vigie" data-route="/orders/:id" data-options="${escaped.replaceAll("'", "&#39;")}" data-src="/_nuxt/vigie-1.js">(function(){})();</script>`],
  ["as 2.0.1 wrote it", `<script id="vigie" data-options="${escaped}" defer src="/assets/vigie-1.js"></script>`],
  ["without quotes, by something that makes a page small", `<script defer src=/assets/vigie-1.js id=vigie data-options='${written.replaceAll("&", "&amp;").replaceAll("'", "&#39;")}'></script>`],
])("a tag %s keeps all that is not changed", (_, tag) => {
  const seen: object[] = [];
  const next = changeTag(page(tag), (options) => {
    seen.push(options);
    return toStaging(options);
  });
  expect(seen).toEqual([OPTIONS]);
  expect(changeTag(next, (options) => void seen.push(options) as never)).toBe(page(""));
  expect(seen[1]).toEqual(toStaging(OPTIONS));
  // To the letter, but for the options.
  expect(changeTag(next, () => OPTIONS).replace(/data-options="[^"]*"/, "")).toBe(page(tag).replace(/data-options=(?:"[^"]*"|'[^']*')/, ""));
});

test("a page without the tag stays as it is", () => {
  expect(changeTag(page(""), () => ({ url: "https://elsewhere.example" }))).toBe(page(""));
});
