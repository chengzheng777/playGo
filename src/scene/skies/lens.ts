// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'

export function lens(renderer, camera, phone) {
  const samples = phone ? 0 : Math.min(4, renderer.capabilities.maxSamples)
  const image = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
    samples,
  })
  const halo = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const bloom = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 2)
  const scene = new T.Scene()
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2))
  plane.frustumCulled = false
  scene.add(plane)
  const px = new T.Vector2(),
    texel = new T.Vector2(),
    size = new T.Vector2()
  function pass(uniforms, fragmentShader) {
    return new T.ShaderMaterial({
      defines: phone ? { PHONE: 1 } : {},
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'varying vec2 tc;void main(){tc=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: 'varying vec2 tc;uniform sampler2D source;uniform vec2 pixel;\n' + fragmentShader,
    })
  }
  const extract = pass(
    { source: { value: image.texture }, pixel: { value: px } },
    `
    vec3 bright(vec2 q){
      vec3 c=texture2D(source,q).rgb;
      float peak=max(c.g,max(c.r,c.b));
      float l=dot(c,vec3(.27,.58,.15));
      return c*c*smoothstep(.67,1.,.54*peak+.46*l);
    }
    void main(){
      vec2 d=pixel*1.25;
      vec3 c=bright(tc)*2.+bright(tc+d)+bright(tc-d)+bright(tc+vec2(d.x,-d.y))+bright(tc+vec2(-d.x,d.y));
      gl_FragColor=vec4(c/6.,1.);
    }`,
  )
  const light = new T.Vector3()
  const spread = pass(
    {
      source: { value: halo.texture },
      pixel: { value: texel },
      light: { value: light },
      zMap: { value: image.depthTexture },
    },
    `
    uniform vec3 light;
    uniform sampler2D zMap;
    void main(){
      vec3 total=texture2D(source,tc).rgb;
      vec2 stepper=vec2(.63,.26);
      for(int i=0;i<12;i++){
        float r=sqrt(float(i)+1.);
        total+=texture2D(source,tc+pixel*r*stepper*2.06).rgb;
        stepper=mat2(-.73737,.67549,-.67549,-.73737)*stepper;
      }
      float beams=0.;
      #ifndef PHONE
      if(light.z>0.){
        vec2 toward=light.xy-tc;
        float phase=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
        for(int j=0;j<22;j++){
          float u=(float(j)+phase)*.036;
          beams+=smoothstep(.9981,.9999,texture2D(zMap,tc+toward*u).r)*(1.-u);
        }
        beams*=light.z*exp(-length(toward)*4.88)*.075;
      }
      #endif
      gl_FragColor=vec4(total/13.,beams);
    }`,
  )
  const compose = pass(
    {
      source: { value: image.texture },
      zMap: { value: image.depthTexture },
      glow: { value: bloom.texture },
      pixel: { value: px },
      clip: { value: new T.Vector2(camera.near, camera.far) },
      focus: { value: 5 },
      aperture: { value: 1 },
      storm: { value: 0 },
    },
    `
    uniform sampler2D zMap,glow;
    uniform vec2 clip;
    uniform float focus,aperture,storm;
    float depthAt(vec2 uv){
      float z=texture2D(zMap,uv).r;
      return clip.x*clip.y/(clip.y+z*(clip.x-clip.y));
    }
    #ifdef PHONE
    const int steps=6;
    #else
    const int steps=16;
    #endif
    vec3 focusColor(vec3 origin,float depth,float radius){
      if(radius<.45)return origin;
      vec2 ray=vec2(.919,.395);
      vec3 linear=origin*origin;
      float total=1.;
      for(int i=0;i<steps;i++){
        vec2 uv=tc+ray*pixel*radius*sqrt((float(i)+.61)/float(steps));
        vec3 s=texture2D(source,uv).rgb;
        float v=dot(s,vec3(.24,.66,.1));
        float weight=1.+1.75*smoothstep(.76,1.,v);
        #ifndef PHONE
          float d=depthAt(uv);
          weight*=smoothstep(min(.72*depth,focus+5.),min(.93*depth,focus+12.),d);
        #endif
        linear+=s*s*weight;
        total+=weight;
        ray=mat2(-.73737,.67549,-.67549,-.73737)*ray;
      }
      return sqrt(linear/total);
    }
    void main(){
      float d=depthAt(tc);
      float farDefocus=smoothstep(focus+6.4,focus+32.,d);
      float nearDefocus=1.-smoothstep(.21*focus,.76*focus,d);
      float radius=(farDefocus*4.65+nearDefocus*7.4)*aperture;
      vec3 color=focusColor(texture2D(source,tc).rgb,d,radius);
      #ifndef PHONE
        vec2 slope=vec2(dFdx(d),dFdy(d));
        if(d<22.){
          float shade=0.;
          vec2 dir=vec2(.934,.357);
          for(int i=0;i<8;i++){
            vec2 u=dir*clamp(31./d,1.9,9.)*(.6+.152*float(i));
            float z=depthAt(tc+u*pixel);
            float delta=d-z+clamp(dot(slope,u),-.24,.24);
            shade+=smoothstep(.024,.18,delta)*(1.-smoothstep(.32,1.24,delta));
            dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
          }
          color*=1.-shade*vec3(.046,.042,.033);
        }
      #endif
      vec2 c=tc-.5;
      vec4 atmosphere=texture2D(glow,tc);vec3 shine=atmosphere.rgb;
      vec3 tones=mix(vec3(1.04,.977,.903),vec3(.72,.918,1.18),storm);
      color+=shine*tones*(.172+.118*storm)*(1.-.62*color);
      color+=atmosphere.a*vec3(.315,.223,.124)*(1.-.78*color);
      color=color*(1.057-.143*dot(c,c))-.025;
      color+=vec3(.008,.014,.023)*(1.-smoothstep(.0,.62,color.g));
      vec3 shoulder=max(vec3(0.),color-.863);
      color=min(color,vec3(.863))+shoulder/(1.+shoulder*3.);
      gl_FragColor=vec4(color,1.);
    }`,
  )
  function draw(mat, target) {
    plane.material = mat
    renderer.setRenderTarget(target)
    renderer.render(scene, flat)
  }
  return {
    begin(quality) {
      if (quality < 0.8) {
        renderer.setRenderTarget(null)
        return false
      }
      renderer.getDrawingBufferSize(size)
      image.setSize(size.x, size.y)
      px.set(1 / size.x, 1 / size.y)
      const w = Math.ceil(size.x / 4),
        h = Math.ceil(size.y / 4)
      halo.setSize(w, h)
      bloom.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
      texel.set(1 / w, 1 / h)
      renderer.setRenderTarget(image)
      return true
    },
    finish(runner, storm, reduce, daylight) {
      const u = compose.uniforms
      u.focus.value = Math.max(1.9, camera.position.distanceTo(runner))
      u.aperture.value = (Math.min(size.x * 1.3, size.y) / 1080) * (reduce ? 0.64 : 1)
      u.storm.value = storm
      light.set(-0.282, 0.042, -1).transformDirection(camera.matrixWorldInverse)
      const k = 0.5 / Math.tan((camera.fov * Math.PI) / 360) / Math.max(0.01, -light.z)
      light.set(0.5 + (light.x * k) / camera.aspect, 0.5 + light.y * k, daylight ? 1 : 0)
      draw(extract, halo)
      draw(spread, bloom)
      draw(compose, null)
    },
  }
}

