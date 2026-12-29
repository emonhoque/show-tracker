import { box, circle, inside } from '@/lib/journal/draw/canvas'
import { lay } from '@/lib/journal/draw/paper'
import { H, W, type Look } from './look'

const COLORS = [['#0e0d11', '#d9a441', '#efe7d6'], ['#0b1522', '#9fc4e8', '#eef3f8'], ['#1d0f14', '#e58f7a', '#f8e9e0']] as const

export const look: Look = {
  head: 'display', body: 'mono', between: '+', aside: { font: 'display', italic: true, larger: 1.18 }, title: [90, 238, 900, 176], bill: [96, 450, 888, 760], mark: [540, 1256, 40],
  tight: { title: [90, 176, 900, 104], most: 112, bill: [76, 304, 928, 918], mark: [540, 1262, 34] },
  letters: [['#f4ecdb', '#f4ecdb', '#d6cdbb', '#d9a441'], ['#eef3f8', '#eef3f8', '#c9d6e3', '#9fc4e8'], ['#f8e9e0', '#f8e9e0', '#e2cbc1', '#e58f7a']],
  ground(x, color, r, tight) {
    const [dark, line, moon] = COLORS[color]
    box(x, dark, 0, 0, W, H)
    x.strokeStyle = line; x.lineWidth = 3; x.strokeRect(36, 36, W - 72, H - 72)
    x.lineWidth = 1.4; x.strokeRect(48, 48, W - 96, H - 96)
    // The phases of the moon, the full one in the middle.
    for (const k of [-3, -2, -1, 0, 1, 2, 3]) {
      const small = tight ? 0.72 : 1, size = (k ? 30 : 58) * small, cx = 540 + (k * 104 + Math.sign(k) * 22) * small, cy = tight ? 112 : 142, form = () => circle(x, cx, cy, size)
      inside(x, form, () => {
        box(x, moon, cx - size, cy - size, size * 2, size * 2)
        if (k) { x.fillStyle = dark; circle(x, cx - Math.sign(k) * size * (Math.abs(k) - 0.55) * -0.62, cy, size * 1.02); if (Math.abs(k) < 3) circle(x, cx + Math.sign(k) * size * (1.5 - Math.abs(k) * 0.5), cy, size * 1.04); x.fill() }
      })
      x.strokeStyle = `${line}99`; x.lineWidth = 1.4; form(); x.stroke()
    }
    for (let i = 0; i < 110; i++) { x.fillStyle = `${moon}${Math.round(20 + r() * 90).toString(16).padStart(2, '0')}`; box(x, x.fillStyle, 60 + r() * 960, 60 + r() * 1230, 2, 2) }
    lay(x, 'smooth', 0.4)
  },
}
