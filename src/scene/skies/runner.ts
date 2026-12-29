// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'
import { clamp, lerp } from '../../../shared/skies/course'
import { santaHat } from './xmas'

const { sin, cos } = Math
export function runner(shapes, material, hat = false) {
  const root = new T.Group(),
    body = new T.Group(),
    rig = {}

  const tumble = new T.Group(),
    base = new T.Group()
  root.add(tumble)
  tumble.add(base)
  base.add(body)
  tumble.position.y = 0.565
  base.position.y = -0.565
  function joint(name, parent) {
    const g = shapes[name],
      p = new T.Mesh(g, material)
    p.position.copy(g.userData.pivot)
    if (parent) p.position.sub(shapes[parent].userData.pivot)
    ;(parent ? rig[parent] : body).add(p)
    rig[name] = p
  }
  joint('Coat')
  joint('Head', 'Coat')
  joint('Collar', 'Coat')
  joint('Satchel', 'Coat')
  for (let c of ['R', 'L']) {
    joint('Ear' + c, 'Head')
    joint('Eye' + c, 'Head')
    joint('Iris' + c, 'Eye' + c)
    joint('Brow' + c, 'Head')
    joint('Arm' + c, 'Coat')
    joint('Elbow' + c, 'Arm' + c)
    joint('Thigh' + c)
    joint('Shin' + c, 'Thigh' + c)
    joint('Boot' + c, 'Shin' + c)
  }
  function ribbon(index) {
    const g = new T.BufferGeometry(),
      idx = [],
      paint = []
    const count = 26
    for (let i = 0; i <= count; i++) {
      let color = i === 22 || i === 24 ? [255, 183, 68] : [242, 76 + index * 24, 24 + index * 12]
      for (let j = 0; j < 4; j++) {
        paint.push(...color, 0)
        if (i > 0 && j > 0) {
          const v = i * 4 + j
          idx.push(v - 5, v - 4, v, v - 5, v, v - 1)
        }
      }
    }
    const pos = new T.BufferAttribute(new Float32Array(12 * (count + 1)), 3)
    g.setAttribute('position', pos)
    g.setAttribute('paint', new T.BufferAttribute(new Uint8Array(paint), 4, true))
    g.setIndex(idx)
    const mesh = new T.Mesh(g, material)
    mesh.frustumCulled = false
    rig.Coat.add(mesh)
    return (t, run, air) => {
      for (let i = 0; i <= count; i++) {
        const u = i / count,
          wind = sin(t * (4 + run * 5) - u * 6 + index)
        for (let j = 0; j < 4; j++) {
          const v = j / 3 - 0.5,
            a = u * (1 - 0.23 * index) * (1 - (i === count && j !== 0 && j !== 3 ? 0.068 : 0))
          const x =
            -0.17 - a * (0.598 + 0.223 * index - run * 0.21 + sin(t * 2 + u * 2) * 0.069) + -v * 0.072
          const y =
            0.29 +
            v * (0.175 - 0.037 * index) +
            0.013 * sin(j * 2) +
            a * (wind * 0.108 + run * 0.135 + 0.13 * air - 0.154 - 0.26 * index + 0.091 * sin(a * 5))
          const z = 0.203 + a * (0.407 + 0.11 * index + run * 0.62) - v * 0.059 + wind * 0.035 * a
          pos.setXYZ(i * 4 + j, x, y, z)
        }
      }
      pos.needsUpdate = true
      g.computeVertexNormals()
    }
  }
  const scarves = [ribbon(0), ribbon(1)]
  if (hat) {
    rig.Head.updateWorldMatrix(true, false)
    const box = new T.Box3().setFromObject(rig.Head)
    const size = new T.Vector3()
    box.getSize(size)
    const at = new T.Vector3()
    rig.Head.getWorldPosition(at)
    const cap = santaHat(size.x > 0.05 ? size.x : 0.34)
    cap.position.set(0, box.max.y - at.y - size.y * 0.06, 0)
    rig.Head.add(cap)
  }
  let resting = 0,
    look = 0,
    stride = 0,
    turn = 0,
    run = 0,
    air = 0,
    sway = 0
  const cap = (x) => clamp(x, 0, 1),
    ease = (x) => cap(x) ** 2 * (3 - 2 * cap(x))
  const arc = (x) => sin(cap(x) * Math.PI)
  function pose(p, t, dt, pressed) {
    const speed = Math.hypot(p.vx, p.vs),
      c = p.crash,
      a = c?.age || 0
    const damp = 1 - Math.exp(-19 * dt)
    run = lerp(run, clamp(speed / 2.4, 0, 1), damp)
    air = lerp(air, p.ground ? 0 : 1, damp)
    resting = speed < 0.1 && p.ground && !c ? resting + dt : 0
    const greet = p.fresh || resting > 2.35
    if (p.fresh) {
      turn = 2.17
      run = air = sway = 0
    }
    if (greet && !p.fresh) turn = lerp(turn, 2.17, damp * 0.17)
    if (speed > 0.12) {
      const bearing = Math.atan2(-p.vx, p.vs)
      turn += Math.atan2(sin(bearing - turn), cos(bearing - turn)) * damp
    }
    if (c) turn = lerp(turn, 0, damp * 0.7)
    sway = lerp(sway, -p.vx * 0.028, damp)
    stride = p.strides ?? stride + (speed * dt) / (0.48 + 0.106 * speed)
    const angle = (stride - 0.2) * Math.PI
    const swing = cos(angle),
      pump = sin(angle),
      weight = run * (1 - air)
    const breath = sin(t * 3.14)
    const flight = air * (!c ? 1 : 0)
    const hit = c && !c.drop ? ease(a / 0.18) : 0
    const drop = c?.drop ? ease(a / 0.21) : 0
    const spring = arc((t - p.landed) / 0.205) || 0
    const impact = arc((a - 0.63) / 0.21)
    root.position.set(p.x, p.y - 0.029 - pressed, -p.s)
    root.rotation.y = turn
    tumble.rotation.set(0, 0, 0)
    tumble.position.y = 0.565
    if (c) {
      if (c.drop) {
        tumble.rotation.set(
          (c.side ? 2.25 : 1.62) * ease(a / 0.49) + 0.15 * sin(8 * a),
          c.dir * 0.39 * ease(a / 0.75),
          c.dir * (0.15 + 1.47 * a) * drop,
        )
      } else {
        const tip = ease((a - 0.055) / 0.535),
          settle = ease((a - 0.554) / 0.128)
        tumble.rotation.set(
          tip * 1.59 + 0.14 * arc((a - 0.08) / 0.44) - 0.22 * impact,
          c.dir * tip * 0.63,
          c.dir * (0.32 * arc(a / 0.65) + 0.128 * tip),
        )
        tumble.position.y = 0.565 - 0.231 * settle + 0.056 * impact
      }
    }
    const lift = (-0.048 + 0.122 * (0.5 - 0.5 * cos(2 * angle))) * weight
    body.position.set(
      -0.032 * swing * weight,
      0.009 * breath * (1 - weight) + lift - 0.082 * spring + 0.022 * flight,
      0,
    )
    rig.Coat.rotation.set(
      -0.066 -
        (0.245 + 0.073 * clamp(speed / 10, 0, 1)) * run +
        0.045 * pump * weight -
        0.144 * spring +
        0.063 * flight,
      0.205 * swing * weight,
      0.092 * swing * weight + sway * 0.72 + 0.018 * sin(t * 1.84),
    )
    rig.Head.rotation.set(
      0.165 * run +
        0.031 * breath +
        0.116 * flight -
        0.052 * sin(angle * 2 - 0.4) * weight +
        0.34 * hit -
        0.15 * spring,
      0.164 * sin(t * 1.2) * (1 - run) - swing * weight * 0.16,
      -0.082 * swing * weight + 0.029 * cos(t * 2.3),
    )
    look = p.fresh ? 1 : lerp(look, greet ? 1 : 0, damp * (greet ? 0.19 : 0.62))
    rig.Head.rotation.y = lerp(rig.Head.rotation.y, 0.64 + 0.092 * sin(1.56 * t), look)
    rig.Head.rotation.x = lerp(rig.Head.rotation.x, 0.141 + sin(t * 3) * 0.038, look)
    rig.Head.rotation.z = lerp(rig.Head.rotation.z, 0.079 + 0.052 * cos(2 * t), look)
    const grin = look * (0.235 + 0.765 * ease((cos(1.17 * t - 1.12) - 0.15) / 0.72))
    const wink = look * ease((cos(0.95 * t - 2.47) - 0.949) / 0.045)
    const shock = cap(drop + flight * 0.53)
    const glance = look * ease((sin(t * 1.23 + 2.04) - 0.68) / 0.27)
    if (material.uniforms)
      material.uniforms.expression.value.set(grin, shock, hit, clamp(0.97 - 0.4 * run, 0, 1))
    rig.Head.rotation.y += glance * 0.295
    rig.Head.rotation.z -= wink * 0.123 + hit * 0.18
    rig.Head.rotation.x -= 0.046 * grin + 0.085 * drop
    rig.Satchel.rotation.set(
      -0.041 - 0.21 * (0.5 + 0.5 * sin(angle * 2 - 0.81)) * weight - 0.27 * flight - 0.13 * spring,
      0,
      0.152 * pump * weight,
    )
    rig.Collar.rotation.z = weight * 0.076 * sin(angle - 0.44)
    for (let j = 0; j < 2; j++) {
      const k = j ? 'R' : 'L',
        sign = j ? 1 : -1
      const blink = 1 - 0.953 * arc(((t + j * 0.003 + 1.24) % 3.68) / 0.148)
      const pupil = rig['Iris' + k]
      pupil.position.x = -glance * 0.012 + sign * 0.002 * grin + hit * 0.011 * cos(a * 22)
      pupil.position.y = 0.004 + shock * 0.007 + sin(t * 2.1) * 0.002 + hit * 0.009 * sin(a * 22)
      pupil.scale.setScalar(1 - 0.18 * shock)
      rig['Eye' + k].scale.y =
        c && !c.drop && a < 0.68
          ? 0.081
          : lerp(blink, 1.13, shock) * (1 - 0.13 * grin) * (1 - (j ? 0.13 : 0.94) * wink)
      rig['Brow' + k].position.y =
        0.332 +
        grin * 0.011 +
        shock * 0.012 +
        sign * glance * 0.012 -
        (j ? 0.009 : -0.008) * wink -
        0.009 * run
      rig['Brow' + k].rotation.z =
        sign * ((c?.drop ? 0.29 : hit ? -0.37 : 0.05) + 0.092 * cos(2.15 * t))
      const f = ((stride + j) % 2) / 2,
        phase = swing * (j ? -1 : 1)
      const thigh = rig['Thigh' + k],
        shin = rig['Shin' + k],
        boot = rig['Boot' + k]

      const length = p.phaseLen || 1.02
      const stance = clamp(0.145 / length, 0.086, 0.244)
      const off = cap((f - stance) / (1 - stance)),
        reach = length * stance
      const x =
        f <= stance
          ? lerp(-reach, reach, f / stance)
          : reach * cos(off * Math.PI) + 0.112 * sin(2 * off * Math.PI)
      const rise = (0.22 * arc(off / 0.91) ** 1.45 + 0.046 * arc((off - 0.47) / 0.46)) * weight
      const ankle = rise + 0.094,
        hip = 0.331 + body.position.y
      let dy = clamp(hip - ankle, 0.036, 0.268),
        dz = x * weight
      const upper = 0.144,
        lower = 0.119
      const len = clamp(Math.hypot(dy, dz), 0.036, upper + lower - 0.0005)
      const knee = Math.acos(
        clamp((len * len - upper * upper - lower * lower) / (2 * upper * lower), -1, 1),
      )
      let u = Math.atan2(-dz, dy) + Math.atan2(lower * sin(knee), upper + lower * cos(knee))
      let v = -knee,
        toe = -u - v - 1.31 * arc(off / 0.7) * weight + 0.19 * arc((off - 0.65) / 0.35) * weight
      u = lerp(u, 0.32 + sign * 0.79, flight)
      v = lerp(v, -1.11 + sign * 0.28, flight)
      toe = lerp(toe, 0.09, flight)
      if (c) {
        const kick = 0.4 * sin(15 * a + j * 3.14)
        u = lerp(u, 0.14 + kick + 0.42 * sign, drop)
        u = lerp(u, 0.37 + 0.74 * arc(a / 0.76) + kick * (1 - ease(a / 0.94)), hit)
        v = lerp(v, -0.68 + 0.41 * kick, drop)
        v = lerp(v, -0.69 - 0.48 * arc((a - 0.14) / 0.63), hit)
        toe = lerp(toe, 0.21, hit + drop)
      }
      thigh.rotation.set(
        u,
        -0.09 * sign * weight,
        sign * (0.061 + 0.14 * flight + 0.232 * hit + 0.21 * drop),
      )
      shin.rotation.x = v
      shin.position.y = -upper
      boot.position.y = -lower
      boot.rotation.x = toe
      const flutter = sin(19 * a + sign * 0.6)
      const arms = rig['Arm' + k],
        elbow = rig['Elbow' + k]
      arms.rotation.set(
        -phase * 1.13 * weight -
          0.35 * run +
          0.081 +
          sin(t * 3.1 + j) * 0.049 +
          (hit + drop) * 0.49 * flutter,
        0,
        sign *
          (0.122 +
            0.2 * run +
            flight * 1.15 +
            drop * (2.1 + 0.37 * flutter) +
            hit * (1.36 + 0.63 * arc(a / 0.61))),
      )
      if (!j) {
        const wave = look * ease((sin(t * 1.17 - 0.18) - 0.52) / 0.4)
        arms.rotation.z -= wave * (1.54 + 0.26 * sin(t * 11.4))
        arms.rotation.x += wave * 0.94
        elbow.rotation.z = -wave * (1.1 + 0.16 * cos(12.7 * t))
      }
      elbow.rotation.x =
        0.14 + (0.89 - 0.28 * phase) * weight + 0.23 * flight + 0.51 * hit + 0.36 * drop
      rig['Ear' + k].rotation.set(
        0.072 +
          0.072 * sign +
          0.06 * sin(t * 3 + j) +
          run * 0.427 +
          weight * 0.21 * sin(2 * angle - 1.31 + j * 0.37) +
          0.112 * flight +
          0.4 * spring +
          grin * 0.087 * sign +
          wink * 0.48 * (1 - j) +
          drop * 0.36 -
          hit * (0.64 + 0.28 * impact),
        0.08 * sign * sin(t * 2),
        -sign *
          (0.15 + 0.106 * run + 0.073 * sin(t * 3.14 + j) + flight * 0.25 + hit * 0.38 + drop * 0.14),
      )
    }
    scarves.forEach((f) => f(t, run, flight + drop))
  }
  return { root, pose }
}
