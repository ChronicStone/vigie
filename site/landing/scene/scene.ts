/**
 * The sea of the first and last screens: a lighthouse whose light follows the pointer, and finds the boats in it.
 * Each boat is an order. 7781 was paid and never shipped, so left alone the light keeps coming back to it.
 */
import { all, one, SHIPPED, still } from '../lib/dom.ts'
import { FAR, LAMP, LINER, SHIP, SHIP_DRAWING, solid, TOWER, TRAWLER } from './sprites.ts'

type Point = { x: number; y: number }
type Box = { x0: number; y0: number; x1: number; y1: number }
type Boat = { element: HTMLElement; rows: readonly string[]; x: number; y: number; width: number; height: number; from: number; start: number; till: number; speed: number; wake: number; label?: HTMLElement }
type Scene = { element: HTMLElement; tower: HTMLElement; me: Boat; far: Boat; liner: Boat; near?: Boat; boats: Boat[]; chain: SVGElement[]; top: number; sea: number; sky: number; lamp: Point }
type Aim = { angle: number; length: number; half: number; stop?: number; only?: Boat; idle?: boolean; off?: boolean; floor?: number }

const inside = (box: Box, x: number, y: number) => x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1
const pad = (box: Box, by: number): Box => ({ x0: box.x0 - by, y0: box.y0 - by, x1: box.x1 + by, y1: box.y1 + by })
const boxOf = (element: Element): Box => {
  const rect = element.getBoundingClientRect()
  return { x0: rect.left + scrollX, y0: rect.top + scrollY, x1: rect.right + scrollX, y1: rect.bottom + scrollY }
}
/** One box for each line of text, a little wider than the words. */
const lines = (element: Element): Box[] => {
  const range = document.createRange()
  range.selectNodeContents(element)
  return [...range.getClientRects()].filter((rect) => rect.width > 4).map((rect) => ({ x0: rect.left + scrollX - 12, y0: rect.top + scrollY - 2, x1: rect.right + scrollX + 14, y1: rect.bottom + scrollY + 5 }))
}
const turned = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const svg = (rows: readonly string[], drawing: string) => `<svg class="px" viewBox="0 0 ${rows[0]!.length} ${rows.length}" aria-hidden="true">${drawing}</svg>`
const place = (element: HTMLElement, style: Record<string, number>) => {
  for (const [name, value] of Object.entries(style)) element.style.setProperty(name, `${value}px`)
}

