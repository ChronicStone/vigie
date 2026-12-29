import { afterEach, beforeEach, expect, test } from "bun:test";
import { Camera, isWhole, openingOf, viewIn, viewOf } from "../../web/src/map/camera.ts";

const before = { cancel: globalThis.cancelAnimationFrame };
beforeEach(() => { globalThis.cancelAnimationFrame = () => {}; });
afterEach(() => { globalThis.cancelAnimationFrame = before.cancel; });

/** The place of the map, as far as the camera knows it. */
function held() {
  const place = Object.assign(new EventTarget(), { dataset: {} as Record<string, string>, setPointerCapture: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  const camera = new Camera(place as unknown as HTMLElement, () => {});
  camera.sizes({ w: 1000, h: 800 }, { w: 2000, h: 1600 });
  const point = (type: string, x: number, y: number, buttons: number, pointerType = "mouse") => void place.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, pointerType, button: 0, buttons, clientX: x, clientY: y }));
  return { camera, place, point };
}

test("a drag moves the map, and lets go when no button is down any more", () => {
  const { camera, place, point } = held();
  point("pointerdown", 100, 100, 1);
  point("pointermove", 60, 80, 1);
  expect([camera.view.x, camera.view.y, place.dataset.held]).toEqual([-40, -20, ""]);
  // The button came up where nothing told the page: over a dialog of the browser, or in another window.
  point("pointermove", 400, 400, 0);
  expect([camera.view.x, camera.view.y, place.dataset.held]).toEqual([-40, -20, undefined]);
  point("pointermove", 500, 500, 0);
  expect([camera.view.x, camera.view.y]).toEqual([-40, -20]);
  // And the next press begins anew.
  point("pointerdown", 0, 0, 1);
  point("pointermove", 10, 0, 1);
  expect(camera.view.x).toBe(-30);
});

test("an address opens on its view only when it says one whole", () => {
  expect(viewIn("-120,40,0.75")).toEqual({ x: -120, y: 40, z: 0.75 });
  for (const at of [undefined, "", "a,1,1", "1,a,1", "1,1,a", "1,1", "Infinity,1,1", "1,1,0"]) expect(viewIn(at)).toBeNull();
});

const ROOM = { w: 1000, h: 800 };
/** Where the edges of a map are in its room. */
const edges = (map: { w: number; h: number }, { x, y, z }: { x: number; y: number; z: number }) => ({ left: x, right: x + map.w * z, bottom: y + map.h * z });

test("a map opens whole when it can be read whole, wherever the trouble is", () => {
  const map = { w: 1100, h: 850 };
  const view = openingOf(ROOM, map, { x: 900, y: 700, w: 180, h: 100 }, [0, 700]);
  expect([isWhole(ROOM, map, view), view.z >= 0.8]).toEqual([true, true]);
});

test("a larger one opens on the block in trouble, at a size one reads, and leaves no void beside the map", () => {
  const map = { w: 4000, h: 3000 };
  for (const box of [{ x: 0, y: 0, w: 200, h: 120 }, { x: 3800, y: 2880, w: 200, h: 120 }, { x: 1900, y: 1400, w: 200, h: 120 }]) {
    const view = openingOf(ROOM, map, box, [0, 1400, 2880]);
    const { left, right, bottom } = edges(map, view);
    expect(view.z).toBeGreaterThanOrEqual(0.8);
    expect([left <= 0, right >= ROOM.w, bottom >= ROOM.h]).toEqual([true, true, true]);
    const at = { x: view.x + box.x * view.z, y: view.y + box.y * view.z };
    expect([at.x >= 0, at.x + box.w * view.z <= ROOM.w, at.y >= 0, at.y + box.h * view.z <= ROOM.h]).toEqual([true, true, true, true]);
  }
});

test("a map smaller than its room stands in the middle of it", () => {
  const { x, z } = viewOf(ROOM, { w: 400, h: 300 }, { x: 0, y: 0, w: 100, h: 100 }, 1, [0]);
  expect([x, z]).toEqual([300, 1]);
});
