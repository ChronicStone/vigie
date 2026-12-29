import { afterEach, beforeEach, expect, test } from "bun:test";
import { Camera, viewIn } from "../../web/src/map/camera.ts";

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
