/** The lighthouse, wherever Vigie has nothing else to show: at the door, over a shared copy, over a sea where its lamp keeps a boat in its light. */

type Sprite = readonly string[];
interface Boat { sprite: Sprite; pixel: number; x: number }
export interface Shore { width: number; height: number; /** Where the sea is. */ level: number; /** The right edge of the sheet: no light falls on it. */ edge: number; /** Draws the line of the water, where no rule of the page is it. */ horizon: boolean }
export interface Inks { ink: string; ground: string; line: string; /** Of the lighthouse seen from near. */ stone: string; isLight: boolean }

const COASTER: Sprite = [".............................#......", ".............................####...", "..#..........................#.#....", "..#..#####.#####.#####.......####...", "..#..#####.#####.#####.......####...", "####################################", ".##################################.", "..#################################."];
const TRAWLER: Sprite = ["...........#..........", "...........#......#...", "........#..#......#...", "........#######...#...", "........#.#.#.#...##..", "........#######...#.#.", "##......#######...#..#", "######################", ".#####################", "..###################."];
const SAIL: Sprite = [".......#......", "......##......", "......##.#....", ".....###.#....", ".....###.##...", "....####.##...", "....####.###..", "...#####.###..", "...#####.####.", "..######.####.", ".........#....", "#############.", ".###########.."];
/** 27 by 46. O is its lamp, o its painted bands, r the rock. */
const TOWER: Sprite = (() => {
  const rows = Array.from({ length: 46 }, () => Array<string>(27).fill("."));
  const put = (x: number, y: number, width: number, height: number, ink = "#") => { for (const row of rows.slice(y, y + height)) row.fill(ink, x, x + width); };
  put(13, 0, 1, 2); put(12, 2, 3, 1); put(11, 3, 5, 1); put(10, 4, 7, 1);
  put(11, 5, 5, 4, "O");
  put(10, 9, 7, 1); put(8, 10, 11, 1); put(9, 11, 9, 1); put(8, 8, 1, 2); put(18, 8, 1, 2);
  for (let y = 12; y < 43; y++) {
    const inset = y < 22 ? 4 : y < 33 ? 3 : 2;
    put(6 + inset, y, 15 - 2 * inset, 1, Math.floor((y - 12) / 6) % 2 ? "o" : "#");
  }
  put(13, 20, 1, 2, "."); put(13, 31, 1, 2, "."); put(12, 38, 3, 5, ".");
  put(6, 43, 16, 1, "r"); put(3, 44, 21, 1, "r"); put(1, 45, 25, 1, "r");
  return rows.map((row) => row.join(""));
})();

/** How much of the ink each thing takes. The scene has no colour of its own. */
const DARK = { "#": 0.26, o: 0.15, r: 0.11, O: 1, wake: 0.2, boat: 0.18, lit: 1, light: 0.75 };
const LIGHT: typeof DARK = { "#": 0.4, o: 0.23, r: 0.14, O: 0.93, wake: 0.19, boat: 0.23, lit: 0.92, light: 0.5 };
const GRID = 10;

const isPhone = ({ width }: Shore) => width < 700;
const across = ({ sprite, pixel }: Boat) => sprite[0]!.length * pixel;

const fleetOf = (shore: Shore): Boat[] =>
  ([[COASTER, 3, 0.72], [SAIL, 2.5, 0.14], [TRAWLER, 3, 0.4], [COASTER, 2, 0.02]] as const).filter((_, i) => !isPhone(shore) || i === 1 || i === 2).map(([sprite, pixel, at]) => ({ sprite, pixel, x: at * shore.width }));

