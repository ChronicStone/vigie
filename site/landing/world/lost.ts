/** The page that is not there: the same lighthouse, and its light on empty water. By night and by day, two pictures. */
import { DARK, LIGHT, type Theme } from '../../../scripts/readme/things.ts'
import { lighthouseOf, waves } from './harbour.ts'

const WIDE = 1160, HIGH = 560, TURN = 0.42, HALF = 0.15, FAR = 900
function lost(theme: Theme, ink: string) {
  const { svg, lamp } = lighthouseOf(theme), left = WIDE - 580, x = left + lamp[0], y = lamp[1]
  const beam = Array.from({ length: Math.ceil(WIDE / 16) * Math.ceil(HIGH / 16) }, (_, i) => {
    const columns = Math.ceil(WIDE / 16), a = (i % columns) * 16 + 8, b = Math.floor(i / columns) * 16 + 8, away = Math.hypot(a - x, b - y), size = 9 - (away / FAR) * 6
    return a < x && away > 60 && away < FAR && Math.abs(Math.atan2(b - y, x - a) - TURN) < HALF ? `M${a - size / 2} ${b - size / 2}h${size}v${size}h${-size}z` : ''
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDE} ${HIGH}" width="${WIDE}" height="${HIGH}">${waves(theme, [0, 60, WIDE, HIGH - 60], 90, () => false)}<path fill="${ink}" d="${beam}"/><g transform="translate(${left} 0)">${svg}</g></svg>`
}
export const lostFiles = () => ({ 'lost.svg': lost({ ...DARK, sea: '#060608', ink: '#060608', glint: '#19191c' }, '#fff'), 'lost-day.svg': lost(LIGHT, '#0a0a0a') })
