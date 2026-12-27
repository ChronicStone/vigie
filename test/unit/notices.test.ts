import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { libraryOf, noticeOf, written } from "../../scripts/notices.ts";

const root = join(import.meta.dir, "../..");
const list = readFileSync(join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const words = (text: string) => text.replace(/\s+/g, " ").trim();

test("a file is of the library that is nearest to it, and one of ours is of none", () => {
  expect(libraryOf(`${root}/node_modules/@base-ui/react/esm/menu.js?v=1`)).toBe("node_modules/@base-ui/react");
  expect(libraryOf("node_modules/samlify/node_modules/xml/lib/xml.js")).toBe("node_modules/samlify/node_modules/xml");
  expect(libraryOf("\0vite/preload-helper.js")).toBe("node_modules/vite");
  expect([`${root}/web/src/router.tsx`, "\0tanstack-start-manifest"].map(libraryOf)).toEqual([undefined, undefined]);
});

test("nothing a licence says is lost, nor who wrote it", () => {
  const named = [...list.matchAll(/^- \*\*(.+?)\*\* (\S+), in /gm)].map(([, name]) => name!);
  expect(named).toContain("react");
  expect(named.length).toBeGreaterThan(80);
  for (const name of named.filter((each) => each !== "vite")) {
    const folder = `node_modules/${name}`;
    const { copyright, text } = noticeOf(folder);
    expect(copyright.length + text.length, name).toBeGreaterThan(0);
    const kept = words([...copyright, text].join("\n"));
    for (const file of readdirSync(join(root, folder)).filter((each) => /^(?:licen[cs]e|copying|notice)(?:\.(?:md|txt))?$/i.test(each)))
      for (const line of readFileSync(join(root, folder, file), "utf8").split("\n").map(words)) if (!/^#*\s*(?:the )?mit license(?: \(mit\))?$/i.test(line)) expect(kept, `${name}, ${file}`).toContain(line);
  }
});

test("libraries of one licence share its text, and one without a file has the words of the others", () => {
  const library = (name: string, more: object = {}) => ({ name, version: "1.0.0", license: "MIT", url: "", copyright: [`Copyright (c) 2026 ${name}`], text: "Permission is granted.", where: ["the web app"], ...more });
  const said = written([library("b", { text: "Permission  is\ngranted." }), library("a"), library("c", { text: "" }), library("d", { license: "ISC", text: "Take it." })]);
  expect(said.match(/Permission/g)).toHaveLength(1);
  expect(said.indexOf("**a**")).toBeLessThan(said.indexOf("**b**"));
  for (const name of ["a", "b", "c", "d"]) expect(said).toContain(`  - Copyright (c) 2026 ${name}`);
  expect(() => written([library("e", { license: "Own", text: "" })])).toThrow("No text was found for the licence of e (Own).");
});
