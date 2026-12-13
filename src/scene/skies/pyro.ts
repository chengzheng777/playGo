// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'

export function fireballs(scene) {
  const spheres = [],
    shape = new T.IcosahedronGeometry(1, 5)
  let used = 0
  function make() {
    const m = new T.ShaderMaterial({
      depthWrite: false,
      transparent: true,
      uniforms: { life: { value: 0 }, hot: { value: 1 } },
      vertexShader: `
   uniform float life;varying vec3 point,N,V;
   void main(){
     point=position;
     float bend=sin(6.*point.y+life*5.)*cos(7.*point.z+life*6.)*sin(5.*point.x-life*9.);
     vec4 p=modelViewMatrix*vec4(position*(1.+.17*bend),1.);
     N=normalMatrix*normal;V=-p.xyz;
     gl_Position=projectionMatrix*p;
   }`,
      fragmentShader: `
    uniform float life,hot;
    varying vec3 point,N,V;
    float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
    float flow(vec3 v){
     vec3 q=floor(v),w=fract(v);w=w*w*(3.-2.*w);
     vec3 x=vec3(1,0,0),y=vec3(0,1,0),z=vec3(0,0,1);
     return mix(mix(mix(hash(q),hash(q+x),w.x),mix(hash(q+y),hash(q+y+x),w.x),w.y),
      mix(mix(hash(q+z),hash(q+z+x),w.x),mix(hash(q+y+z),hash(q+y+z+x),w.x),w.y),w.z);
    }
    void main(){
     vec3 p=point*(3.35+life*1.7);p.y-=life*3.74;
     float n=flow(p)*.52+flow(p*2.28)*.29+flow(p*4.43)*.146+flow(p*11.68)*.081;
     float f=max(0.,dot(normalize(N),normalize(V)));
     float heat=n*1.64+f*.32-life*1.34;
     vec3 smoke=mix(vec3(.076,.081,.132),vec3(.46,.29,.264),n);
     vec3 col=mix(smoke,mix(vec3(.078,.317,.823),vec3(.979,.16,.023),hot),smoothstep(.04,.439,heat));
     col=mix(col,mix(vec3(.191,.996,1.),vec3(1.,.761,.069),hot),smoothstep(.365,.743,heat));
     col=mix(col,vec3(1.,.976,.77),smoothstep(.739,1.017,heat));
     float a=smoothstep(.2,.467,n+.14*f-life*.48)*smoothstep(.0,.32,f);
     gl_FragColor=vec4(col,a*(1.-smoothstep(.36,.93,life)));}
   `,
    })
    const orb = new T.Mesh(shape, m)
    orb.renderOrder = 1
    scene.add(orb)
    return orb
  }
  return {
    reset() {
      for (let o of spheres) o.visible = false
      used = 0
    },
    burst(x, y, z, r, life, hot) {
      const orb = spheres[used] || make()
      spheres[used++] = orb
      orb.visible = true
      orb.position.set(x, y + r * 0.31, z)
      orb.scale.setScalar(r)
      orb.material.uniforms.life.value = life
      orb.material.uniforms.hot.value = +hot
    },
  }
}