/** A night at sea with nothing moving: the light has found its boat. */
export function paintStill(to: CanvasRenderingContext2D, shore: Shore, inks: Inks) {
  const boats = fleetOf(shore);
  const { width, height, level, edge } = shore;
  const shade = inks.isLight ? LIGHT : DARK;
  const phone = isPhone(shore);
  const pixel = phone ? 2 : 3;
  const tower = { x: width - (phone ? 70 : width * 0.11) - 13.5 * pixel, y: level - 45 * pixel };
  const lamp = { x: tower.x + 13.5 * pixel, y: tower.y + 7 * pixel };
  const draw = (sprite: Sprite, size: number, x: number, y: number, strength: (ink: string) => number) => sprite.forEach((row, line) => {
    for (const run of row.matchAll(/#+|O+|o+|r+/g)) {
      const box = [Math.round(x + run.index * size), Math.round(y + line * size), Math.ceil(run[0].length * size), Math.ceil(size)] as const;
      to.globalAlpha = 1;
      to.fillStyle = inks.ground;
      to.fillRect(...box);
      to.globalAlpha = strength(run[0][0]!);
      to.fillStyle = inks.ink;
      to.fillRect(...box);
    }
  });

  to.globalAlpha = 1;
  to.clearRect(0, 0, width, height);
  if (shore.horizon) {
    to.fillStyle = inks.line;
    to.fillRect(0, level, width, 1);
  }
  const middle = (boat: Boat) => boat.x + across(boat) / 2;
  const inSight = boats.filter((boat) => middle(boat) < tower.x - 60 && middle(boat) > (phone ? 0 : edge + 20));
  const watched = inSight.sort((a, b) => middle(b) - middle(a))[0];
  const falls = watched ? middle(watched) : (edge + tower.x) / 2;

  const angle = Math.atan2(level - 12 - lamp.y, falls - lamp.x);
  const reach = Math.hypot(falls - lamp.x, level - 12 - lamp.y) + 70;
  to.fillStyle = inks.ink;
  for (let x = Math.floor((lamp.x - reach) / GRID) * GRID; x < lamp.x - 14; x += GRID) {
    if (!phone && x < edge + 8) continue;
    for (let y = Math.floor((lamp.y - 60) / GRID) * GRID; y < level - 4; y += GRID) {
      const away = Math.hypot(x - lamp.x, y - lamp.y);
      const turn = Math.atan2(y - lamp.y, x - lamp.x) - angle;
      if (away > reach || Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * away > 7 + away * 0.085) continue;
      if (watched && x > watched.x - 6 && x < watched.x + across(watched) + 6 && y > level - watched.sprite.length * watched.pixel - 6) continue;
      const strength = 1 - (away / reach) * 0.62;
      const size = 1.2 + 2.6 * strength;
      to.globalAlpha = 0.12 + shade.light * strength;
      to.fillRect(x - size / 2, y - size / 2, size, size);
    }
  }

  for (const boat of boats) {
    draw(boat.sprite, boat.pixel, boat.x, level - boat.sprite.length * boat.pixel + 2, () => (boat === watched ? shade.lit : shade.boat));
    to.globalAlpha = shade.wake;
    for (let i = 1; i < 4; i++) to.fillRect(Math.round(boat.x + across(boat) + i * 11), level + 2 + (i % 2) * 3, boat.pixel * 2, boat.pixel / 1.5);
  }
  draw(TOWER, pixel, tower.x, tower.y, (ink) => shade[ink as "#" | "o" | "r" | "O"]);
}

export function inksOf(canvas: HTMLElement, isLight: boolean): Inks {
  const style = getComputedStyle(canvas);
  return { ink: style.color, ground: style.outlineColor, line: style.borderTopColor, stone: style.caretColor, isLight };
}

/** Sharp on every screen: sized in its own dots, drawn in the page's. */
export function fit(canvas: HTMLCanvasElement, to: CanvasRenderingContext2D, width: number, height: number) {
  const density = devicePixelRatio || 1;
  canvas.width = width * density;
  canvas.height = height * density;
  to.setTransform(density, 0, 0, density, 0, 0);
}

/** The first night: no boat yet, and the lamp shines on both sides of an empty sea. `light`: the colour of its beams. */
export function paintFirst(to: CanvasRenderingContext2D, { width, height, level }: Shore, inks: Inks, light: string) {
  const pixel = isPhone({ width } as Shore) ? 4 : 6;
  const [x, y] = [Math.round(width / 2 - 13.5 * pixel), level - TOWER.length * pixel];
  const lamp = y + 7 * pixel;
  to.clearRect(0, 0, width, height);
  to.fillStyle = light;
  for (let away = 3 * pixel; away < width / 2; away += GRID) {
    const open = pixel * 2 + away * 0.17;
    const near = 1 - away / (width / 2);
    // Every second dot goes out as the light spreads, so it thins before it ends.
    for (let row = Math.ceil(-open / GRID); row * GRID <= open; row++) for (const side of [-1, 1]) {
      if (near < 0.75 && (row + Math.round(away / GRID)) % 2) continue;
      to.globalAlpha = near * (1 - (Math.abs(row) * GRID) / (open * 1.6));
      to.fillRect(width / 2 + side * (away + pixel * 1.5) - 2, lamp + row * GRID - 2, 4, 4);
    }
  }
  // What the water gives back of it.
  for (let row = 0; row < 5; row++) for (let at = row - 5; at <= 5 - row; at += 2) { to.globalAlpha = 0.5 - row * 0.09; to.fillRect(width / 2 + at * GRID - 2, level + 14 + row * GRID, 4, 4); }
  paintTower(to, { width, level, x, pixel }, inks);
}

/** The beams of a lamp at `x`: how far each goes, and how far apart its dots are. Each is whole in its middle, and frays on both sides. */
function paintBeams(to: CanvasRenderingContext2D, { x, lamp, from, open, reach, grid }: { x: number; lamp: number; from: number; /** How wide it is at a distance. */ open: (away: number) => number; reach: readonly [left: number, right: number]; grid: number }, light: string) {
  to.fillStyle = light;
  const dot = grid / 2;
  reach.forEach((far, i) => {
    for (let away = from; away < far; away += grid) {
      const wide = open(away);
      for (let row = Math.ceil(-wide / grid); row * grid <= wide; row++) {
        if (Math.abs(row) * grid > wide - 3 * grid && (row + Math.round(away / grid)) % 2) continue;
        to.globalAlpha = 1 - away / far;
        to.fillRect(x + (i ? away : -away) - dot / 2, lamp + row * grid - dot / 2, dot, dot);
      }
    }
  });
}

/** The lamp over what someone shared, at the end of the page under it: its light goes over the words, and off the screen. */
export function paintOver(to: CanvasRenderingContext2D, { width, height, level, edge }: Shore, inks: Inks, light: string) {
  const isSmall = width < 700;
  const [pixel, far, x, grid] = isSmall ? [2, 160, edge - 28, 4] : [3, 620, edge - 85, 6];
  to.clearRect(0, 0, width, height);
  paintBeams(to, { x, lamp: level - (TOWER.length - 7) * pixel, from: 10 * pixel, open: (away) => 4 * pixel + away * 0.09, reach: [far, far], grid }, light);
  paintTower(to, { width, level, x: Math.round(x - 13.5 * pixel), pixel, grid }, inks);
}

/** Under this width the lighthouse stands over the sheet of the door, not beside it. Said in ashore.module.css too. */
const BESIDE = 900;
/** How many dots each line of the water gives back, of a whole lamp and of half of one. */
const [WHOLE, HALF] = [[7, 6, 7, 4, 5, 2, 3, 2], [4, 3, 4, 3, 2, 1]];
/** The lighthouse at the door: its light goes to who comes in. `isAway`: it is turned from someone who may not. */
export function paintDoor(to: CanvasRenderingContext2D, { width, height }: Pick<Shore, "width" | "height">, inks: Inks, light: string, isAway: boolean) {
  const isOver = width <= BESIDE;
  const level = isOver ? height - 16 : Math.round(height * 0.762);
  const pixel = isOver ? 4 : Math.min(8, Math.floor(level / (TOWER.length + 4)));
  const grid = isOver ? 6 : 8;
  const x = Math.round(width * (isOver ? 0.5 : 0.29));
  const far = width * (!isOver ? 0.64 : isAway ? 0.7 : 0.55);
  to.clearRect(0, 0, width, height);
  paintBeams(to, { x, lamp: level - (TOWER.length - 7) * pixel, from: 8 * pixel, open: (away) => (isOver ? 2 : 1) * pixel + away * 0.125, reach: isAway ? [far, 0] : isOver ? [far, far] : [x, far], grid }, light);
  if (!isOver) (isAway ? HALF : WHOLE).forEach((many, row) => { to.globalAlpha = 0.45; for (let dot = 0; dot < many; dot++) to.fillRect(x - (isAway ? 7 * pixel : 0) + (dot - (many - 1) / 2) * 21 - 2.5, level + 18 + row * 10.5, 5, 5); });
  paintTower(to, { width, level, x: Math.round(x - 13.5 * pixel), pixel, grid, isAway }, inks);
}

/** How much of the stone each part of it takes. */
const STONE = { "#": 1, o: 0.58, r: 0.44 };
/** The lighthouse on the dotted line of the water. */
function paintTower(to: CanvasRenderingContext2D, { width, level, x, pixel, grid = 8, isAway }: { width: number; level: number; x: number; pixel: number; /** How far apart the dots of the water are. */ grid?: number; isAway?: boolean }, { ink, stone }: Inks) {
  const y = level - TOWER.length * pixel;
  to.fillStyle = stone;
  to.globalAlpha = STONE.o;
  for (let at = 0; at < width; at += grid) to.fillRect(at, level, Math.ceil(grid / 3), Math.ceil(grid / 3));
  TOWER.forEach((line, row) => [...line].forEach((one, column) => {
    if (one === ".") return;
    const isLit = one === "O" && !(isAway && column > 12);
    to.fillStyle = isLit ? ink : stone;
    to.globalAlpha = isLit ? 1 : STONE[one === "O" ? "o" : (one as keyof typeof STONE)];
    to.fillRect(x + column * pixel, y + row * pixel, pixel, pixel);
  }));
  to.globalAlpha = 1;
}
