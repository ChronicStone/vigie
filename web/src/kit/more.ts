import { type RefObject, useEffect } from "react";

/** What scrolls and has more after its edge says it: `data-more`, for the soft edge of its style. Down for a menu, to the right for tabs. */
export function useMore(place: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = place.current;
    if (!box) return;
    const look = () => { box.toggleAttribute("data-more", box.scrollHeight - box.clientHeight - box.scrollTop > 1 || box.scrollWidth - box.clientWidth - box.scrollLeft > 1); };
    const room = new ResizeObserver(look);
    for (const one of [box, ...box.children]) room.observe(one);
    box.addEventListener("scroll", look, { passive: true });
    return () => { room.disconnect(); box.removeEventListener("scroll", look); };
  });
}
