// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'
import { clamp, noise } from '../../../shared/skies/course'

function weather() {
  const n = 64,
    field = new Float32Array(n * n * n)
  let seed = 24707
  const smooth = (x) => x * x * (3 - 2 * x)
  for (let m = 4; m <= 64; m *= 2) {
    const a = Float32Array.from(
      { length: m * m * m },
      () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296 - 0.5,
    )
    const mask = m - 1,
      w = 0.88 * (4 / m) ** 0.94
    for (let z = 0, j = 0; z < n; z++) {
      const v = (z * m) / n,
        k = Math.floor(v),
        f = smooth(v - k)
      for (let y = 0; y < n; y++) {
        const t = (y * m) / n,
          q = Math.floor(t),
          g = smooth(t - q)
        const a0 = (q + m * k) * m,
          a1 = (((q + 1) & mask) + m * k) * m,
          b0 = (q + m * ((k + 1) & mask)) * m,
          b1 = (((q + 1) & mask) + m * ((k + 1) & mask)) * m
        for (let x = 0; x < n; x++, j++) {
          const u = (x * m) / n,
            i = Math.floor(u),
            h = smooth(u - i),
            l = (i + 1) & mask
          field[j] +=
            w *
            ((1 - f) *
              ((1 - g) * (a[a0 + i] * (1 - h) + a[a0 + l] * h) +
                g * (a[a1 + i] * (1 - h) + a[a1 + l] * h)) +
              f *
                ((1 - g) * (a[b0 + i] * (1 - h) + a[b0 + l] * h) +
                  g * (a[b1 + i] * (1 - h) + a[b1 + l] * h)))
        }
      }
    }
  }
  const texels = new Uint8Array(n * n * n * 2)
  for (let i = 0; i < field.length; i++) {
    const x = i & 63,
      y = (i >> 6) & 63,
      z = i >> 12
    const sample = (d) => field[((x - d) & 63) + 64 * ((y + d) & 63) + 4096 * ((z - d) & 63)]
    texels[2 * i] = clamp((0.5 + field[i]) * 255, 0, 255)
    texels[2 * i + 1] = clamp(
      (0.5 + 2.38 * (field[i] - 0.6 * sample(1) - 0.4 * sample(3))) * 255,
      0,
      255,
    )
  }
  const tex = new T.Data3DTexture(texels, n, n, n)
  tex.format = T.RGFormat
  tex.magFilter = tex.minFilter = T.LinearFilter
  tex.wrapS = tex.wrapT = tex.wrapR = T.RepeatWrapping
  tex.needsUpdate = true
  return tex
}
export function sky(render, scene, camera) {
  const offscreen = new T.Scene(),
    flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2)
  const target = new T.WebGLRenderTarget(4, 4, { depthBuffer: false })
  const uniforms = {
    storm: { value: new T.Vector3() },
    volume: { value: weather() },
    axes: { value: new T.Matrix3() },
    origin: { value: new T.Vector3() },
    clock: { value: 0 },
    zone: { value: new T.Vector3(1, 0, 0) },
    aspect: { value: new T.Vector2() },
  }
  const skyMat = new T.ShaderMaterial({
    uniforms,
    depthWrite: false,
    depthTest: false,
    vertexShader: `varying vec2 p;void main(){p=position.xy;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `
  precision highp sampler3D;
  uniform sampler3D volume;
  uniform vec3 origin,zone,storm;
  uniform vec2 aspect;
  uniform mat3 axes;
  uniform float clock;
  varying vec2 p;
  float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
  vec3 palette(vec3 a,vec3 b,vec3 c){return a*zone.x+b*zone.y+c*zone.z;}
  void main(){
   vec3 ray=normalize(axes*vec3(p*aspect,-1.));
   vec3 sun=normalize(vec3(-.282,.042,-1.));
   float h=ray.y;
   float d=distance(ray,sun);
   float hgt=smoothstep(-.23,.205,h);
   vec3 high=palette(vec3(.087,.623,.812),vec3(.034,.079,.276),vec3(.037,.167,.354));
   vec3 horizon=palette(vec3(.89,.944,.797),vec3(.68,.274,.51),vec3(.955,.643,.735));
   vec3 sky=mix(horizon,high,smoothstep(-.16,.113,h));
   sky+=vec3(.79,.353,.06)*exp(-d*5.6)*zone.x;
   sky+=vec3(.25,.07,.025)*exp(-d*12.)*(1.-zone.y);
   sky+=vec3(.87,.757,.56)*(1.-zone.y)*smoothstep(.0,.009,.037-d);
   sky+=vec3(1.,.55,.21)*(1.-zone.y)*.068/(.26+14.*d);
   vec2 projected=ray.xy/max(.23,-ray.z);
   vec2 star=projected*88.;
   float sparkle=hash(floor(star));
   sky+=step(.969,sparkle)*.744*exp(-length(fract(star)-.5)*9.)*(zone.y+zone.z)*hgt*(.7+.3*sin(370.*sparkle+clock*2.));
   float moon=distance(ray,normalize(vec3(.311,.064,-1.)));
   float inner=distance(ray,normalize(vec3(.292,.076,-1.)));
   sky+=zone.y*(vec3(.38,.55,.89)*exp(-moon*19.)+vec3(1.,.798,.514)*smoothstep(.0,.004,.057-moon)*smoothstep(.058,.063,inner));
   float ribbon=sin(projected.x*8.+1.+sin(projected.x*4.)+clock*.08);
   float band=h-.031-.045*ribbon-.041*sin(projected.x*5.);
   sky+=zone.z*vec3(.06,.71,.48)*exp(-abs(band)*14.)*(.76+.21*sin(195.*projected.x+clock)+.06*cos(projected.x*337.));
   vec3 shadow=palette(vec3(.241,.468,.558),vec3(.105,.128,.392),vec3(.22,.314,.681));
   vec3 mid=palette(vec3(.82,.891,.852),vec3(.387,.338,.656),vec3(.662,.686,.94));
   vec3 light=palette(vec3(1.,.958,.836),vec3(.945,.658,.677),vec3(1.,.88,.882));
   vec3 sum=vec3(0.);float trans=1.;
   vec3 eye=origin+vec3(clock*.83,0.,0.);
   float noise=hash(gl_FragCoord.xy);

   for(int i=0;i<34;i++){
    float a=(float(i)+.32*noise);
    float dist=10.+a*(1.26+.079*a);
    vec3 at=eye+dist*ray;
    float bank=smoothstep(8.,44.,abs(at.x));
    float thick=1.-smoothstep(.12,1.12,abs(at.y+15.)/(16.+bank*21.));
    float mask=bank*.54+smoothstep(4.,25.,-at.y)*.43;
    if(thick<.025||mask<.024)continue;
    vec3 tc=(at+vec3(12.78,8.23,37.66))*vec3(.015,.018,.014);
    vec2 n=texture(volume,tc).rg;
    float density=thick*.32+n.r*.785+mask*.56-.893;
    if(density>-.085){
     float detail=texture(volume,tc*3.28).r;
     density+=(detail-.5)*.21;
     float opacity=smoothstep(0.,.26,density)*.92;
     float exposure=clamp(.485+1.14*(n.g-.5)+at.y*.009-.39*density+.24*exp(-3.1*d),.0,1.);
     vec3 cloud=mix(shadow,mid,smoothstep(.0,.53,exposure));
     cloud=mix(cloud,light,smoothstep(.45,.96,exposure));
     cloud+=vec3(.35,.151,.027)*exp(-d*4.)*zone.x;
     cloud=mix(cloud,horizon,.22*smoothstep(52.,144.,dist));
     sum+=cloud*trans*opacity;
     trans*=1.-opacity;
     if(trans<.017)break;
    }
   }
   sky=mix(sky,shadow,smoothstep(.22,.73,-h)*.91);
   vec3 rgb=sum+trans*sky;
   rgb+=zone.x*(vec3(.155,.1,.05)*exp(-d*12.)+vec3(.6,.57,.47)*(1.-smoothstep(.03,.034,d)));
   if(storm.x>0.){
    vec2 cloud=texture(volume,vec3(ray.xy*vec2(.7,1.4)+vec2(clock*.013,.8),ray.z*.52+clock*.008)).rg;
    vec3 thunder=vec3(.012,.034,.133)+vec3(.236,.348,.47)*smoothstep(.04,.95,cloud.x+.172*cloud.y);
    thunder+=vec3(.06,.119,.106)*(1.-smoothstep(-.14,.112,h));
    rgb=mix(rgb,thunder,.81*storm.x);
   }
   rgb+=storm.y*vec3(.47,.66,1.);
   gl_FragColor=vec4(rgb+.02*(noise-.5),1.);
 }`,
  })
  offscreen.add(new T.Mesh(new T.PlaneGeometry(2, 2), skyMat))

  const screen = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { cloud: { value: target.texture } },
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec2 tc;void main(){tc=uv;gl_Position=vec4(position.xy,1.,1.);}`,
      fragmentShader: `varying vec2 tc;uniform sampler2D cloud;void main(){gl_FragColor=texture2D(cloud,tc);}`,
    }),
  )
  screen.layers.enable(1)
  screen.frustumCulled = false
  screen.renderOrder = -100
  scene.add(screen)
  const zone = uniforms.zone.value,
    to = new T.Vector3()
  let prev = -1,
    stamp = -1
  return (p, t, dt, world, quality, reduced, storm) => {
    uniforms.storm.value.copy(storm)
    to.set(+(world === 0), +(world === 1), +(world === 2))
    if (prev === -1 || reduced) zone.copy(to)
    else zone.lerp(to, 1 - Math.exp(-dt * 3.6))
    const h = Math.round((405 * quality) / Math.sqrt(Math.max(1, camera.aspect / 1.7)))
    const w = Math.round(h * camera.aspect)
    if (w !== target.width || h !== target.height) {
      target.setSize(w, h)
      stamp = -1
    }
    if (
      t >= stamp &&
      world === prev &&
      !p.loss &&
      storm.y < 0.04 &&
      t - stamp < (quality < 0.8 ? 0.067 : 0.034)
    )
      return
    stamp = t
    prev = world
    const slope = Math.tan((camera.fov * Math.PI) / 360)
    camera.updateMatrixWorld()
    uniforms.axes.value.setFromMatrix4(camera.matrixWorld)
    uniforms.aspect.value.set(camera.aspect * slope, slope)
    uniforms.origin.value.copy(camera.position)
    uniforms.clock.value = reduced ? 0 : t
    render.setRenderTarget(target)
    render.render(offscreen, flat)
    render.setRenderTarget(null)
  }
}

