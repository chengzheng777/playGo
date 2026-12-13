// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'
import { noise } from '../../../shared/skies/course'
import { spriteTexture } from './paint'
export function particles(scene) {
  const particles = [],
    types = [],
    tokens = {}
  for (let mode of ['star', 'soft', 'petal']) {
    const map = spriteTexture(mode),
      geo = new T.BufferGeometry()
    const pos = new T.BufferAttribute(new Float32Array(2400), 3)
    const style = new T.BufferAttribute(new Float32Array(3200), 4)
    const size = new T.BufferAttribute(new Float32Array(800), 1)
    geo.setAttribute('position', pos)
    geo.setAttribute('style', style)
    geo.setAttribute('size', size)
    const mat = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: mode === 'soft' ? T.AdditiveBlending : T.NormalBlending,
      uniforms: { tex: { value: map }, resolution: { value: 800 } },
      vertexShader: `attribute vec4 style;attribute float size;varying vec4 col;uniform float resolution;
  void main(){col=style;vec4 pt=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*pt;gl_PointSize=min(330.,size*resolution/(-pt.z));}`,
      fragmentShader: `uniform sampler2D tex;varying vec4 col;
  void main(){gl_FragColor=texture2D(tex,gl_PointCoord)*col;}`,
    })
    const mesh = new T.Points(geo, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = 4
    scene.add(mesh)
    types.push({ geo, mat, pos, style, size, count: 0 })
  }
  function point(i, x, y, z, r, color, a) {
    let b = types[i],
      j = b.count
    if (j >= 800 || a < 0.001) return
    const rgb = (tokens[color] ||= new T.Color(color).convertLinearToSRGB())
    b.pos.setXYZ(j, x, y, z)
    b.style.setXYZW(j, rgb.r, rgb.g, rgb.b, a)
    b.size.setX(j, r)
    b.count++
  }
  function burst(x, y, z, c, n = 8, power = 1, mode = 0) {
    for (let j = 0; j < n; j++) {
      let t = Math.random() * 6.28,
        f = (0.5 + Math.random() * 1.3) * power
      particles.push({
        x,
        y,
        z,
        a: Math.cos(t) * f,
        b: (1 + Math.random() * 1.5) * power,
        d: Math.sin(t) * f,
        life: 1,
        decay: 1.45 + Math.random(),
        r: power * (0.04 + Math.random() * 0.135),
        c: j % 3 ? c : 0xfffcde,
        mode,
      })
    }
  }
  function update(p, t, dt, height, reduce) {
    for (let j = 0; j < 210; j++) {
      let w = 29,
        fd = ((noise(j + 21) * w + p.s * -1 + w * 201) % w) - 3
      let x = (noise(j + 100) - 0.5) * 28 + Math.sin(j + t * 0.5) * 1.27
      let y = ((8 + noise(j + 34) * 8 - ((t * 0.153) % 8)) % 8) - 1.4
      const r = 0.025 + noise(j + 199) * 0.065
      let a = (0.57 + 0.39 * Math.sin(j + t * 1.5)) * Math.min(1, fd * 0.4 + 0.9)
      if (!reduce && j % 4 === 0) point(2, x, y, -p.s - fd, r * 1.45, 0xffdc74, a * 0.92)
      else point(0, x, y, -p.s - fd, r, 0xfff3ac, a)
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i]
      q.life -= dt * q.decay
      if (q.life <= 0) {
        particles.splice(i, 1)
        continue
      }
      q.x += dt * q.a
      q.y += dt * q.b
      q.z += dt * q.d
      q.b -= dt * 4.4
      point(q.mode, q.x, q.y, q.z, q.r * q.life, q.c, q.life)
      point(1, q.x, q.y, q.z, q.r * q.life * 2, q.c, q.life * 0.48)
    }
    for (let b of types) {
      b.geo.setDrawRange(0, b.count)
      b.pos.needsUpdate = b.style.needsUpdate = b.size.needsUpdate = true
      b.mat.uniforms.resolution.value = height
      b.count = 0
    }
  }
  return { point, update, burst }
}

