// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'
import { clamp, stageSize, starts } from '../../../shared/skies/course'
export function lift(s, t) {
  const i = starts.findIndex((z) => z > s) - 1
  if (![2, 6, 10, 12].includes(i)) return 0
  const r = s - starts[i],
    length = stageSize[i]
  const q = clamp(Math.min(r, length - r) / 5, 0, 1)
  if (i === 2) return 2.65 * Math.sin((r * Math.PI) / length) ** 2
  if (i === 6) return q * 0.83 * Math.sin(0.339 * r)
  if (i === 12) return q * (0.7 * Math.cos(0.25 * r + t * 0.66) + 0.831 * Math.sin(0.24 * r))
  return q * 0.69 * Math.sin(0.265 * r)
}
export const rooms = {
  1: 'CocoaHall',
  6: 'ClockHall',
  7: 'ClockHall',
  11: 'CrystalHall',
  13: 'CrystalHall',
}
export function halls(scene, uniforms) {
  const lake = new T.Mesh(
    new T.PlaneGeometry(17, 55, 90, 229),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: `
 uniform float wind;
 varying vec3 P;
 void main(){
   vec4 pt=modelMatrix*vec4(position,1.);
   pt.y+=.106*sin(pt.x*2.1+wind+sin(pt.z+wind))+.077*sin(pt.z*2.03+wind*2.3);
   P=pt.xyz;
   gl_Position=projectionMatrix*viewMatrix*pt;
 }`,
      fragmentShader: `
 varying vec3 P;uniform float wind;uniform sampler2D mossy_rock_nor_gl;
 void main(){
   vec3 n=texture2D(mossy_rock_nor_gl,P.xz*.065+vec2(.0,wind*.031)).xyz;
   vec3 m=texture2D(mossy_rock_nor_gl,P.zx*.112+vec2(.0,wind*.027)).xyz;
   vec3 N=normalize(vec3(.55*(n.r+m.g-1.),1.,.36*(n.g+m.r-1.)));
   vec3 R=reflect(normalize(P-cameraPosition),N);
   vec3 color=mix(vec3(.192,.043,.016),vec3(.638,.261,.096),clamp(R.y,0.,1.));
   color+=vec3(1.,.823,.48)*(.4*pow(max(0.,R.x*.6+R.y*.8),14.)+.83*pow(max(0.,-.76*R.z+.65*R.y),55.));
   color*=.52+.48*smoothstep(1.72,4.25,abs(P.x));
   gl_FragColor=vec4(color,1.);
 }`,
    }),
  )
  lake.rotation.x = -Math.PI / 2
  scene.add(lake)
  return (item, p, t, stars) => {
    lake.visible = false
    if (p.belt) return
    for (const [key, hall] of Object.entries(rooms)) {
      let i = +key
      const a = starts[i],
        b = a + stageSize[i]
      if (a - p.s > 34 || b + 5 < p.s) continue
      const offset = i === 6 ? 3 : i === 11 ? 15 : 5
      const limit = i === 6 ? 32 : b - a - 3
      for (let r = offset; r < limit; r += 6) {
        const z = -a - r
        if (z > -p.s + 6 || z < -p.s - 47) continue
        item(hall, 0, 0, z)
        for (let d of [-1, 1]) {
          const tint = i === 1 ? 0xff9118 : i < 10 ? 0xffb136 : 0x74e7ff
          stars(1, 6.37 * d, 3.4, z - 2.49, 3.8, tint, 0.872)
          if (i === 1) item('Bonbon', 7.28 * d, 1.94, z, 1.31, -d * 1.21, d * 0.48)
          if (i === 6 || i === 7) item('Rotor', 7.187 * d, 2.22, z, 2.417, -d * 1.57, t * 0.657 * d)
          if (i > 10) item('Snowflake', 6.83 * d, 2.64, z, 1.19, d * 1.51, t * 0.44 * d)
        }
      }
      if (i === 1) {
        lake.visible = true
        lake.position.set(0, -1.72, -a - stageSize[1] / 2)
      }
    }
  }
}

