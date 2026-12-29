// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck

import * as T from 'three'
import { ahead, at, clamp, hazards, lerp, noise, starts, sweets, terrain } from '../../../shared/skies/course'
import { fracture } from './fracture'
import { halls, lift, rooms } from './halls'
import { lens } from './lens'
import { ART, mobile } from './load'
import { paint, spriteTexture, typeAtlas, workshop } from './paint'
import { particles } from './particles'
import { createSnow, decorateKeys, restoreKeys } from './xmas'
import { runner } from './runner'
import { sky, skyline } from './sky'
import { stormfront } from './storm'

const $ = (id) => document.getElementById(id)
const vec = (x, y, z) => new T.Vector3(x, y, z)
const { sin, cos, PI } = Math
const ink = (h) => new T.Color('#' + h).convertLinearToSRGB()

function farKey(cap) {
  const g = new T.BufferGeometry(),
    indices = [],
    order = []
  for (const i of [2, 5, 7, 9, 11, 14, 17, 18]) {
    for (let q = 0; q < 4; q++) for (let k of [0, 2, 4, 7]) order.push(i * 40 + q * 10 + k)
  }
  for (const [id, attr] of Object.entries(cap.attributes)) {
    const span = attr.itemSize,
      raw = new attr.array.constructor(order.length * span)
    order.forEach((v, i) => raw.set(attr.array.subarray(v * span, (v + 1) * span), i * span))
    g.setAttribute(id, new T.BufferAttribute(raw, span, attr.normalized))
  }
  for (let i = 0; i < order.length - 16; i++) {
    const next = i % 16 === 15 ? i - 15 : i + 1
    indices.push(i, i + 16, next, next, i + 16, next + 16)
  }
  const end = order.length - 16
  for (let i = 1; i < 15; i++) indices.push(end, end + i + 1, end + i)
  g.setIndex(indices)
  return g
}
function stroke(age) {
  if (age > 0.37) return 0
  const down = clamp(age / 0.035, 0, 1),
    release = Math.max(0, age - 0.086)
  return down * down * (3 - 2 * down) * Math.exp(-23 * release) * Math.cos(32 * release)
}
export async function view(canvas, options = {}) {
  const xmas = !!options.xmas
  if (xmas) decorateKeys()
  else restoreKeys()
  const render = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  const camera = new T.PerspectiveCamera(51, 1, 0.065, 213),
    scene = new T.Scene()
  const optics = lens(render, camera, mobile)
  const casts = new T.Scene(),
    lamp = new T.OrthographicCamera(-3.3, 3.3, 3.3, -3.3, 0.1, 16),
    shade = new T.WebGLRenderTarget(256, 256)
  const loader = new T.TextureLoader(),
    maps = {}
  await Promise.all(
    Object.entries(ART.maps).map(async ([name, jpeg]) => {
      const map = await loader.loadAsync(jpeg)
      map.wrapT = map.wrapS = T.RepeatWrapping
      map.anisotropy = mobile ? 1 : 4
      maps[name] = { value: map }
    }),
  )
  const probe = new T.PerspectiveCamera(107, 1.77, 0.2, 220)
  const worldMap = new T.WebGLRenderTarget(mobile ? 192 : 384, mobile ? 108 : 216, {
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  probe.layers.set(1)
  let probeTime = -10
  const uniforms = {
    horizon: { value: worldMap.texture },
    rainGlass: { value: null },
    under: { value: new T.Matrix4() },
    mirrorPass: { value: 0 },
    ...maps,
    expression: { value: new T.Vector4() },
    storm: { value: new T.Vector3() },
    impact: { value: new T.Vector4() },
    wind: { value: 0 },
    sun: { value: vec(1, 0.884, 0.703) },
    ambient: { value: vec(1, 1, 1) },
    mist: { value: ink('ffd6be') },
    paw: { value: vec(0, 0, 0) },
    atlas: { value: typeAtlas() },
    shadowTex: { value: shade.texture },
    shadowMat: { value: new T.Matrix4() },
  }
  const weather = sky(render, scene, camera),
    far = paint(uniforms, false, 'FAR'),
    actor = paint(uniforms, false, 'PIP'),
    mat = paint(uniforms),
    caps = paint(uniforms, true),
    typekey = paint(uniforms, true)
  typekey.defines.TYPEWRITER = 1
  const fragments = paint(uniforms, true)
  fragments.defines.FRAGMENT_KEY = 1
  const dragon = paint(uniforms, false, 'DRAGON'),
    owl = paint(uniforms, false, 'OWL'),
    crafted = paint(uniforms, false, 'CRAFT')
  const canopy = paint(uniforms, false, 'CANOPY'),
    rock = paint(uniforms, false, 'ROCK'),
    sweet = paint(uniforms, false, 'CANDY'),
    cake = paint(uniforms, false, 'BAKED'),
    water = paint(uniforms, false, 'WATER')
  const reflection = new T.PerspectiveCamera(),
    invertY = new T.Matrix4().makeScale(1, -1, 1)
  reflection.matrixAutoUpdate = false
  reflection.matrixWorldAutoUpdate = false
  reflection.layers.set(2)
  const puddle = new T.WebGLRenderTarget(mobile ? 368 : 768, mobile ? 207 : 432)
  uniforms.rainGlass.value = puddle.texture
  let wetTime = -10
  const shapes = workshop(),
    rabbit = runner(shapes, actor, xmas),
    fx = particles(scene)
  casts.overrideMaterial = new T.MeshBasicMaterial({ color: 0x000000, side: T.DoubleSide })
  casts.add(rabbit.root)
  const ice = new T.MeshBasicMaterial({
    color: 0x69eaff,
    transparent: true,
    opacity: 0.33,
    depthWrite: false,
  })
  const ghost = runner(shapes, ice)
  scene.add(ghost.root)
  // 多人：最多再放 7 个玩家角色，位置每帧由调用方给（大屏/手机都用得上）
  const peers = Array.from({ length: 7 }, () => runner(shapes, actor, xmas))
  for (const peer of peers) {
    peer.root.visible = false
    scene.add(peer.root)
  }
  let orbit = null
  const batches = {},
    transform = new T.Object3D(),
    palette = {}
  shapes.DistantCap = farKey(shapes.Cap)
  shapes.Fragment = shapes.DistantCap.clone()
  shapes.Chip = new T.IcosahedronGeometry(1)
  const chips = new T.MeshBasicMaterial({ color: 0xffecae })
  const materials = {
    Cap: caps,
    DistantCap: caps,
    Ivory: caps,
    Round: typekey,
    Fragment: fragments,
    Maple: canopy,
    Oak: canopy,
    Blossom: canopy,
    Evergreen: canopy,
    Fir: canopy,
    Islet: rock,
    Cascade: water,
    Macaron: cake,
    Chocolate: sweet,
    Mint: sweet,
    Bonbon: sweet,
    Alps: far,
    Citadel: far,
    TeaHouse: far,
    IcePalace: far,
    Viaduct: far,
    Wyrm: dragon,
    Scale: dragon,
    Owl: owl,
    Wing: owl,
    Rotor: crafted,
    Spindle: crafted,
    ClockHall: crafted,
    CrystalHall: crafted,
    CocoaHall: crafted,
    Gate: crafted,
    Lamp: crafted,
    Lantern: crafted,
    Chip: chips,
  }
  for (let [name, max] of Object.entries({
    Fragment: 16,
    Chip: 64,
    Round: 550,
    Ivory: 690,
    CocoaHall: 12,
    ClockHall: 16,
    CrystalHall: 15,
    Owl: 2,
    Wyrm: 2,
    Wing: 6,
    Scale: 28,
    Rotor: 56,
    Spindle: 24,
    Cap: 265,
    DistantCap: 590,
    Socket: 220,
    Chocolate: 90,
    Gate: 3,
    Comet: 34,
    Lamp: 34,
    Macaron: 18,
    Bonbon: 46,
    Balloon: 8,
    Mint: 8,
    Lantern: 24,
    Snowflake: 64,
    Maple: 16,
    Fir: 172,
    Oak: 30,
    Islet: 32,
    Alps: 24,
    Citadel: 15,
    Blossom: 72,
    Evergreen: 72,
    Cascade: 16,
    TeaHouse: 30,
    IcePalace: 15,
    Viaduct: 10,
  })) {
    const geo = shapes[name]
    const keycap = materials[name]?.defines?.CAP
    if (keycap) {
      geo.setAttribute('walls', new T.InstancedBufferAttribute(new Float32Array(max * 4), 4))
      geo.setAttribute('glaze', new T.InstancedBufferAttribute(new Float32Array(max * 4), 4))
      geo.setAttribute('code', new T.InstancedBufferAttribute(new Float32Array(max * 3), 3))
    }
    const model = new T.InstancedMesh(geo, materials[name] || mat, max)
    if (!keycap && name !== 'Socket') model.layers.enable(2)
    if (model.material.defines?.FAR) model.layers.enable(1)
    model.frustumCulled = false
    model.count = 0
    batches[name] = model
    scene.add(model)
  }
  function item(n, x, y, z, scale = 1, ry = 0, rz = 0, rx = 0, sy = scale, sz = scale) {
    if (
      mobile &&
      !['Cap', 'DistantCap', 'Round', 'Ivory'].includes(n) &&
      !rabbit.root.userData.falling
    ) {
      const offset = z - rabbit.root.position.z
      const extent = n === 'Cascade' ? 3 : Math.abs(scale) * 1.84
      if (
        Math.abs(x - rabbit.root.position.x) >
        Math.max(0, 8 - offset) * camera.aspect * 0.72 + extent + 2.9
      )
        return
    }
    const b = batches[n]

    if (b.count >= b.instanceMatrix.count) return
    if (onCourse) y += elevation(-z)
    transform.position.set(x, y, z)
    transform.scale.set(scale, sy, sz)
    transform.rotation.set(rx, ry, rz)
    transform.updateMatrix()
    b.setMatrixAt(b.count, transform.matrix)
    return b.count++
  }
  const backing = new T.InstancedMesh(
    new T.BoxGeometry(1, 1, 1),
    new T.MeshBasicMaterial({ color: 0x0b171b }),
    740,
  )
  backing.frustumCulled = false
  scene.add(backing)
  batches.Backing = backing

  for (const [name, color] of [
    ['Lip', 0xffba3d],
    ['Ledge', 0xb4fffb],
  ]) {
    const rail = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ color }), 16)
    rail.frustumCulled = false
    batches[name] = rail
    scene.add(rail)
  }
  const dropShadow = new T.PlaneGeometry(1, 1)
  const shadeMat = new T.MeshBasicMaterial({
    map: spriteTexture('soft'),
    transparent: true,
    depthWrite: false,
    opacity: 0.82,
    color: 0x1a1529,
  })
  const patches = new T.InstancedMesh(dropShadow, shadeMat, 64)
  patches.frustumCulled = false
  batches.Shadow = patches
  scene.add(patches)
  let onCourse = false,
    elevation = () => 0
  const interiors = halls(scene, uniforms)
  const stars = (i, x, y, z, ...more) => fx.point(i, x, y + (onCourse ? elevation(-z) : 0), z, ...more)
  const storm = stormfront(scene, stars, uniforms, mobile)
  const flakes = xmas ? createSnow(scene) : null

  let region = -1,
    quality = 1
  function resize() {
    let w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight
    render.setPixelRatio(
      Math.max(
        0.65,
        Math.min(
          devicePixelRatio,
          mobile ? 1.78 : 1.8,
          Math.sqrt((mobile ? 940000 : 3100000) / (w * h)),
        ) * quality,
      ),
    )
    render.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  let resized = false
  const onResize = () => {
    resize()
    resized = true
  }
  window.addEventListener('resize', onResize)
  render.domElement.addEventListener('webglcontextrestored', () => {
    resized = true
    probeTime = -10
  })
  function compareRegion(i) {
    const n = Math.floor(i / 5)
    if (n === region) return
    region = n
    uniforms.mist.value = ink(['8ac6be', '9078b1', 'a8c8ff'][n])
    uniforms.ambient.value = [vec(0.988, 1.01, 0.956), vec(0.89, 0.83, 0.99), vec(0.92, 0.99, 1.08)][n]
    uniforms.sun.value = [vec(1, 0.946, 0.66), vec(1, 0.737, 0.62), vec(0.8, 0.91, 1)][n]
  }
  function course(p, t, strikes) {
    const wall = (key) => {
      if (!key) return -1
      return -0.207 * stroke(t - key.hit)
    }
    let pressed = 0
    const c = p.crash
    const opening = c?.drop && !c.side ? clamp((c.age - 0.03) * 3.2, 0, 1) : 0
    const separation = opening * opening * (3 - 2 * opening)
    const profile = [-0.046, -0.012, 0.04, 0.097, -0.047, -0.012, 0.048, 0.098]
    for (let s = Math.floor(p.s) - 5; s < p.s + (mobile ? 40 : 57); s++) {
      const belt = p.belt > 0 ? Math.floor(p.belt) : 0
      const row = p.belt > 0 ? terrain[(s + belt + 8) % 8] : terrain[s]
      const z = -s + (p.belt % 1) + (separation ? Math.sign(c.targetS - s) * 0.57 * separation : 0)
      if (!row || row.skip) continue
      if (mobile && s < p.s - 2.9 && !c) continue
      const { mid, half } = row
      const round = row.i === 7 || row.i === 11
      const keyboard = row.i === 1 || row.i === 6 || row.i === 13
      const model = round
        ? 'Round'
        : keyboard
          ? 'Ivory'
          : s - p.s > (mobile ? 7 : 14)
            ? 'DistantCap'
            : 'Cap'
      const attrs = shapes[model].attributes
      const strike = strikes.get(s)
      for (const k of row.keys) {
        const broken = strike
          ? fracture(
              item,
              shapes.Fragment.attributes,
              k,
              s,
              strike,
              t,
              (palette[k.hex] ||= ink(k.hex)),
              row.i === 4,
            )
          : 0
        let age =
          p.belt > 0 && k.x === 0 && s === Math.round(p.belt % 1) ? (p.belt % 1) * 0.22 : t - k.hit
        const travel = stroke(age)
        const pulse = age < 0.44 ? Math.max(travel, 0.74 * Math.exp(-8 * age)) : 0
        const weight =
          k === p.key && p.ground && !p.fresh && !p.belt
            ? clamp(1 - Math.hypot(p.vx, p.vs) * 0.45, 0, 1)
            : 0
        const press = Math.max(weight * 0.147, travel * 0.207) + Math.min(0, travel * 0.207)
        const swivel = travel * clamp((k.touchX || 0) * 0.07, -0.034, 0.034)
        if (k === p.key && p.ground) pressed = press * 0.64
        const tilt = keyboard || round ? 0 : profile[(s + belt + 8) % 8]
        const x = k.x + (separation && row.split ? Math.sign(k.x - mid) * 0.42 * separation : 0)
        const b = item(model, x, -press - 0.742 * broken, z, k.width, 0, -swivel, tilt, 1, 1)
        if (model === 'Cap' && !p.belt) {
          const offset = (k.width + 0.98) * 0.5
          attrs.walls.setXYZW(
            b,
            wall(at(k.x - offset, s)),
            wall(at(k.x + offset, s)),
            wall(at(k.x, s + 1)),
            wall(at(k.x, s - 1)),
          )
          if (pulse > 0.07 && !p.crash)
            for (let d of [-1, 1]) {
              stars(1, x + d * 0.47 * k.width, -0.084, z + 0.193, 0.62, 0xffb236, 0.82 * pulse)
              stars(1, x + d * 0.167, -0.094, z + 0.472, 0.56, 0xff8b10, 0.62 * pulse)
            }
        } else attrs.walls.setXYZW(b, 0, 0, 0, 0)
        if (s < p.s + (mobile ? 4 : 11)) item('Socket', x, 0, z)
        let tone = k.hex,
          dark = k.dark
        if (round) {
          dark = (row.s + Math.round(k.x)) % 4 !== 0
          tone = dark ? (row.i === 7 ? '163b36' : '233950') : 'fff5cc'
        } else if (keyboard && !row.pad) {
          const black = [1, 2, 4, 5, 6].includes((Math.round(k.x) + 21) % 7)
          dark = row.i === 1 || black
          tone =
            row.i === 1
              ? ['682c19', '943d1c', '7c3524', '562529'][(s + Math.round(k.x) + 9) % 4]
              : black
                ? '202030'
                : row.i === 6
                  ? 'fff2c6'
                  : 'caefff'
        }
        const hex = row.takeoff ? 'ffae32' : tone
        const color = (palette[hex] ||= ink(hex))
        attrs.glaze.setXYZW(b, color.r, color.g, color.b, row.takeoff ? 0 : +dark)
        attrs.code.setXYZ(b, row.takeoff ? 52 : k.letter, k.width, pulse)
        item('Backing', x, -0.923, z, k.width, 0, 0, 0, 0.2, 1)
      }
      if (!p.belt && (row.takeoff || row.landing)) {
        const front = !!row.takeoff,
          edge = z + (front ? -0.496 : 0.496)
        item(front ? 'Lip' : 'Ledge', mid, -0.154, edge, half * 2 + 1, 0.0, 0, 0, 0.059, 0.032)
        if (s - p.s < 16 && !c?.drop) {
          for (let d of [-1, 1]) {
            const x = mid + d * (half + 0.485)
            item(front ? 'Lip' : 'Ledge', x, 0.143, edge, 0.046, 0, 0, 0, 0.61, 0.068)
            stars(1, x, 0.42, edge, 0.94, front ? 0xff9b12 : 0x52ffef, 0.83)
            stars(0, x, 0.42, edge, 0.21, 0xffffc9, 0.92)
          }
        }
      }
      if (row.lamps && !p.belt) {
        for (let d of [-1, 1]) {
          let x = mid + d * (half + 0.568)
          item('Lamp', x, 0, -s)
          stars(1, x, 0.741, -s + 0.04, 0.99, 0xffb34a, 0.91)
          stars(1, x, 0.741, -s + 0.07, 0.57, 0xffd78b, 0.67)
        }
      }
    }
    for (const key of [shapes.Cap, shapes.DistantCap, shapes.Round, shapes.Ivory, shapes.Fragment]) {
      const attrs = key.attributes
      attrs.glaze.needsUpdate = attrs.code.needsUpdate = attrs.walls.needsUpdate = true
    }
    if (p.belt) return 0.04 * (1 + sin(6.283 * p.belt))
    for (let i = 1; i < starts.length; i++) {
      const s = starts[i]
      if (s < p.s - 4.9 || s > p.s + 59) continue
      item('Gate', 0, 0, -s)
      for (let d of [-1, 1]) stars(1, d * 3.57, 3.15, -s, 1.9, 0xff9a46, 0.77)
      stars(1, 0, 4.85, -s + 0.38, 1.69, 0xffac45, 0.88)
      for (let n = 0; n < 18; n++)
        stars(
          0,
          (noise(n) - 0.5) * 6,
          (noise(n + 6) * 5 + t * 0.55) % 4.3,
          -s + 0.24,
          0.106,
          0xfff2a9,
          0.66,
        )
    }
    for (const h of hazards) {
      if (h.s < p.s - 0.95 || h.s > p.s + 46) continue
      const z = -h.s,
        x = h.cx
      if (h.type === 'strike') continue
      if (h.type === 'rotor' || h.type === 'spindle') {
        const gear = h.type === 'rotor'
        for (let c = 0; c < h.n; c++) {
          const position = x + c - (h.n - 1) * 0.5
          if (gear)
            item(
              'Rotor',
              position,
              0.83,
              z + (c % 2) * 0.15,
              0.824,
              0,
              (c % 2 ? 1 : -1) * t * 2.2,
              0,
              0.817,
              0.86,
            )
          else item('Spindle', position, 0.44, z, 1, 0, 0, t * 4.7)
          item('Shadow', position, 0.038, z, 1.66, 0, 0, -PI * 0.5, 1.3, 1)
        }
      } else if (h.type === 'roll') {
        item('Mint', x, 0.635, z, 0.862, t, 0.41, t * 2.74)
        item('Shadow', x, 0.023, z, 2.3, 0, 0, -PI * 0.5, 1.4, 1)
      } else {
        if (h.y > 0)
          for (let n = 0; n < 12; n++)
            stars(1, x + 0.9 * cos(n * 0.524), 0.014, z + 0.48 * sin(n * 0.524), 0.44, 0xff270c, 0.98)
        for (let c = 0; c < h.n; c++) {
          let a = x + c - (h.n - 1) * 0.5
          for (let j = 0; j < h.h / 0.9 - 0.002; j++) item('Chocolate', a, 0.45 + h.y + j * 0.9, z)
          item('Shadow', a, 0.024, z + 0.11, 2.24, 0, 0, -PI * 0.5, 2.05, 1)
        }
      }
    }
    for (let b of sweets) {
      if (b.taken || b.s < p.s - 1 || b.s > p.s + 46) continue
      const y = 0.464 + sin(t * 2.53 + b.s * 0.6) * 0.068
      item('Comet', b.x, y, -b.s, 1, sin(t * 3 + b.s) * 0.68, 0.09 * cos(t * 3 + b.s))
      stars(1, b.x, y, -b.s, 0.947, 0xffc62d, 0.73)
      stars(0, b.x - 0.14, y + 0.14, -b.s + 0.1, 0.135, 0xfff5bc, 0.6 + 0.4 * sin(t * 5 + b.s))
      item('Shadow', b.x, 0.004, -b.s, 0.91, 0, 0, -PI * 0.5, 0.41, 1)
    }
    return clamp(pressed, 0, 0.19)
  }
  function landscape(p, t) {
    for (let q = Math.floor(p.s / 10) - 1; q < Math.floor(p.s / 10) + 6; q++) {
      const d = q % 2 === 0 ? -1 : 1
      const z = -q * 10 - 3
      const bob = sin(q + t * 0.83) * 0.127
      let x = d * (6 + 1.82 * noise(q) + noise(q + 3))
      if (z < -p.s + 4.76) {
        if ((!region || q % 3 === 1) && q % 3 !== 2 && q > 0)
          item(
            'Bonbon',
            x,
            0.76 + bob + noise(q + 1) * 1.74,
            z,
            1.28 + noise(q - 1) * 0.9,
            -d * 0.31,
            d * -0.39 + bob * 0.28,
            -0.13,
          )
        if (region || q % 2 === 1)
          item('Macaron', x + d * 1.87, -1.2 - bob, z + 1.74, 1.984, d + t * 0.09, -d * 0.46, 0.36)
        if (q % 3 !== 0) item('Macaron', -x * 0.89, 0.25 + bob, z - 2, 1.24, -d, 0.21 + d * 0.47, 0.39)
        if (!region && q % 3 === 2)
          item('Bonbon', -x * 1.32, 1.9 + bob, z - 4.3, 1.26, d * 0.17, d * 0.32)
      }
      if (region) {
        let h = region === 1
        const ornament = h ? 'Lantern' : 'Snowflake'
        for (let j = 0; j < 2; j++) {
          const a = (j ? -d : d) * (6.8 + noise(q + 2 * j) * 6)
          const height = 1.4 + 4.25 * noise(8 * q + j) + 0.62 * sin(t * 0.61 + q + j)
          const scale = 1.03 + noise(q + j) * 1.22
          const s = z - 9 - j * 6.4
          item(
            ornament,
            a,
            height,
            s,
            scale,
            0.28 * sin(t * 0.43 + j + q),
            h ? 0.11 * sin(q + t) : t * 0.21 + q,
          )
          stars(1, a, height, s, scale * (h ? 3 : 1.4), h ? 0xff650c : 0x81faff, 0.63)
        }
      }
      if (q % 3 === 0 && !region) {
        item(
          'Balloon',
          d * (9.4 + noise(q) * 2.15),
          2.6 + 0.49 * sin(t * 0.41 + q) + noise(q) * 1.83,
          z - 20,
          1.51 + noise(q + 2) * 1.19,
          t * 0.13,
          0.069 * sin(q + t * 0.34),
        )
      }
    }
  }
  let approach = 0,
    cx = 0,
    cy = 0,
    fov = 51,
    rate = 0,
    frames = 0
  function draw(p, t, dt, save, reset, rival, crowd) {
    resized = false
    compareRegion(p.stage)
    uniforms.wind.value = save.less ? 0 : t
    for (let b of Object.values(batches)) b.count = 0
    let power = save.less ? 0 : 1
    rabbit.root.userData.falling = !!p.crash
    rabbit.root.position.set(p.x, p.y, -p.s)
    const altitude = lift(p.s, t)
    elevation = p.belt ? () => 0 : (s) => lift(s, t) - altitude
    const strikes = storm(item, p, t, save.less)
    chips.color.set(p.stage === 4 ? 0xffc85f : 0xaff9ff)
    onCourse = true
    let pressed = course(p, t, strikes)
    onCourse = false
    interiors(item, p, t, stars)
    if (!rooms[p.stage] || p.stage === 11 || p.stage === 13) landscape(p, t)
    skyline(item, p, region, camera.aspect, mobile ? Math.min(0.8, quality) : quality)
    rabbit.pose(p, t, dt, pressed)
    ghost.root.visible = !!rival
    if (rival) {
      ice.opacity =
        0.315 *
        clamp((Math.hypot(p.x - rival.x, p.s - rival.s) - 0.4) * 1.5, 0, 1) *
        clamp(1 + rival.s - p.s, 0, 1)
      ghost.pose(rival, t, dt, 0)
    }
    for (let i = 0; i < peers.length; i++) {
      const item = crowd && crowd[i]
      if (!item) {
        peers[i].root.visible = false
        continue
      }
      peers[i].root.visible = true
      peers[i].root.position.set(item.x, item.y, -item.s)
      peers[i].pose(item, t, dt, 0)
    }
    for (let b of Object.values(batches)) b.instanceMatrix.needsUpdate = true
    if (orbit) {
      const distance = orbit.dist
      const tx = p.x
      const ty = 0.75 + p.y * 0.45
      const tz = -p.s - 1.1
      camera.position.set(
        tx + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * distance,
        ty + Math.sin(orbit.pitch) * distance,
        tz + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * distance,
      )
      camera.lookAt(tx, ty, tz)
      camera.fov = 51
      camera.updateProjectionMatrix()
    } else {
    const width = camera.aspect,
      zoom = clamp(1.26 / width, 1, 1.53)
    const drift = clamp(p.vs * 0.075, 0, 0.8) * power
    const smooth = reset ? 1 : 1 - Math.exp(-dt * 9.4)
    cx = lerp(cx, p.x * 0.94, smooth)
    cy = lerp(cy, clamp(p.y, 0, 1.45) * 0.35, smooth)
    fov = lerp(fov, 51 + power * clamp(p.vs * 0.66, 0, 8), smooth * 0.6)
    camera.fov = fov
    camera.updateProjectionMatrix()
    const gap = ahead(p)
    const a = gap ? clamp((14 - gap.lip + p.s) / 8, 0, 1) * clamp((gap.end + 0.6 - p.s) / 2.7, 0, 1) : 0
    const angle = a * a * (3 - 2 * a)
    approach = lerp(approach, angle, reset ? 1 : 1 - Math.exp(-dt * 6))
    const high = approach * (save.less ? 0.68 : 1)
    camera.position.set(cx, (2.46 + high * 2.2) * zoom + cy, 4.93 * zoom - p.s + drift * 0.31)
    camera.rotation.set(
      -0.218 - 0.263 * high - clamp(1 - width, 0, 0.6) * 0.095 - 0.021 * cy,
      -p.vx * 0.008 * power,
      -p.vx * 0.003 * power,
      'YXZ',
    )
    if (p.stage % 5 === 4 && !p.crash) {
      camera.rotation.x += 0.051 * (1 - high)
    }
    if (p.crash) {
      const c = p.crash,
        age = c.age
      const curve = (v) => {
        let a = clamp(v, 0, 1)
        return a * a * (3 - 2 * a)
      }
      if (c.drop) {
        const q = curve((age + 0.036) / (c.side ? 0.61 : 0.425))
        const rise = zoom * (save.less ? 3.5 : 3.12)
        const aim = p.y + 0.74
        const ex = c.side ? 2.2 * c.dir : 0
        camera.position.set(
          lerp(cx, p.x + ex, q),
          lerp((2.46 + high * 2.2) * zoom, rise + Math.min(0, aim * 0.2), q),
          -p.s + lerp(4.93 * zoom, c.side ? 3 : 0.086, q),
        )
        camera.lookAt(p.x, lerp(1.29, aim, q), -p.s)
        for (let i = 0; i < 16; i++) {
          const an = i * 2.38,
            r = 0.71 + noise(i) * 0.69,
            dy = (age * 6 + i * 0.64) % 3.3
          stars(0, p.x + r * cos(an), p.y + dy, -p.s + r * sin(an), 0.07, 0xffe9a1, (1 - dy / 3.3) * q)
        }
      } else {
        const q = curve(age / 0.63),
          jolt = power * 0.064 * Math.exp(-age * 9) * sin(52 * age)
        camera.position.set(
          cx + c.dir * q * 2.44 * power + jolt,
          2.46 * zoom + 1.245 * q + jolt,
          -c.s + 4.93 * zoom - 0.84 * q,
        )
        camera.lookAt(p.x, lerp(1.31, 0.52 + p.y * 0.64, curve(age / 0.45)), -p.s)
        if (age > 0.64 && !save.less)
          for (let i = 0; i < 4; i++) {
            const a = age * 6 + i * 1.571
            stars(
              0,
              p.x + 0.43 * cos(a) + c.dir * 0.21,
              1 + 0.086 * sin(2 * a + age * 3),
              -p.s + 0.42 + 0.26 * sin(a),
              0.184,
              0xffdf62,
              1,
            )
          }
      }
    }
    }
    const impact = uniforms.impact.value
    if (impact.z > 0 && !save.less && !p.crash) {
      camera.rotation.z += 0.009 * impact.z * sin(t * 54)
      camera.position.y += 0.064 * impact.z * cos(t * 67)
    }
    if (save.aura)
      stars(1, p.x, p.y + 0.67, -p.s, 2.67, [0, 0xff9318, 0x44ffe8, 0xca74ff][save.aura], 0.69)
    if (p.chase > 0) {
      const gap = p.s - starts[p.stage] - p.chase
      if (gap < 9)
        for (let j = 0; j < 53; j++)
          stars(
            1,
            p.x + (noise(j) - 0.5) * 10,
            -0.04 + noise(j + 7) * 3.5,
            -p.s + Math.min(4.4, gap) + noise(j),
            1.68,
            0xc6325c,
            0.22 * clamp(1 - gap / 9, 0, 1),
          )
    }
    const z = -p.s
    uniforms.paw.value.copy(rabbit.root.position)
    lamp.position.set(p.x - 3.1, 7, z - 2.2)
    lamp.lookAt(p.x, 0, z)
    lamp.updateMatrixWorld()
    uniforms.shadowMat.value.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse)
    fx.update(p, t, dt, render.domElement.height, save.less)
    if (flakes) flakes.update(p, dt)
    weather(p, t, dt, region, quality * (mobile ? 0.69 : 1), save.less, uniforms.storm.value)
    if (t - probeTime > (mobile ? 0.51 : 0.195) || reset) {
      probeTime = t
      probe.position.set(p.x, 1.08, -p.s)
      render.setRenderTarget(worldMap)
      render.render(scene, probe)
    }
    if (p.stage === 9 && (t - wetTime > (mobile ? 0.049 : 0.022) || t < wetTime || reset)) {
      wetTime = t
      camera.updateMatrixWorld()
      reflection.matrixWorld.multiplyMatrices(invertY, camera.matrixWorld)
      reflection.matrixWorldInverse.copy(reflection.matrixWorld).invert()
      reflection.projectionMatrix.copy(camera.projectionMatrix)
      uniforms.under.value.multiplyMatrices(reflection.projectionMatrix, reflection.matrixWorldInverse)
      uniforms.mirrorPass.value = 1
      render.setRenderTarget(puddle)
      render.render(scene, reflection)
      uniforms.mirrorPass.value = 0
    }
    render.setRenderTarget(shade)
    render.render(casts, lamp)
    const post = optics.begin(quality)
    render.render(scene, camera)
    render.autoClear = false
    casts.overrideMaterial = null
    render.render(casts, camera)
    render.autoClear = true
    casts.overrideMaterial = shadowMaterial
    if (post)
      optics.finish(
        rabbit.root.position,
        uniforms.storm.value.x,
        save.less,
        region === 0 && !rooms[p.stage],
      )
    if (dt > 0.001) {
      frames++
      rate += dt
      if (frames >= (mobile ? 55 : 110)) {
        if (rate / frames > (mobile ? 0.0218 : 0.027) && quality > 0.66) {
          quality *= 0.84
          resize()
        }
        rate = frames = 0
      }
    }
  }
  const shadowMaterial = casts.overrideMaterial
  return {
    draw,
    get resized() {
      return resized
    },
    resize,
    setOrbit(next) {
      orbit = next
    },
    burst: fx.burst,
    point: stars,
    dispose() {
      window.removeEventListener('resize', onResize)
      render.dispose()
    },
  }
}
