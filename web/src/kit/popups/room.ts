/** What a list that floats keeps free around it. Beside, it may stand on the edge of the button at the end of a bar. */
export const EDGES = { top: 12, bottom: 12, left: 8, right: 8 };

const ROWS = "[role^=menuitem], [role=option]";
/** It takes the room there is. When that is not enough it ends in the middle of a row: what is cut reads as going on. */
export function endsInARow(list: HTMLElement | null) {
  if (!list) return;
  const fit = () => {
    list.style.maxHeight = "";
    const room = list.clientHeight;
    if (list.scrollHeight <= room) return;
    const middles = Array.from(list.querySelectorAll<HTMLElement>(ROWS), (row) => row.offsetTop + row.offsetHeight / 2);
    const end = middles.findLast((middle) => middle <= room);
    if (end) list.style.maxHeight = `${end}px`;
  };
  const watch = new ResizeObserver(fit);
  watch.observe(list);
  return () => watch.disconnect();
}
