// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import { clamp, noise } from '../../../shared/skies/course'

export function fracture(item, attributes, key, s, strike, t, color, hot) {
  const age = t - strike.time
  const dx = key.x - strike.x
  if (age < 0 || age > 0.85 || Math.abs(dx) > 1 || key.width !== 1) return 0
  const { walls, glaze, code } = attributes
  const seed = s * 31 + key.x * 151
  const whole = Math.abs(dx) > 0.65
  const shrink = 1 - clamp((age - 0.26) / 0.33, 0, 1)
  if (shrink > 0) {
    for (let side of whole ? [Math.sign(dx)] : [-1, 1]) {
      const v = noise(seed + side)
      const a = age * (whole ? 0.91 : 1)
      const y = a * (5.8 + 3.35 * v - 10.4 * a)
      const x = key.x + a * (side * (whole ? 3.4 : 4.3) + dx * 1.6)
      const z = -s + (noise(seed + 124 * side) - 0.75) * a * 4.18
      const twist = side * a * (5.2 + v * 4.75)
      const b = item('Fragment', x, y, z, shrink, twist * 0.36, -twist * 0.62, a * (5 + v * 3))
      if (b === undefined) continue
      walls.setXYZW(b, whole ? 0 : side, age, +hot, v)
      glaze.setXYZW(b, color.r, color.g, color.b, +key.dark)
      code.setXYZ(b, key.letter, 1, 0)
    }
  }
  if (!whole && age < 0.59) {
    for (let j = 0; j < 12; j++) {
      const angle = j * 2.399 + seed
      const size = (0.037 + noise(seed + j) * 0.11) * (1 - (age / 0.59) ** 3)
      const spin = age * (8 + j * 1.54)
      const span = (noise(seed - j) * 4.25 + 3.3) * age
      item(
        'Chip',
        key.x + Math.cos(angle) * span,
        age * (3.54 + 5.19 * noise(seed + j + 52) - 13.4 * age),
        -s + Math.sin(angle) * span,
        size,
        spin,
        angle,
        spin * 0.73,
        size * 0.37,
        size * 0.65,
      )
    }
  }
  return 1 - clamp((age - 0.64) / 0.21, 0, 1)
}

