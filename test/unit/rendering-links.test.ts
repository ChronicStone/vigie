import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { menuOf } from "../../web/src/definitions/menu.ts";
import { Viewed } from "../../web/src/definitions/view.tsx";

const EMPTY_LAYOUTS = {
  version: 1,
  screens: {},
  jobs: {},
  routes: {},
  errors: {},
  logs: {},
  events: {},
  known: { jobs: {}, routes: {}, errors: {} },
  entities: {},
  flows: {},
  dashboards: {},
  signals: {},
  components: {},
  actions: [],
};

test("sidebar definition links keep web, relative and mailto addresses and drop others", () => {
  const parts = menuOf([], {
    ...EMPTY_LAYOUTS,
    screens: {
      sidebar: [
        { link: "Docs", to: ["https://docs.example/guide"] },
        { link: "Mail", to: ["mailto:ops@example.com"] },
        { link: "Local", to: ["/explore"] },
        { link: "BadScript", to: ["javascript:alert(1)"] },
        { link: "BadData", to: ["data:text/html,<script>alert(1)</script>"] },
        { link: "BadProto", to: ["//evil.example/path"] },
      ],
    },
  });
  const links = parts.flatMap(({ items }) => items).flatMap((item) => ("link" in item ? [item.link] : []));
  expect(links.map(({ label, to }) => [label, to])).toEqual([
    ["Docs", "https://docs.example/guide"],
    ["Mail", "mailto:ops@example.com"],
    ["Local", "/explore"],
  ]);
});

test("the definitions move a place out of its group, and the group keeps its title", () => {
  const PLACES = [{ places: [{ label: "Home" }] }, { title: "System", places: [{ label: "Jobs" }, { label: "Releases" }] }, { title: "Product", places: [{ label: "Web" }, { label: "Status page" }] }];
  const seen = (sidebar?: Parameters<typeof menuOf>[1]["screens"][string]) => menuOf(PLACES, { ...EMPTY_LAYOUTS, screens: sidebar ? { sidebar } : {} }).map(({ title, items }) => [title, ...items.map((item) => ("place" in item ? item.place.label : item.link.label))]);
  expect(seen()).toEqual([[undefined, "Home"], ["System", "Jobs", "Releases"], ["Product", "Web", "Status page"]]);
  expect(seen([{ built: "home" }, { group: "Shop", items: [{ built: "statusPage" }, { link: "Docs", to: ["https://docs.example"] }] }, { built: "jobs" }, { link: "Wiki", to: ["https://wiki.example"] }, { built: "releases" }, { built: "web" }])).toEqual([
    [undefined, "Home"], ["Shop", "Status page", "Docs"], ["System", "Jobs"], [undefined, "Wiki"], [undefined, "Releases"], ["Product", "Web"],
  ]);
});

test("custom page url views only link to http or https addresses", () => {
  const safe = renderToStaticMarkup(createElement(Viewed, { view: { t: "link", kind: "url", id: "https://shop.example/orders/1", text: "Order" } }));
  expect(safe).toContain('href="https://shop.example/orders/1"');

  for (const bad of ["javascript:alert(1)", "data:text/html,<svg onload=alert(1)>", "vbscript:msgbox(1)"]) {
    const html = renderToStaticMarkup(createElement(Viewed, { view: { t: "link", kind: "url", id: bad, text: "Click" } }));
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("href=");
  }
});