export function startScene() {
  const hero = one('#hero'), end = one('#end'), canvas = one<HTMLCanvasElement>('#light'), pen = canvas.getContext('2d')!
  const add = (scene: HTMLElement, html: string) => {
    scene.insertAdjacentHTML('beforeend', html)
    return scene.lastElementChild as HTMLElement
  }
  const boat = (scene: HTMLElement, name: string, rows: readonly string[], drawing: string, more = ''): Boat => {
    const element = add(scene, `<div class="thing boat ${name}">${svg(rows, `${drawing}<g class="wake"></g>`)}${more}</div>`)
    return { element, rows, x: 0, y: 0, width: 0, height: 0, from: 0, start: 0, till: 0, speed: 0, wake: -2, label: element.querySelector<HTMLElement>('.found') ?? undefined }
  }
  const other = (scene: HTMLElement, name: string, rows: readonly string[], found?: string) => boat(scene, name, rows, `<path class="hull" d="${solid(rows)}"/>`, found && `<span class="found">${found}</span>`)

  const scenes = [hero, end].map((element, last): Scene => {
    add(element, '<div class="horizon"></div>')
    const far = other(element, 'far', FAR), liner = other(element, 'liner', LINER, last ? '7764, delivered' : '7764, delivered 13:20')
    const tower = add(element, `<div class="thing tower">${svg(TOWER, `<path class="rock" d="${solid(TOWER, 'r')}"/><path class="wall" d="${solid(TOWER)}"/><path class="band" d="${solid(TOWER, 'o')}"/><path class="lamp" d="${solid(TOWER, 'O')}"/>`)}</div>`)
    const near = last ? undefined : other(element, 'near', TRAWLER, '7779, given to the carrier 14:06')
    const me = boat(element, 'me', SHIP, SHIP_DRAWING, `<span class="caption">${last ? '<b>Shipped at 14:43.</b>' : '<b>Paid at 14:02.</b> <span>Never shipped.</span>'}</span>`)
    me.element.setAttribute('role', 'img')
    me.element.setAttribute('aria-label', last ? 'Order 7781, shipped at 14:43' : 'Order 7781, paid at 14:02, never shipped')
    if (last) liner.element.hidden = true
    return { element, tower, me, far, liner, near, boats: [me, near, liner, far].filter((each) => each !== undefined), chain: all<SVGElement>('.chain path', me.element), top: 0, sea: 0, sky: 0, lamp: { x: 0, y: 0 } }
  })
  const [first, last] = scenes as [Scene, Scene]

  /* ---- where things stand */
  let width = 0, height = 0, density = 1, gap = 16, small = false
  let quiet: Box[] = [], masks: ((x: number, y: number) => boolean)[] = [], landing: Box = { x0: 0, y0: 0, x1: 0, y1: 0 }, ink = '#fff'
  const lights = new Map<number, { x: number; y: number; size: number; want: number }>()

  /** The light goes around a thing, one dot away from it. */
  function around(rows: readonly string[], square: number, at: () => Point, room = 11) {
    const more = Math.ceil(room / square), wide = rows[0]!.length, taken = new Set<number>()
    rows.forEach((row, j) => [...row].forEach((mark, i) => {
      if (mark === '.') return
      for (let b = -more; b <= more; b++) for (let a = -more; a <= more; a++) taken.add((j + b) * 1000 + i + a)
    }))
    masks.push((x, y) => {
      const from = at(), i = Math.floor((x - from.x) / square), j = Math.floor((y - from.y) / square)
      return i >= -more && i < wide + more && j >= -more && j < rows.length + more && taken.has(j * 1000 + i)
    })
  }

  function layout() {
    width = document.documentElement.clientWidth
    height = innerHeight
    small = width <= 760
    gap = small ? 12 : 16
    density = Math.min(devicePixelRatio || 1, 2)
    canvas.width = width * density
    canvas.height = height * density
    ink = getComputedStyle(canvas).color
    masks = []
    const column = boxOf(one('.wrap', hero)), left = Math.round(column.x0), right = Math.round(column.x1), middle = !small && width < 1180
    for (const scene of scenes) {
      const tall = scene.element.offsetHeight, isLast = scene === last, square = small ? 4 : middle ? 6 : 8
      scene.top = boxOf(scene.element).y0
      scene.sea = tall - (small ? 90 : 100)
      scene.sky = tall - (small ? 240 : 268)
      place(one('.horizon', scene.element), { top: scene.sky })
      const base = tall - (small ? 184 : 156), towerX = small ? right - 84 : right - 21 * square
      place(scene.tower, { left: towerX, top: base - 49 * square, width: 27 * square, height: 49 * square })
      scene.lamp = { x: towerX + LAMP.x * square, y: scene.top + base - (49 - LAMP.y) * square }
      around(TOWER, square, () => ({ x: towerX, y: scene.top + base - 49 * square }), small ? 8 : 11)

      const put = (it: Boat | undefined, size: number, fromBottom: number, from: number, start: number, till: number, speed: number) => {
        if (!it) return
        Object.assign(it, { y: tall - fromBottom, from, start, till, speed, width: it.rows[0]!.length * size, height: it.rows.length * size })
        place(it.element, { top: it.y - it.height, width: it.width, height: it.height })
        if (it.label) place(it.label, { top: it.height + (small ? 3 : 7) })
        if (!it.x) it.x = start
        around(it.rows, size, () => ({ x: it.x, y: scene.top + it.y - it.height }))
        const words = it.label?.offsetWidth ?? 0
        if (words) masks.push((x, y) => it.element.classList.contains('lit') && x > it.x - 10 && x < it.x + words + 10 && y > scene.top + it.y - 4 && y < scene.top + it.y + 34)
      }
      const shipSquare = small ? 5 : middle ? 7 : isLast ? 11 : 9, aside = right - 1320 - (middle ? 120 : 0)
      put(scene.me, shipSquare, tall - scene.sea, 0, isLast ? left + (small ? 0 : middle ? 200 : 420) : left, 0, 0)
      place(one('.caption', scene.me.element), { left: (small ? 5 : 8) * shipSquare, top: scene.me.height + (small ? 12 : 20) })
      put(scene.far, 3, tall - scene.sky - 4, width - 20, width - 36, width - 90, 1.2)
      scene.far.element.hidden = small
      if (small) put(scene.liner, 2, 242, 66, 54, 16, 1.2)
      else put(scene.liner, 4, isLast ? 226 : 208, width, 900 + aside, 720 + aside, 9)
      if (small) put(scene.near, 4, 44, width - 98, width - 102, width - 112, 0.5)
      else put(scene.near, 7, 54, width, 1010 + right - 1320, 800 + right - 1320, 6)
      if (small && scene.near?.label) scene.near.label.hidden = true
    }
    // The words and the buttons stay in the dark.
    const spared = (element: Element) => (element.matches('.b, .copy') ? [pad(boxOf(element), 12)] : lines(element))
    quiet = [...all('[data-dark]').flatMap(spared), ...all('.top a, .top button').map((element) => pad(boxOf(element), 8))]
    for (const words of all('.words')) {
      const rows = all('[data-dark]', words).flatMap(spared).sort((a, b) => a.y0 - b.y0)
      for (const row of rows) {
        row.x0 = -1e5
        const next = rows.find((each) => each.y0 > row.y1 - 6)
        if (next) row.y1 = Math.max(row.y1, next.y0)
      }
      quiet.push(...rows)
    }
    landing = boxOf(one('[data-light]'))
    lights.clear()
  }

  /* ---- where the light points */
  let pointer: Point | null = null, moved = -1e9, born = performance.now(), before = 0
  const light = { angle: 0, spin: 0, length: 900, half: 60, on: 0, lamp: null as Point | null, end: 0, set: false }, lit = new Set<HTMLElement>()
  const towards = (x: number, y: number) => ({ angle: Math.atan2(y - light.lamp!.y, x - light.lamp!.x), length: Math.hypot(x - light.lamp!.x, y - light.lamp!.y) })
  const middleOf = (scene: Scene, it: Boat) => ({ x: it.x + it.width / 2, y: scene.top + it.y - it.height * (it === scene.me ? 0.42 : 0.5) })
  const visible = (scene: Scene, it: Boat) => !it.element.hidden && it.element.style.opacity !== '0' && it.x + it.width > 0 && it.x < width - 30 && Math.abs(it.x + it.width / 2 - scene.lamp.x) > (small ? 34 : 110)

  function aim(now: number): Aim {
    const eye = scrollY + height * 0.62, atEnd = eye > last.top + 140, scene = atEnd ? last : first
    if (light.lamp !== scene.lamp) {
      light.lamp = scene.lamp
      light.on = 0
      light.set = false
    }
    if (!atEnd && eye > landing.y0 - 180) {
      // Further down, the light falls on the first screen of the app and stays there.
      const beam = small ? 40 : 104, to = towards(Math.min(landing.x1 - beam - (small ? 10 : 72), light.lamp.x - 20), landing.y0)
      return { ...to, half: beam * Math.abs(Math.sin(to.angle)) + 4, floor: landing.y0 - 8, off: scrollY > landing.y0 }
    }
    const half = (it: Boat) => (it === scene.me ? (small ? 60 : atEnd ? 140 : 118) : it === scene.far ? 24 : it === scene.near ? (small ? 34 : 84) : small ? 26 : 56)
    const on = (it: Boat, idle = false): Aim => {
      const spot = middleOf(scene, it)
      return { ...towards(it === last.me ? Math.max(40, spot.x) : spot.x, spot.y), half: half(it), stop: it === scene.me ? 1.12 : 1.05, only: it, idle }
    }
    const at = pointer && now - moved < 3500 ? { x: pointer.x + scrollX, y: pointer.y + scrollY } : null
    if (at && at.y < scene.top + scene.sea + 60 && at.y > scene.top - 200) {
      const it = scene.boats.find((each) => !each.element.hidden && inside(pad({ x0: each.x, y0: scene.top + each.y - each.height, x1: each.x + each.width, y1: scene.top + each.y }, 22), at.x, at.y))
      if (it) return on(it)
      const to = towards(at.x, at.y)
      return { ...to, half: Math.max(small ? 18 : 34, to.length * 0.085), stop: 1.1 }
    }
    if (atEnd || still.matches) return on(scene.me, true)
    // Left alone, it rests on 7781, looks at one boat, then another, and comes back.
    const turn = ((now - born) / 1000) % 11
    const want = small ? (turn > 3.6 && turn < 6.4 ? first.liner : first.me) : turn > 3.2 && turn < 5.4 ? first.near! : turn >= 5.4 && turn < 7.6 ? first.liner : first.me
    return on(want === first.me || visible(first, want) ? want : first.me, true)
  }

  /* ---- squares: the same ink, smaller with distance; one that leaves the light shrinks away */
  const sizeAt = (part: number) => (part < 0.1 ? 9 : part < 0.24 ? 7 : part < 0.46 ? 6 : part < 0.72 ? 5 : part < 0.9 ? 4 : 3)

  function draw(seconds: number, to: Aim) {
    const { x: lampX, y: lampY } = light.lamp!, cos = Math.cos(light.angle), sin = Math.sin(light.angle), slope = (light.half - 12) / Math.max(160, light.length)
    const fade = to.floor ? Math.max(1200, light.length * 1.12) : small ? 460 : 1080, far = light.end, wide = 12 + slope * far
    const corners = [[lampX, lampY], [lampX + cos * far - sin * wide, lampY + sin * far + cos * wide], [lampX + cos * far + sin * wide, lampY + sin * far - cos * wide]] as const
    const x0 = Math.max(scrollX, Math.min(...corners.map(([x]) => x))), x1 = Math.min(scrollX + width, Math.max(...corners.map(([x]) => x)))
    const y0 = Math.max(scrollY, Math.min(...corners.map(([, y]) => y)) - 14)
    const scene = light.lamp === last.lamp ? last : first, floor = to.floor ?? scene.top + scene.sea - 6, y1 = Math.min(scrollY + height, Math.max(...corners.map(([, y]) => y)) + 14, floor)
    const shift = (((left() + 8) % gap) + gap) % gap, near = quiet.filter((box) => box.y1 > y0 && box.y0 < y1)
    for (const dot of lights.values()) dot.want = 0
    if (!to.off) for (let y = Math.ceil(y0 / gap) * gap; y <= y1; y += gap) for (let x = Math.ceil((x0 - shift) / gap) * gap + shift; x <= x1; x += gap) {
      const dx = x - lampX, dy = y - lampY, along = dx * cos + dy * sin
      if (along < 10 || along > far || Math.abs(dy * cos - dx * sin) > 12 + slope * along) continue
      if (near.some((box) => inside(box, x, y)) || masks.some((hides) => hides(x, y))) continue
      const key = y * 4096 + x, dot = lights.get(key) ?? { x, y, size: 0, want: 0 }
      dot.want = sizeAt(along / fade) * (small ? 0.8 : 1)
      lights.set(key, dot)
    }
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.clearRect(0, 0, width, height)
    pen.fillStyle = ink
    pen.beginPath()
    const grow = still.matches ? 1 : 1 - Math.exp(-24 * seconds), shrink = still.matches ? 1 : 1 - Math.exp(-9 * seconds)
    for (const [key, dot] of lights) {
      dot.size += (dot.want - dot.size) * (dot.want > dot.size ? grow : shrink)
      if (!dot.want && (dot.size < 0.5 || masks.some((hides) => hides(dot.x, dot.y)))) {
        lights.delete(key)
        continue
      }
      const size = Math.round(dot.size * density) / density
      if (size > 0.4) pen.rect(Math.round((dot.x - scrollX - size / 2) * density) / density, Math.round((dot.y - scrollY - size / 2) * density) / density, size, size)
    }
    pen.fill()
  }
  const left = () => first.me.start

  /* ---- the boats sail on. 7781 lies at anchor; on the last screen it weighs anchor and leaves. */
  let sailing = 0, leaving = 0, speed = 0, gone = 0
  const move = (it: Boat, x: number) => {
    const at = Math.round(x)
    if (at === it.x && it.element.style.transform) return
    it.x = at
    it.element.style.transform = `translate3d(${at}px,0,0)`
  }
  const trail = (it: Boat, beat: number) => {
    if (it.wake === beat) return
    it.wake = beat
    const x = it.rows[0]!.length, y = it.rows.length
    one<SVGGElement>('.wake', it.element).innerHTML = beat < 0 ? '' : [2, 6, 11].map((behind, i) => ((i + beat) % 3 === 2 ? '' : `<path d="M${x + behind} ${y - 1 - (i % 2)}h${i ? 1 : 2}v1h-${i ? 1 : 2}z"/>`)).join('')
  }
  function sail(seconds: number) {
    const held = still.matches
    if (!held) sailing += seconds
    for (const scene of scenes) [scene.near, scene.liner, scene.far].forEach((it, i) => {
      if (!it || it.element.hidden) return
      const way = it.from - it.till, done = (sailing * it.speed + it.from - it.start) % way
      move(it, it.from - done)
      it.element.style.opacity = done > way - it.speed * 1.1 || done < it.speed * 0.2 ? '0' : '1'
      if (!held) trail(it, Math.floor(sailing * 2 + i) % 3)
    })
    move(first.me, first.me.start)
    if (leaving && !held) leaving += seconds
    const since = held ? 9 : leaving, raised = Math.max(0, Math.floor((since - 1.6) / 0.16))
    last.chain.forEach((link, i) => link.classList.toggle('up', 6 - i <= raised))
    if (!held && leaving > 3.2) {
      speed = Math.min(small ? 7 : 17, speed + seconds * 4)
      gone += speed * seconds
      if (last.me.start - gone < -last.me.width - 80) gone = last.me.start + last.me.width + 80
    }
    move(last.me, last.me.start - (held ? 0 : gone))
    trail(last.me, !held && gone > 3 ? Math.floor(sailing * 2) % 3 : -1)
    const words = one('.caption b', last.me.element), text = since > 1.2 ? 'Shipped at 14:43.' : 'Trying again.'
    if (words.textContent !== text) words.textContent = text
  }

  /* ---- one frame, only while a scene or its light is on the screen */
  let running = false
  const near = new Set<Element>()
  function frame(now: number) {
    running = near.size > 0 && !document.hidden
    if (!running) return pen.clearRect(0, 0, width, height)
    requestAnimationFrame(frame)
    const seconds = Math.min(0.05, (now - before) / 1000 || 0.016)
    before = now
    sail(seconds)
    const to = aim(now)
    if (!light.set) Object.assign(light, { angle: to.angle, length: to.length, half: to.half, spin: 0, on: 1, set: true })
    if (still.matches) Object.assign(light, { angle: to.angle, length: to.length, half: to.half, on: to.off ? 0 : 1 })
    else {
      // A heavy lamp: it lags, passes a hair beyond, settles.
      const pull = to.idle ? 2.6 : to.floor ? 6 : 7.5, ease = 1 - Math.exp(-pull * seconds)
      light.spin += (pull * pull * turned(to.angle - light.angle) - 1.56 * pull * light.spin) * seconds
      light.angle = turned(light.angle + light.spin * seconds)
      light.length += (to.length - light.length) * ease
      light.half += (to.half - light.half) * ease
      light.on = Math.max(0, Math.min(1, light.on + seconds * (to.off ? -2.4 : 0.9)))
    }
    light.end = (to.floor ? light.length + 60 : light.length * to.stop!) * (1 - (1 - light.on) ** 3)
    const cos = Math.cos(light.angle), sin = Math.sin(light.angle), slope = (light.half - 12) / Math.max(160, light.length)
    const touches = ({ x, y }: Point, more: number) => {
      const dx = x - light.lamp!.x, dy = y - light.lamp!.y, along = dx * cos + dy * sin
      return !to.floor && along > 0 && along < light.end + 20 && Math.abs(dy * cos - dx * sin) < 12 + slope * along + more
    }
    for (const scene of scenes) for (const it of scene.boats) {
      const on = light.lamp === scene.lamp && !it.element.hidden && (!to.idle || to.only === it) && touches(middleOf(scene, it), it === scene.far ? 0 : 10)
      if (on === lit.has(it.element)) continue
      if (on) lit.add(it.element)
      else lit.delete(it.element)
      it.element.classList.toggle('lit', on)
    }
    draw(seconds, to)
  }
  const wake = () => {
    if (running) return
    running = true
    before = performance.now()
    requestAnimationFrame(frame)
  }

  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries) entry.isIntersecting ? near.add(entry.target) : near.delete(entry.target)
    if (near.size) wake()
  })
  for (const element of [hero, end, ...all('[data-beam]')]) watch.observe(element)
  new IntersectionObserver(([entry]) => {
    if (entry!.isIntersecting && !leaving) leaving = 0.01
  }, { threshold: 0.72 }).observe(end)

  const follow = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY }
    moved = performance.now()
  }
  addEventListener('pointermove', follow, { passive: true })
  addEventListener('pointerdown', follow, { passive: true })
  document.documentElement.addEventListener('pointerleave', () => {
    moved = -1e9
    born = performance.now()
  })
  document.addEventListener('visibilitychange', () => document.hidden || wake())
  // Whoever frees the order further down finds it gone when they come back up.
  addEventListener(SHIPPED, (event) => {
    const shipped = (event as CustomEvent<boolean>).detail
    one('.caption span', first.me.element).textContent = shipped ? 'Shipped at 14:43.' : 'Never shipped.'
    first.me.element.setAttribute('aria-label', shipped ? 'Order 7781, paid at 14:02, shipped at 14:43' : 'Order 7781, paid at 14:02, never shipped')
  })
  new ResizeObserver(() => {
    layout()
    wake()
  }).observe(document.body)
  new MutationObserver(() => {
    ink = getComputedStyle(canvas).color
    wake()
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  void document.fonts.ready.then(() => {
    layout()
    wake()
  })
}
