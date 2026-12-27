import { describe, expect, test } from "bun:test";
import { drawn, matches, spoken } from "@web/kit/shortcut.ts";

const press = (key: string, held: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held });
const mac = drawn("mod+K") === "⌘K";
const mod = mac ? { metaKey: true } : { ctrlKey: true };

describe("a printed key", () => {
  test("answers to its letter, in either case, and to nothing beside it", () => {
    expect(matches(press("r"), "R")).toBe(true);
    expect(matches(press("R", { shiftKey: true }), "R")).toBe(false);
    expect(matches(press("r", mod), "R")).toBe(false);
    expect(matches(press("e"), "R")).toBe(false);
  });

  test("with a modifier needs that modifier", () => {
    expect(matches(press("k", mod), "mod+K")).toBe(true);
    expect(matches(press("k"), "mod+K")).toBe(false);
    expect(matches(press("Enter", { shiftKey: true }), "shift+enter")).toBe(true);
    expect(matches(press("Enter"), "shift+enter")).toBe(false);
  });

  test("on a layout that types it with Shift still answers", () => {
    expect(matches(press("/", { shiftKey: true }), "/")).toBe(true);
    expect(matches(press("?", { shiftKey: true }), "?")).toBe(true);
  });

  test("is drawn for the eye and spelled for a screen reader", () => {
    expect(drawn("escape")).toBe("esc");
    expect(drawn("shift+click")).toBe("⇧ click");
    expect(spoken("mod+K")).toBe(mac ? "Meta+K" : "Control+K");
  });
});
