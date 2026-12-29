/**
 * The light of the lighthouse, in squares. It rests on one thing, follows the pointer with the weight of a real lamp, and comes back when
 * it is left alone. The night, the quay at noon and the last page share it: only where it stands and what it looks at change.
 */
import { all, one, still } from '../lib/dom.ts'

type Point = { x: number; y: number }
type Rect = { x0: number; y0: number; x1: number; y1: number }
const inside = (box: Rect, x: number, y: number) => x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1
const turned = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const GAP = 16
const sizeAt = (part: number) => (part < 0.2 ? 9 : part < 0.4 ? 8 : part < 0.6 ? 7 : part < 0.8 ? 6 : 5)

/** A thing the light may rest on. `half`: how wide the light is there, in units of the drawing. */
export type Goal = { element: HTMLElement; half: number; /** Where on it, from 0 to 1. */ x?: number; y?: number; sails?: { way: number; speed: number; start: number } }
type Kept = Goal & { box: Rect; shift: Point; lit?: boolean }

export function startLight(scene: HTMLElement, { lamp, goals, reach = 1.04, arrives }: { lamp: HTMLElement; goals: Goal[]; reach?: number; /** The first goal sails in when it is seen, from so far. */ arrives?: Point }) {
  const canvas = one<HTMLCanvasElement>('canvas', scene), pen = canvas.getContext('2d')!, world = one('.world', scene)
  const kept: Kept[] = goals.map((goal) => ({ ...goal, box: { x0: 0, y0: 0, x1: 0, y1: 0 }, shift: { x: 0, y: 0 } }))
  const dots = new Map<number, { x: number; y: number; size: number; want: number }>()
  let width = 0, height = 0, unit = 1, density = 1, ink = '#fff', from: Point = { x: 0, y: 0 }, quiet: Rect[] = []
  let pointer: Point | null = null, moved = -1e9, born = performance.now(), before = 0, sailed = 0, since = 0, seen = false
  const light = { angle: 0, spin: 0, length: 1, half: 1, on: 0, set: false }

  const boxOf = (it: Element | Range): Rect => {
    const at = scene.getBoundingClientRect(), box = it.getBoundingClientRect()
    return { x0: box.left - at.left, y0: box.top - at.top, x1: box.right - at.left, y1: box.bottom - at.top }
  }
  function layout() {
    width = scene.offsetWidth
    height = scene.offsetHeight
    density = Math.min(devicePixelRatio || 1, 2)
    canvas.width = width * density
    canvas.height = height * density
    ink = getComputedStyle(canvas).color
    unit = world.offsetWidth / 1440
    for (const goal of kept) {
      goal.element.style.translate = ''
      goal.box = boxOf(goal.element)
    }
    const at = boxOf(lamp)
    from = { x: (at.x0 + at.x1) / 2, y: (at.y0 + at.y1) / 2 }
    // The words stay in the dark, line by line, with all that is on their other side.
    const words = document.createRange(), left = from.x > width / 2
    quiet = all('[data-dark]', scene).flatMap((element) => {
      words.selectNodeContents(element)
      const lines = element.matches('a, button') ? [boxOf(element)] : [...words.getClientRects()].map((line) => ({ getBoundingClientRect: () => line }) as Range).map(boxOf)
      return lines.map((line) => ({ x0: left ? -1 : line.x0 - 20, y0: line.y0 - 12, x1: left ? line.x1 + 20 : width + 1, y1: line.y1 + 12 }))
    })
    dots.clear()
  }
  const middle = ({ box, shift, x = 0.5, y = 0.45 }: Kept): Point => ({ x: box.x0 + (box.x1 - box.x0) * x + shift.x, y: box.y0 + (box.y1 - box.y0) * y + shift.y })
  const shown = (goal: Kept) => goal.element.offsetWidth > 0 && goal.element.style.opacity !== '0'
  const to = ({ x, y }: Point, half: number) => ({ angle: Math.atan2(y - from.y, x - from.x), length: Math.hypot(x - from.x, y - from.y), half })

  function aim(now: number) {
    const me = kept[0]!
    if (pointer && now - moved < 3200) {
      const at = pointer, near = kept.find((goal) => shown(goal) && inside({ x0: goal.box.x0 + goal.shift.x, y0: goal.box.y0 + goal.shift.y, x1: goal.box.x1 + goal.shift.x, y1: goal.box.y1 + goal.shift.y }, at.x, at.y))
      if (near) return to(middle(near), near.half * unit)
      const there = to(at, 0)
      return { ...there, half: Math.max(30, there.length * 0.14) }
    }
    // Left alone, it looks for the others in turn, and always comes back to the one that is missing.
    const turn = ((now - born) / 1000) % 12, other = turn > 5 && turn < 7.2 ? kept[1] : turn > 9 && turn < 11 ? kept[2] : undefined
    const goal = !still.matches && other && shown(other) ? other : me
    return to(middle(goal), goal.half * unit)
  }
  function sail(seconds: number) {
    if (!still.matches) sailed += seconds
    for (const goal of kept) if (goal.sails) {
      const { way, speed, start } = goal.sails, done = (sailed * speed + start) % way
      // Along the grid of the drawing: two to the right for one down.
      goal.shift = { x: done * 2 * unit, y: done * unit }
      goal.element.style.translate = `${goal.shift.x.toFixed(1)}px ${goal.shift.y.toFixed(1)}px`
      goal.element.style.opacity = done < speed * 1.5 || done > way - speed * 1.5 ? '0' : '1'
    }
    if (!arrives) return
    since += seen && !still.matches ? seconds : 0
    const left = still.matches ? 0 : (1 - Math.min(1, since / 2.6)) ** 3, me = kept[0]!
    me.shift = { x: arrives.x * left * unit, y: arrives.y * left * unit }
    me.element.style.translate = `${me.shift.x.toFixed(1)}px ${me.shift.y.toFixed(1)}px`
  }
  function draw(seconds: number) {
    const { x, y } = from, cos = Math.cos(light.angle), sin = Math.sin(light.angle), far = light.length * reach * (1 - (1 - light.on) ** 3), start = 12 * unit, slope = (light.half - start) / light.length
    for (const dot of dots.values()) dot.want = 0
    const wide = start + slope * far, ends = [[x, y], [x + cos * far - sin * wide, y + sin * far + cos * wide], [x + cos * far + sin * wide, y + sin * far - cos * wide]] as const
    const [x0, x1] = [Math.max(0, Math.min(...ends.map(([at]) => at))), Math.min(width, Math.max(...ends.map(([at]) => at)))]
    const [y0, y1] = [Math.max(0, Math.min(...ends.map(([, at]) => at))), Math.min(height, Math.max(...ends.map(([, at]) => at)))]
    const near = quiet.filter((box) => box.y1 > y0 && box.y0 < y1), step = width < 640 ? 10 : GAP, small = step / GAP
    for (let b = Math.ceil(y0 / step) * step; b <= y1; b += step) for (let a = Math.ceil(x0 / step) * step; a <= x1; a += step) {
      const dx = a - x, dy = b - y, along = dx * cos + dy * sin
      if (along < 80 * unit || along > far || Math.abs(dy * cos - dx * sin) > start + slope * along || near.some((box) => inside(box, a, b))) continue
      // Near the words it dies down instead of being cut.
      const soft = near.reduce((least, { x0, x1, y0, y1 }) => (a > x0 && a < x1 ? Math.min(least, (b < y0 ? y0 - b : b - y1) / 64) : least), 0.8) + 0.2
      const key = b * 8192 + a, dot = dots.get(key) ?? { x: a, y: b, size: 0, want: 0 }
      dot.want = sizeAt(along / light.length) * small * soft
      dots.set(key, dot)
    }
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.clearRect(0, 0, width, height)
    pen.fillStyle = ink
    pen.beginPath()
    const grow = still.matches ? 1 : 1 - Math.exp(-34 * seconds), shrink = still.matches ? 1 : 1 - Math.exp(-18 * seconds)
    for (const [key, dot] of dots) {
      dot.size += (dot.want - dot.size) * (dot.want > dot.size ? grow : shrink)
      if (!dot.want && dot.size < 0.6) {
        dots.delete(key)
        continue
      }
      const size = Math.round(dot.size * density) / density
      pen.rect(Math.round((dot.x - size / 2) * density) / density, Math.round((dot.y - size / 2) * density) / density, size, size)
    }
    pen.fill()
  }

  let running = false, near = false
  function frame(now: number) {
    running = near && !document.hidden
    if (!running) return
    if (!still.matches) requestAnimationFrame(frame)
    const seconds = Math.min(0.05, (now - before) / 1000 || 0.016)
    before = now
    sail(seconds)
    const want = aim(now)
    if (!light.set || still.matches) Object.assign(light, want, { spin: 0, on: still.matches ? 1 : 0, set: true })
    else {
      // A heavy lamp: it lags, passes a hair beyond, settles.
      const pull = now - moved < 3200 ? 14 : 5, ease = 1 - Math.exp(-pull * seconds)
      light.spin += (pull * pull * turned(want.angle - light.angle) - 1.56 * pull * light.spin) * seconds
      light.angle = turned(light.angle + light.spin * seconds)
      light.length += (want.length - light.length) * ease
      light.half += (want.half - light.half) * ease
      light.on = Math.min(1, light.on + seconds * 2.4)
    }
    const cos = Math.cos(light.angle), sin = Math.sin(light.angle), slope = light.half / light.length
    for (const goal of kept) {
      const at = middle(goal), dx = at.x - from.x, dy = at.y - from.y, along = dx * cos + dy * sin
      const lit = light.on > 0.6 && along > 0 && along < light.length + 30 && Math.abs(dy * cos - dx * sin) < slope * along + 8
      if (lit !== goal.lit) goal.element.classList.toggle('lit', (goal.lit = lit))
    }
    draw(seconds)
    // Nothing moves by itself for who asked for less motion: one picture, and one more each time the pointer does.
    if (still.matches) running = false
  }
  const wake = () => {
    if (running || !near) return
    running = true
    before = performance.now()
    requestAnimationFrame(frame)
  }
  new IntersectionObserver(([entry]) => {
    near = entry!.isIntersecting
    seen ||= entry!.intersectionRatio > 0.45
    wake()
  }, { threshold: [0, 0.5] }).observe(scene)
  const follow = (event: PointerEvent) => {
    const at = scene.getBoundingClientRect()
    pointer = { x: event.clientX - at.left, y: event.clientY - at.top }
    moved = performance.now()
    wake()
  }
  scene.addEventListener('pointermove', follow, { passive: true })
  scene.addEventListener('pointerdown', follow, { passive: true })
  scene.addEventListener('pointerleave', () => {
    moved = -1e9
    born = performance.now() - 1000
  })
  document.addEventListener('visibilitychange', wake)
  const again = () => {
    layout()
    wake()
  }
  new ResizeObserver(again).observe(scene)
  void document.fonts.ready.then(again)
}
