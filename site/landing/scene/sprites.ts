/** Every object of the sea, drawn on squares. A sprite is a list of rows; a shape is one outline without seams. */
type Rows = readonly string[]

export function solid(rows: Rows, on = '#', x = 0, y = 0) {
  let out = ''
  rows.forEach((row, j) => {
    let from = -1
    for (let i = 0; i <= row.length; i++) {
      const hit = i < row.length && on.includes(row[i]!)
      if (hit && from < 0) from = i
      if (hit || from < 0) continue
      out += `M${x + from} ${y + j}h${i - from}v1h${from - i}z`
      from = -1
    }
  })
  return out
}

class Grid {
  readonly cells: string[][]
  constructor(width: number, height: number) {
    this.cells = Array.from({ length: height }, () => Array<string>(width).fill('.'))
  }
  put(x: number, y: number, width: number, height: number, mark = '#') {
    for (let j = y; j < y + height; j++) for (let i = x; i < x + width; i++) if (this.cells[j]?.[i] !== undefined) this.cells[j]![i] = mark
    return this
  }
  get rows() {
    return this.cells.map((row) => row.join(''))
  }
}

const FIGURES: Record<string, string> = { 1: '..#..|.##..|..#..|..#..|..#..|..#..|.###.', 7: '#####|....#|...#.|..#..|..#..|..#..|..#..', 8: '.###.|#...#|#...#|.###.|#...#|#...#|.###.' }
const figures = (text: string) => Array.from({ length: 7 }, (_, y) => [...text].map((figure) => FIGURES[figure]!.split('|')[y]).join('.'))

/** 27 x 49, on its rock. O is the lamp, o the dark bands, r the rock. */
export const TOWER = (() => {
  const grid = new Grid(27, 49), x = 6
  grid.put(x + 7, 0, 1, 2).put(x + 6, 2, 3, 1).put(x + 5, 3, 5, 1).put(x + 4, 4, 7, 1).put(x + 5, 5, 5, 4, 'O')
  grid.put(x + 4, 9, 7, 1).put(x + 2, 10, 11, 1).put(x + 3, 11, 9, 1).put(x + 2, 8, 1, 2).put(x + 12, 8, 1, 2)
  for (let j = 12; j < 43; j++) {
    const in_ = j < 22 ? 4 : j < 33 ? 3 : 2
    grid.put(x + in_, j, 15 - 2 * in_, 1, Math.floor((j - 12) / 6) % 2 ? 'o' : '#')
  }
  grid.put(x + 7, 20, 1, 2, '.').put(x + 7, 31, 1, 2, '.').put(x + 6, 38, 3, 5, '.')
  return grid.put(x, 43, 16, 1, 'r').put(4, 44, 20, 1, 'r').put(3, 45, 20, 1, 'r').put(1, 46, 24, 1, 'r').put(0, 47, 25, 1, 'r').put(1, 48, 26, 1, 'r').rows
})()
export const LAMP = { x: 13.5, y: 7 }

/** Order 7781: a container ship with its number cut into the hull. */
export const SHIP = (() => {
  const grid = new Grid(41, 22).put(35, 0, 1, 4).put(32, 2, 7, 1).put(32, 4, 7, 8)
  for (const x of [33, 35, 37]) grid.put(x, 5, 1, 1, '.')
  grid.put(34, 9, 1, 1, '.').put(36, 9, 1, 1, '.').put(2, 8, 1, 4)
  for (const x of [7, 14, 21]) grid.put(x, 8, 6, 4)
  return grid.put(0, 12, 41, 1).put(1, 13, 40, 2).put(2, 15, 39, 2).put(3, 17, 38, 2).put(4, 19, 36, 3).rows
})()
const NUMBERED = (() => {
  const number = figures('7781')
  return SHIP.map((row, j) => [...row].map((mark, x) => (number[j - 13]?.[x - 8] === '#' ? 'n' : mark)).join(''))
})()
const CHAIN = Array.from({ length: 6 }, (_, i) => `<path class="hull" d="M${i > 3 ? 2.5 : 2} ${19 + i * 1.5}h.75v.75h-.75z"/>`).join('')
export const SHIP_DRAWING = `<path class="hull" d="${solid(NUMBERED)}"/><path class="number" d="${solid(NUMBERED, 'n')}M33 5h6v1h-6zM34 9h3v1h-3z"/><g class="chain">${CHAIN}</g>`

export const TRAWLER = ['............#...........', '............#......#....', '.........#..#......#....', '.........#######...#....', '.........#.#.#.#...##...', '.........#######...#.#..', '.........#######...#..#.', '##.......#######...#...#', '########################', '.#######################', '..######################', '..#####################.', '...####################.']
export const LINER = ['...........................#....', '.........................####...', '..#......................#.#....', '..#..#####.#####.#####...####...', '..#..#####.#####.#####...####...', '################################', '.###############################', '..##############################', '..#############################.']
export const FAR = ['...........#...', '..........###..', '.##.##.##.###..', '.##.##.##.###..', '###############', '.#############.']
