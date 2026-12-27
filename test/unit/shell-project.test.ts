import { beforeEach, expect, test } from "bun:test";
import { queryClient } from "@web/lib/api.ts";
import { namedProject, openProject, projectHere, strangerIn, type Project } from "@web/lib/project.ts";

const project = (slug: string): Project => ({ id: `id-${slug}`, slug, name: slug, environments: [{ key: "PRD", label: "Production" }] as Project["environments"] });
const [shop, warehouse] = [project("shop"), project("warehouse")];
beforeEach(() => { openProject([shop], undefined); queryClient.clear(); });

test("with one project the address and the server are told nothing", () => {
  expect(projectHere()?.slug).toBe("shop");
  expect(namedProject()).toBeUndefined();
});

test("the address names it, by its short name or its id, and an unknown one opens the first", () => {
  openProject([shop, warehouse], "warehouse");
  expect(namedProject()).toBe("warehouse");
  openProject([shop, warehouse], "id-warehouse");
  expect(namedProject()).toBe("warehouse");
  openProject([shop, warehouse], "gone");
  expect(namedProject()).toBe("shop");
});

test("nothing read of one project is shown in the other", () => {
  openProject([shop, warehouse], "shop");
  queryClient.setQueryData(["issues"], ["of the shop"]);
  openProject([shop, warehouse], "shop");
  expect(queryClient.getQueryData<string[]>(["issues"])).toEqual(["of the shop"]);
  openProject([shop, warehouse], "warehouse");
  expect(queryClient.getQueryData(["issues"])).toBeUndefined();
});

test("an address that names what is not here is told apart from the one that opens instead", () => {
  expect(strangerIn({ env: "DEV" })).toEqual({ kind: "environment", name: "DEV" });
  expect(strangerIn({ project: "gone", env: "PRD" })).toEqual({ kind: "project", name: "gone" });
  expect(strangerIn({ env: "PRD" })).toBeNull();
  expect(strangerIn({ project: "id-shop" })).toBeNull();
  expect(strangerIn({})).toBeNull();
});
