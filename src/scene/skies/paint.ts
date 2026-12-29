// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import * as T from 'three'
import { symbols } from '../../../shared/skies/course'
import { ART } from './load'
import { library, materials } from './surfaces'
export function workshop() {
  const bytes = ART.mesh
  const data = new DataView(bytes.buffer),
    shapes = {}
  let p = 0
  while (p < data.byteLength) {
    const name = String.fromCharCode(...bytes.slice(p, p + 16)).replaceAll('\0', '')
    const pivot = new T.Vector3(...new Float32Array(bytes.buffer, p + 16, 3))
    const n = data.getUint32(p + 28, true),
      m = data.getUint32(p + 32, true)
    p += 36
    const pos = new Float32Array(n * 3),
      norm = new Int8Array(n * 3),
      paint = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++, p += 20) {
      for (let k = 0; k < 3; k++) {
        pos[i * 3 + k] = data.getFloat32(p + 4 * k, true)
        norm[i * 3 + k] = data.getInt8(p + 12 + k)
      }
      paint.set(bytes.subarray(p + 16, p + 20), 4 * i)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(pos, 3))
    g.setAttribute('normal', new T.BufferAttribute(norm, 3, true))
    g.setAttribute('paint', new T.BufferAttribute(paint, 4, true))
    g.setIndex(new T.BufferAttribute(new Uint16Array(bytes.buffer, p, m), 1))
    p += 2 * m + (m % 2) * 2
    g.userData.pivot = pivot
    shapes[name] = g
  }
  return shapes
}
function texture(w, h, fn) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  fn(ctx, c)
  const tex = new T.CanvasTexture(c)
  tex.anisotropy = 4
  return tex
}
export function typeAtlas() {
  return texture(1536, 1536, (ctx) => {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let i = 0; i <= symbols.length; i++) {
      if (i === 52) {
        const x = (i % 8) * 192 + 96,
          y = Math.floor(i / 8) * 192 + 96
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 16
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        for (let j of [-18, 23]) {
          ctx.beginPath()
          ctx.moveTo(x - 44, y + j + 13)
          ctx.lineTo(x, y + j - 18)
          ctx.lineTo(x + 44, y + j + 13)
          ctx.stroke()
        }
        continue
      }
      let glyph = symbols[i]
      ctx.fillStyle = 'white'
      ctx.font =
        i > 39 ? 'bold 93px "Arial Unicode MS", "Apple Symbols", sans-serif' : '565 99px Dm, sans-serif'
      ctx.fillText(glyph, (i % 8) * 192 + 96, Math.floor(i / 8) * 192 + 96, 138)
    }
  })
}
export function spriteTexture(mode) {
  return texture(128, 128, (c) => {
    if (mode === 'star') {
      c.fillStyle = '#fff'
      c.beginPath()
      c.moveTo(64, 0)
      c.bezierCurveTo(72, 48, 72, 57, 118, 64)
      c.bezierCurveTo(72, 71, 72, 80, 64, 128)
      c.bezierCurveTo(56, 80, 56, 71, 10, 64)
      c.bezierCurveTo(56, 57, 56, 48, 64, 0)
      c.fill()
    } else if (mode === 'petal') {
      c.fillStyle = '#fff'
      c.beginPath()
      c.ellipse(64, 64, 36, 59, 0.58, 0, Math.PI * 2)
      c.fill()
    } else {
      let g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
      for (let [x, h] of [
        [0, 1],
        [0.16, 0.68],
        [0.38, 0.32],
        [0.73, 0.068],
        [1, 0],
      ])
        g.addColorStop(x, 'rgba(255,255,255,' + h + ')')
      c.fillStyle = g
      c.fillRect(0, 0, 128, 128)
    }
  })
}
export function paint(uniforms, keys = false, mode = '') {
  return new T.ShaderMaterial({
    uniforms,
    defines: keys
      ? { CAP: 1 }
      : ['ROCK', 'WATER', 'CANOPY'].includes(mode)
        ? { [mode]: 1, FAR: 1 }
        : mode
          ? { [mode]: 1 }
          : {},
    side: T.DoubleSide,
    vertexShader: `
 attribute vec4 paint;
 uniform float wind;
 varying vec3 n,P,local,localN;
 varying vec4 dye;
 #ifdef CAP
 attribute vec4 glaze,walls;
 attribute vec3 code;
 varying vec3 label; varying vec4 wallTop; varying float keyHeight;
 #endif
 void main(){
  localN=normal; local=position;vec4 p=vec4(position,1.);vec3 norm=normal;
  #ifdef CAP
   if(code.y>1.5){

    p.x=(position.x+sign(position.x)*(code.y-1.)*.5*smoothstep(0.,.236,abs(position.x)))/code.y;
    local.x=p.x;
    float top=smoothstep(-.27,-.005,position.y);
    p.y+=top*(.035-.384*position.x*position.x-.39*position.z*position.z);
    norm=mix(norm,vec3(0.,1.,position.z*.21),smoothstep(.7,.952,normal.y)*top);
   }
  #endif
  #ifdef USE_INSTANCING
   p=instanceMatrix*p;mat3 mat=mat3(instanceMatrix);
   norm=mat*(norm/vec3(dot(mat[0],mat[0]),dot(mat[1],mat[1]),dot(mat[2],mat[2])));
  #endif
  #ifdef FAR
   if(paint.g>1.17*paint.r&&position.y>.22){
    p.x+=position.y*position.y*(.033*sin(wind*1.81+p.z*.33)+.026*sin(wind*2.23+p.x*.39));
   }
  #endif
  vec4 w=modelMatrix*p;P=w.xyz;
  n=normalize(mat3(modelMatrix)*norm);
  dye=paint;
  #ifdef CAP
   dye=glaze;label=code;wallTop=walls;keyHeight=instanceMatrix[3].y;
  #endif
  gl_Position=projectionMatrix*viewMatrix*w;
 }`,
    fragmentShader: `
 varying vec3 n,P,local,localN;varying vec4 dye;
 uniform vec3 mist,ambient,sun;
 uniform vec4 impact;uniform vec3 paw,storm;uniform float mirrorPass;
 uniform sampler2D shadowTex;
 uniform mat4 shadowMat;
 #ifdef CAP
 varying vec3 label; varying vec4 wallTop; varying float keyHeight;
 uniform sampler2D atlas,rainGlass;uniform mat4 under;
 #endif
 float grain(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
 ${library}
 #ifndef FAR
 uniform sampler2D horizon;
 vec3 reflected(vec3 r,float bias){
   vec2 uv=clamp(.5+r.xy*vec2(.212,.37)/max(abs(r.z),.38),.008,.992);
   return texture2D(horizon,uv,bias).rgb;
 }
 #endif
 void main(){
  if(mirrorPass>.5&&P.y<0.)discard;
  vec3 N=normalize(n);vec3 V=normalize(cameraPosition-P);
  vec3 L=normalize(vec3(-.64,.88,-.56));
  float nl=dot(L,N);
  vec3 base=dye.rgb;
  float shine=dye.a;
  float f=1.-clamp(dot(V,N),0.,1.);
  vec3 H=normalize(L+V);float spec=clamp(dot(H,N),0.,1.);
  float rim=pow(f,3.);
  float depth=length(cameraPosition-P);
  vec3 col;
  #ifdef CAP
   float y=local.y;
   float up=smoothstep(.44,.865,N.y);
   float face=smoothstep(-.47,.014,y-.087*label.z);
   #ifdef FRAGMENT_KEY
    float fault=local.x+.24*local.z+.082*sin(18.*local.z+7.*y)+.036*sin(54.*local.z-27.*y);
    if(fault*wallTop.x<0.)discard;
    up=smoothstep(.44,.865,localN.y);
   #endif
   vec2 st=vec2(local.x*label.y,local.z);
   vec2 field=st+vec2(local.y*.62,local.y*.37);
   float fine=(grain(floor(field*277.))-.5);
   float tooth=grain(floor(field*161.))-.5;
   float fade=1.-smoothstep(4.,9.,depth);
   vec3 nf=normalize(N+vec3(tooth,0.,fine)*.041*fade);
   vec3 R=reflect(-V,nf);
   float edge=smoothstep(.258,.365,length(max(abs(local.xz)-.206,vec2(0.)))+.206);

   vec4 clearances=vec4(.5*label.y+st.x,.5*label.y-st.x,.5+st.y,.5-st.y)+.072;
   vec4 h=(wallTop-P.y+keyHeight+.052-.183*label.z)/clearances;
   #ifdef FRAGMENT_KEY
    h=vec4(-1.);
   #endif
   vec4 occ=smoothstep(vec4(-.08),vec4(1.43),h);
   vec4 toward=max(vec4(-N.x,N.x,-N.z,N.z),vec4(0.));
   float occlusion=clamp(dot(occ,vec4(.125)+.62*toward),0.,1.);
   float direct=1.-smoothstep(.46,1.28,max(h.x,h.z));
   float ao=mix(.41,1.,face)*(1.-.4*occlusion);
   float keyLight=max(dot(nf,L),0.);
   float skyLight=clamp(.5+.5*nf.y,0.,1.);

   vec3 bounce=mix(vec3(.156,.133,.107),vec3(.079,.068,.038),up);
   vec3 indirect=vec3(.251,.287,.333)+skyLight*vec3(.321,.327,.335);
   col=(base*(indirect+keyLight*vec3(.343,.32,.265)*direct)+bounce*.32)*ambient;
   col+=vec3(.08,.067,.031)*max(0.,-N.x)*face;
   col*=ao*(.89+.093*up);
   col+=vec3(.032,.031,.023)*(1.-face);
   float gloss=pow(max(0.,dot(nf,H)),46.);
   float fres=pow(1.-max(0.,dot(nf,V)),3.);
   vec3 window=normalize(vec3(-.32,.61,-1.));
   float box=pow(max(dot(R,window),0.),14.);
   float lip=pow(max(dot(R,normalize(vec3(.1,.94,.35))),0.),18.);
   float sheen=(.037+.33*fres)*(.25+smoothstep(-.19,.57,R.y))+.086*box;
   sheen+=gloss*.095+.107*lip+.206*edge*fres;
   sheen+=.17*pow(clamp(dot(R,normalize(vec3(.11,.958,-.26))),0.,1.),42.);
   sheen+=.082*edge*smoothstep(.06,.38,N.y)*(1.-smoothstep(.48,.87,N.y));
   sheen*=1.-.58*occlusion;
   col+=mix(vec3(.78,.906,1.),sun,box)*sheen*ao;
   col+=ao*(reflected(R,2.7)-.44)*(.075+.137*fres);
   col+=fade*(.032*tooth+.049*fine)*(.61+1.8*sheen);
   col+=vec3(.92,.449,.097)*label.z*((1.-up)*(.43+.53*(1.-face))+.18*edge+.036);
   #ifdef TYPEWRITER
   if(length(local.xz)>.36 && y>.012 && (shine>.5||label.y<1.1) && length(local.xz)<.422){
    float brass=1.-smoothstep(.006,.013,abs(length(local.xz)-.379));
    col=mix(col,vec3(.953,.72,.317)*(.88+spec*.37),brass*smoothstep(.013,.02,y));
   }
   #endif
   float nearPaw=length(P.xz-paw.xz);
   if(nearPaw<4.&&y>-.37){
    vec4 coords=shadowMat*vec4(P,1.);
    float occ=0.;
    vec2 uv=(coords.xy/coords.w)*.5+.5;
    for(int j=-1;j<=1;j++)for(int k=-1;k<=1;k++)
     occ+=texture2D(shadowTex,uv+vec2(float(j),float(k))*.0046).a;
    col*=1.-vec3(.35,.355,.217)*occ/9.;
    col*=1.-vec3(.54,.52,.39)*exp(-nearPaw*nearPaw*9.)/(1.+max(paw.y,0.)*3.);
   }
   vec2 uv=(vec2(mod(label.x,8.),7.-floor(label.x/8.))+.5+vec2(local.x*label.y,-local.z)*1.39)/8.;
   if(up>.9){
    float glyph=texture2D(atlas,uv).a;
    if(label.x==5.||label.x==9.){
     float dx=max(abs(st.x)-.071,0.);
     float nub=length(vec2(dx,st.y-.23));
     col*=1.-.31*(1.-smoothstep(.012,.027,nub));
     col+=.41*(1.-smoothstep(.009,.017,length(vec2(dx,st.y-.223))));
    }
    float bevel=texture2D(atlas,uv+vec2(0.,.00059)).a;
    float cut=1.-smoothstep(.29,.34,max(abs(local.x*label.y),abs(local.z))); glyph*=cut;col=mix(col,vec3(1.,.945,.8),.43*bevel*cut);
    vec3 ink=shine>.5?vec3(1.,.952,.826):vec3(.065,.139,.13);
    col=mix(col,ink,glyph);
   }

  #else
   vec3 diffuse=vec3(.632,.583,.698)+vec3(.23,.258,.21)*N.y;
   diffuse+=sun*(.53*max(0.,nl)+.16);
   col=base*diffuse*ambient;
   float illum=smoothstep(-.1,.75,nl);
   col+=vec3(.19,.051,.047)*illum;
   col+=vec3(.084,.09,.18)*pow(max(dot(N,normalize(vec3(1.,.24,.24))),0.),3.);
   col+=sun*(.65*pow(spec,19.)*(shine+.08)+(.06+.85*shine)*pow(spec,138.)+rim*(.23+.62*illum));
   if(shine>.35){
    vec3 R=reflect(-V,N);
    float glint=smoothstep(.40,.52,R.y)*(1.-smoothstep(.57,.78,R.y));
    col+=shine*(glint*.49+vec3(.48,.213,.035)*abs(R.x));
    col*=.82+.18*smoothstep(-.3,.2,R.y);
   }
   if(shine>.97)col=base*1.21+vec3(.1,.068,0.);
  #endif
  ${materials}
  #ifndef FAR
   #ifndef CAP
   if(shine>.185 && shine<.97){
    vec3 refl=reflected(reflect(-V,N),shine>.58?.4:1.2);
    col=mix(col,col*.58+refl*.67,shine*.76+rim*.12);
   }
   #endif
  #endif
  #ifdef PIP

    float l=dot(N,normalize(vec3(-.44,.91,.37)));
    float soft=.21*smoothstep(-.42,-.28,l)+.19*smoothstep(.205,.285,l)+.12*smoothstep(.72,.84,l);
    vec3 toon=base*(vec3(.52,.503,.557)+soft)+sun*.028;
    if(shine<.33) col=mix(col,toon,.69);
    else col=mix(col,toon,.14);
    vec2 uv=(local.xy+vec2(local.z*.53,-.2*local.z));
    float fuzz=grain(floor(uv*vec2(287.,111.)))-.5;
    float grit=grain(floor(uv*346.))-.5;
    float weave=sin((uv.x-uv.y)*274.)*sin((uv.y+uv.x)*267.);
    bool fur=base.g>.69&&base.b>.57&&shine<.11;
    bool fabric=(base.r<.26&&base.g>.24)||(base.r>.76&&base.g<.39);
    if(fur) {
     col+=(.064*fuzz+.021*grit)+.078*pow(f,1.25);
     col+=vec3(.035,.031,.017);
    }else if(shine<.21){
     col*=1.+grit*.091+fuzz*.032;
     if(fabric)col+=.043*weave;
    }
    float id=floor(shine*255.+.5);
    if(id==32. && local.z<-.185) col=muzzle(col,local,grit);
    if(id==33.)col=base*(.88+.043*max(0.,N.y)+.066*fuzz);
    bool leather=base.r>.31 && base.g<.49 && base.b<.28 && base.g<base.r*.69;
    if(shine<.09&&(fabric||leather)){
      vec2 texcoord=uv*(fabric?.427:1.41);
      vec2 d=fabric?texture2D(knitted_fleece_nor_gl,texcoord).rg:texture2D(fabric_leather_02_nor_gl,texcoord).rg;
      vec3 fn=detailNormal(N,P,texcoord,(d-.5)*(fabric?1.94:2.27));
      col+=.34*(dot(fn,L)-nl)*vec3(.84,.83,.71);
      col+=.14*pow(clamp(dot(fn,H),0.,1.),22.);
    }
    if(shine<.95 && id!=33.) col+=sun*.27*smoothstep(.48,.86,f)*(.38+smoothstep(-.6,.43,nl));
    if(shine<.45 && id!=33.)col*=1.-.42*smoothstep(.8,.997,f);
  #endif
  #ifdef FAR
    float haze=smoothstep(22.,151.,depth);
    #if !defined(ROCK) && !defined(WATER) && !defined(CANOPY)
    if(base.g>base.r*1.12 && base.g>base.b*.86){
      col=base*(vec3(.39,.477,.52)+.2*N.y+.68*max(nl,0.))+vec3(.05,.044,.0);
      col+=sun*.135*smoothstep(.52,.87,nl);
      col+=.085*(grain(floor((P.xy+P.z*.72)*9.4))-.5);
    }else{
     vec3 surface=texture2D(cliff_side_Diffuse,(P.xy+.53*P.z)*.36).rgb;
     vec3 vein=texture2D(marble,(local.xy+local.z*.69)*.61).rgb;
     col*=mix(.65+.79*surface,.14+vein*1.05,step(.52,base.b));
    }
    #endif
    #ifdef CANOPY
     float brush=mottling((local.xy+local.z*.28)*vec2(29.,47.));
     float canopyLight=smoothstep(.14,1.12,local.y+.24*sin(6.*local.x-2.9*local.y));
     if(base.r>base.g*1.22 && base.g<.28){
       vec2 uv=vec2(local.x+local.z*.42,local.y)*vec2(11.,1.4);
       vec3 wood=texture2D(bark,uv*vec2(.12,.51)).rgb;
       col=(base*.66+.82*wood)*(.43+.18*N.y+sun*1.05*max(0.,nl));
       col+=.12*sun*pow(f,2.);
     }else{
       float faceLight=smoothstep(-.26,.86,nl);
       float light=.12+.54*canopyLight+.16*faceLight+.18*brush;
       vec3 shade=base*vec3(.37,.62,.64)+vec3(.0,.039,.109);
       vec3 tip=base*vec3(1.24,1.34,.87)+vec3(.083,.084,.03);
       col=mix(shade,tip,light)*ambient;
       col+=vec3(.154,.096,.023)*faceLight*canopyLight;
       col+=sun*.14*pow(f,2.)*canopyLight;
     }
    #endif
    float veil=clamp(.071+haze*.79+max(0.,-P.y-6.)*.014,0.,1.);
    col=mix(col*vec3(1.,.958,1.04),mix(mist*.72, mist*1.14, smoothstep(-18.,5.,P.y)),veil);
    col+=.04*sun*max(0.,N.y);

  #else
  float haze=smoothstep(8.,62.,depth);
  col=mix(col,mist,haze*.92);
  #endif
  if(storm.x>0.){
    col=mix(col,col*vec3(.49,.617,.781)+vec3(.021,.027,.058),storm.x);
    #ifdef CAP

     vec2 plane=P.xz;
     vec2 rings=plane*2.7;
     vec2 jitter=fract(rings)-.5;
     float seed=grain(floor(rings));
     float age=fract(seed*31.+wind*1.94);
     float r=length(jitter);
     float delta=r-age*.47;
     float capillary=sin(89.*delta)*exp(-abs(delta)*25.)*(1.-age);
     vec2 beads=plane*9.4;
     float q=grain(floor(beads));
     vec2 bead=fract(beads)-.5+vec2(q-.5,fract(q*183.6)-.5)*.5;
     float size=.068+.204*q;
     float w=1.-smoothstep(size-.045,size+.015,length(bead));
     w*=smoothstep(.29,.67,q)*(1.-smoothstep(4.9,10.,depth));
     vec2 slope=bead*w*2.86+normalize(jitter+.0001)*capillary*.115;
     vec3 water=normalize(mix(N,vec3(0.,1.,0.),.72)+vec3(slope.x,0.,slope.y));
     float bounce=pow(1.-clamp(dot(V,water),0.,1.),3.);
     vec3 reflectDir=reflect(-V,water);
     vec4 proj=under*vec4(P.x,.002,P.z,1.);
     vec2 sampleUV=.5+.5*proj.xy/proj.w+.294*water.xz;
     vec4 reflectedWorld=texture2D(rainGlass,clamp(sampleUV,.003,.997));
     vec3 environment=reflected(reflectDir,.81);
     vec3 reflectedSky=reflectedWorld.rgb+(1.-reflectedWorld.a)*environment*.872;
     col=mix(col,reflectedSky,up*(.204+.44*bounce+.064*w));
     float glint=pow(clamp(dot(water,normalize(vec3(.42,.53,-.721)+V)),.0,1.),89.);
     col+=up*(vec3(.136,.214,.259)*(bounce+glint)+(.27*max(0.,capillary)+.106*w));
     col+=up*(w*.67*smoothstep(.38,.84,dot(reflectDir,vec3(.3,.9,-.3)))+.16*pow(spec,41.));
    #endif
    #ifdef PIP
      col+=vec3(.092,.105,.148)*storm.x;
    #endif
  }
  #ifndef FAR
   vec3 electric=vec3(.19,.71,1.);
   vec3 heat=vec3(1.,.329,.037);
   #ifdef FRAGMENT_KEY
    float ember=(1.-smoothstep(.007,.054,abs(fault)))*abs(wallTop.x);
    col+=mix(electric,heat,wallTop.z)*(.34+ember*1.92+rim*.48)*exp(-wallTop.y*2.81);
    col+=.145*face;
   #endif
   if(impact.z>.001){
     vec3 fromHit=vec3(impact.x,.674,impact.y)-P;
     float intensity=impact.z*(.37+.87*max(0.,dot(N,normalize(fromHit))))/(.67+.52*dot(fromHit,fromHit));
     col+=mix(electric,heat,impact.w)*intensity*2.75;
   }
  #endif
  col+=storm.y*vec3(.19,.327,.46)*max(N.y,.11);
  col+=(grain(floor(gl_FragCoord.xy*.77))-.5)*.029;
  gl_FragColor=vec4(col,1.);
 }`,
  })
}