export function skyline(item, p, region, aspect, quality) {
  const phone = aspect < 0.94,
    compact = phone || quality < 0.85
  const snow = region === 2
  const roof = ['Citadel', 'TeaHouse', 'IcePalace'][region]
  const tree = snow ? 'Evergreen' : region === 1 ? 'Blossom' : 'Fir'
  if (snow)
    for (let j = Math.floor(p.s / 42); j <= p.s / 42 + 2; j++)
      for (let s of [-1, 1])
        item(
          'Alps',
          s * (67 + noise(j + s) * 15),
          -27,
          -j * 42 - 76,
          20,
          j * 0.7,
          0,
          0,
          21 + noise(j) * 7,
          17,
        )
  for (let side of [1, -1]) {
    const d = side < 0 ? 28 : 0
    const first = Math.floor((p.s - d - 42) / 68)
    for (let j = first; j <= first + 3; j++) {
      const z = -62 - j * 68 - d,
        r = 11.8 + noise(20 * j + side) * 2
      if (z > -p.s + 10 || z < -p.s - 127 || Math.abs(-p.s - z) < (phone ? 58 : 15)) continue
      const x = side * (42.6 + noise(j * 18) * 4),
        y = -6.25 + noise(j * 44 + side) * 3
      const angle = 0.67 * j
      item('Islet', x, y, z, r, angle, 0, 0, r * 0.99, r * 0.86)
      item(roof, x, y + 0.27, z, r * 0.701, angle, 0, 0, r * (region === 1 ? 0.58 : 0.64), r * 0.74)
      if (region === 1)
        for (let i of [-1, 1])
          item(roof, x + side * i * r * 0.55, y, z - 3.8, 3.66, 0.1, 0, 0, 4.3, 3.66)
      for (let k = 0; k < (region ? 7 : compact ? 6 : 12); k++) {
        let a = k * 2.4
        const ax = x + r * 0.868 * Math.cos(a),
          az = z + r * 0.76 * Math.sin(a)
        item(tree, ax, y + 0.02, az, (snow ? 3.82 : region ? 2.32 : 3.6) + noise(5 * k + j) * 3.16, a)
      }
      item('Viaduct', x + side * 19, y + 0.68, z + 3, 12, -0.22 * side, 0, 0, 9.4, 8)
      item(
        'Cascade',
        x - side * r * 0.46,
        y + 0.52,
        z + r * 0.971,
        1.8,
        -side * 0.37,
        0,
        0,
        r * 2.41,
        7,
      )
      const x2 = x - side * (7.2 + noise(j) * 3)
      item('Islet', x2, y - 3.84, z - 24, 5.3, 2.9)
      item(roof, x2, y - 3.72, z - 24, 3.9, 1)
      item('Cascade', x2, y - 3.64, z - 18.02, 0.85, 0, 0, 0, 11, 1)
    }
  }
  for (let j = Math.floor(p.s / 19); j <= p.s / 19 + 3; j++) {
    const s = j % 2 === 0 ? -1 : 1,
      z = -j * 19 - 21
    const x = s * (phone ? 8.6 + noise(j) * 2 : 14.95 + 2.1 * noise(j + 5))
    const y = -5.51 + noise(49 * j) * 1.54
    if (Math.abs(x - p.x) - 5 > (-p.s - z + 6) * aspect * 0.61) continue
    const scale = 3.52 + noise(j + 2) * 0.64
    item('Islet', x, y, z, scale, j + 0.32, 0, 0, 4.9, 3.27)
    if (!region) {
      const height = 5.98 + 1.74 * noise(42 * j)
      item('Maple', x - s * 0.82, y, z + 1.05, height, j * 2.4 - 0.28, 0, 0, height * 0.972, height)
      item('Fir', x + s * 2.04, y, z - 1.6, 6.2 + noise(j) * 1.58, j)
      item('Fir', x - s * 1.48, y, z - 1.97, 3.2 + noise(j * 3) * 1.8, j * 0.27)
      if (!compact) item('Oak', x + s * 1.83, y, z + 1.32, 2.63, j * 0.17)
    } else {
      item(tree, x, y, z, 4.73 + noise(49 * j) * 1.67, j * 0.81)
      item(tree, x - 1.96, y, z - 1, 2.11, j + 0.4)
    }
  }
}

