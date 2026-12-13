// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
export const library = `
uniform sampler2D scales,gilt,plumage,marble,bark;
uniform vec4 expression;
uniform float wind;
uniform sampler2D cliff_side_Diffuse,cliff_side_nor_gl,mossy_rock_Diffuse,mossy_rock_nor_gl;
uniform sampler2D fabric_leather_02_nor_gl,knitted_fleece_nor_gl;
float saturate1(float x){return clamp(x,0.,1.);}
float mottling(vec2 uv){
 vec2 b=floor(uv),t=fract(uv);t=t*t*(3.-2.*t);
 return mix(mix(grain(b),grain(b+vec2(1,0)),t.x),mix(grain(b+vec2(0,1)),grain(b+1.),t.x),t.y);
}
vec3 triSample(sampler2D tex,vec3 p,vec3 m){
 return texture2D(tex,p.zy).rgb*m.x+texture2D(tex,p.xz).rgb*m.y+texture2D(tex,p.xy).rgb*m.z;
}
vec3 detailNormal(vec3 N,vec3 pos,vec2 uv,vec2 delta){
 vec3 dx=dFdx(pos),dy=dFdy(pos);
 vec2 du=dFdx(uv),dv=dFdy(uv);
 vec3 a=cross(dy,N),b=cross(N,dx);
 vec3 T=a*du.x+b*dv.x,B=a*du.y+b*dv.y;
 float s=inversesqrt(max(1.e-21,max(dot(T,T),dot(B,B))));
 return normalize(N+(delta.x*T+delta.y*B)*s);
}
float pad(vec2 p,vec2 radii){
 vec2 r=p/radii;return exp(-dot(r,r));
}
float line(vec2 p,vec2 a,vec2 b){
 vec2 v=b-a;return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.));
}
vec3 muzzle(vec3 col,vec3 pos,float detail){
 vec2 p=vec2(abs(pos.x),pos.y-.145);
 float joy=expression.x,shock=expression.y,ouch=expression.z;
 float cheek=pad(p-vec2(.219,.01),vec2(.076,.046));
 col=mix(col,vec3(1.,.505,.295),cheek*(.615+joy*.17+detail*.21));
 float spots=min(length(p-vec2(.185,.009)),min(length(p-vec2(.216,.021)),length(p-vec2(.242,.004))));
 col=mix(col,vec3(.63,.29,.138),.72*(1.-smoothstep(.003,.009,spots)));
 col+=.028*pad(p-vec2(.043,.002),vec2(.073,.049));
 col*=1.-.107*pad(p-vec2(.135,.103),vec2(.083,.097));
 col*=1.-.17*pad(p-vec2(.002,.012),vec2(.049,.023));
 if(p.x<.106 && abs(p.y)<.081){
  float width=.067+joy*.018-shock*.032-ouch*.017;
  float x=clamp(p.x/width,0.,1.);
  float joinY=-.012+ouch*.004;
  float upper=joinY+sin(x*3.14159)*mix(-.011,.007,max(shock,ouch))+(.006+joy*.008-ouch*.027)*x*x;
  float aperture=(.005+.051*joy+.047*shock+.009*ouch)*sqrt(max(0.,1.-x*x));
  float bottom=upper-aperture;
  float d=length(vec2(max(0.,p.x-width),p.y-clamp(p.y,bottom,upper)));
  d=min(d,line(p,vec2(0.,.01),vec2(0.,joinY)));
  float aa=clamp(.54*fwidth(p.y),.002,.008);
  float mask=1.-smoothstep(.005-aa,.005+aa,d);
  vec3 inner=mix(vec3(.156,.051,.084),vec3(.37,.124,.126),smoothstep(-.04,.002,p.y));
  float tongue=1.-smoothstep(.026,.033,length((p-vec2(.008,-.068))*vec2(.68,1.)));
  inner=mix(inner,vec3(1.,.42,.369),tongue*smoothstep(.002,.012,p.y-bottom));
  float teeth=(1.-smoothstep(.011,.016,abs(p.x-.013)))*(1.-smoothstep(.01,.015,abs(p.y-upper+.005)));
  inner=mix(inner,vec3(1.,.984,.895),teeth*joy*smoothstep(.001,.006,upper-p.y));
  col=mix(col,inner,mask);
 }
 return col;
}`

export const materials = `
 #if defined(DRAGON) || defined(OWL) || defined(CRAFT)
   vec3 axis=pow(abs(normalize(localN)),vec3(6.));
   axis/=max(.001,axis.x+axis.y+axis.z);
   vec3 coord=vec3(local.xy,-local.z);
   float warmth=base.r-base.b;
   bool metal=warmth>.105 && base.g>.17 && base.r>base.g*1.08;
   float scaleMask=0.;
   float feather=0.;
   vec3 pattern=triSample(gilt,coord*.54,axis);
   #ifdef DRAGON
    scaleMask=step(.186,base.g)*step(.14,base.b-base.r)*(1.-step(.94,shine));
    vec3 skin=triSample(scales,coord*vec3(.42,.41,.45),axis);
    pattern=mix(pattern,skin,scaleMask);
   #endif
   #ifdef OWL
    feather=(1.-step(.42,shine))*step(.2,base.r);
    vec3 quill=triSample(plumage,coord*.493,axis);
    pattern=mix(pattern,quill,feather);
   #endif
   #ifdef CRAFT
    vec3 slab=triSample(marble,coord*.47,axis);
    vec3 grainWood=triSample(bark,coord*vec3(.71,.22,.71),axis);
    if (!metal)pattern=mix(grainWood,slab,smoothstep(.28,.55,base.b));
   #endif
   float rough=dot(pattern,vec3(.27,.6,.13));
   vec3 dx=dFdx(P),dy=dFdy(P);
   vec3 aa=cross(dy,N),bb=cross(N,dx);
   float det=dot(dx,aa);
   vec3 slope=(dFdx(rough)*aa+dFdy(rough)*bb)*sign(det);
   vec3 M=normalize(max(abs(det),.000001)*N-(.026+.009*scaleMask)*slope);
   vec3 env=reflect(-V,M);
   float direct=max(dot(M,L),0.);
   float gleam=pow(max(0.,dot(M,H)),48.);
   float polish=smoothstep(.46,.89,env.y);
   float etch=smoothstep(.35,.86,rough);
   if(shine<.952){
    if(scaleMask>.5){
      vec3 peacock=vec3(.11,.57,.78)+vec3(.195,.34,.223)*pow(f,1.4);
      vec3 blue=mix(base,pattern,.62)*(.58+rough*1.6);
      vec3 iridescence=peacock*(.065+.38*polish+pow(f,2.)*.52);
      col=blue*(.82+.26*M.y+direct*sun*.94)+iridescence*(.34+rough*1.24);
      col+=vec3(.24,.897,1.)*(smoothstep(.411,.733,rough)*.61+.53*gleam);
      N=M;
    }else if(feather>.5){
      col=col*(.54+1.47*rough)+sun*(direct*.081+gleam*.52)*pattern;
      col+=pattern*(.115+.21*rim);
    }else if(metal){
      vec3 bronze=mix(base,pattern,.385);
      float band=pow(max(0.,1.-abs(env.y-.39)),12.);
      col=bronze*(.4+.29*M.y+.31*polish+direct*.73+.42*etch)*(.53+.61*etch);
      col+=sun*vec3(1.,.85,.52)*(.16*rim+gleam*.83+band*.43)*(.4+etch);
      col+=vec3(.16,.046,.012);
      N=M;
    }
    #ifdef CRAFT
    else{
      float stone=smoothstep(.28,.55,base.b);
      col*=mix(.74+rough*.937,.195+1.03*rough,stone);
      col+=stone*(.34*sun*gleam+.081*polish)+.048*direct;
    }
    #endif
   }
 #endif
 #ifdef ROCK
  vec3 weights=pow(abs(N),vec3(4.));weights/=max(.01,weights.x+weights.y+weights.z);
  vec3 p=P*vec3(.21,.18,.21);
  float patchiness=mottling(P.xy*.53+P.z*.37);
  float greenery=smoothstep(.85,1.17,base.g/(base.r+.004))*.65+.45*smoothstep(-.59,.17,local.y+.31*patchiness-.13+.095*N.y);
  float moss=saturate1(greenery);
  vec3 stone=triSample(cliff_side_Diffuse,p,weights);
  vec3 lichen=triSample(mossy_rock_Diffuse,p*1.38,weights);
  vec3 rockN=triSample(cliff_side_nor_gl,p,weights);
  vec3 mossN=triSample(mossy_rock_nor_gl,p*1.38,weights);
  vec2 slope=mix(rockN,mossN,moss).rg-.5;
  vec3 perturbed=normalize(N+vec3(slope.x,slope.y,slope.x*.79)*1.73);
  float sunward=max(0.,dot(perturbed,L));
  float cracks=smoothstep(.21,.598,stone.r);
  vec3 color=mix(stone*vec3(.715,.812,.804)*(.77+.29*cracks),lichen*vec3(.83,1.17,.61),moss);
  color*=.62+base*1.16;
  vec3 light=vec3(.5,.567,.648)+.27*perturbed.y+1.18*sun*sunward;
  col=color*light*ambient+.046*vec3(.69,.94,1.)*pow(f,2.);
  if(shine>.05){
   col=base*(.71+1.08*sunward+.42*N.y+patchiness*.37);
   col+=sun*.065*max(0.,dot(-N,L));
  }
  col*=.7+.3*smoothstep(-1.2,.0,local.y);
 #endif
 #ifdef WATER
  float streaks=mottling(vec2(P.x*9.+P.z*4.,P.y*.53+wind*3.));
  float froth=mottling(vec2(P.x*5.,P.y*.96+wind*5.));
  col=mix(vec3(.138,.543,.565),vec3(.771,1.,.986),streaks*.74+froth*.46);
  col+=.34*pow(froth,3.)+.29*pow(streaks,5.);
 #endif
 #if defined(BAKED) || defined(CANDY)
  vec2 uv=local.xy+local.z*vec2(.736,.437);
  vec2 rough=texture2D(fabric_leather_02_nor_gl,uv*.72).rg-.5;
  float variation=mottling(uv*19.)-.5;
  float fine=mottling(uv*107.)-.5;
  vec3 R=reflect(-V,N);
  #ifdef BAKED
   float shell=smoothstep(.096,.136,abs(local.y));
   float speck=grain(floor(uv*262.));
   float pit=smoothstep(.13,.41,fine);
   vec3 M=detailNormal(N,P,uv,rough*2.2*shell);
   float porous=1.+(.16*variation+fine*.148+speck*.076-.262*pit)*shell;
   vec3 cream=vec3(1.,.947,.773)*(.938+.054*cos(local.y*91.));
   col=mix(cream,base,shell)*porous*(vec3(.58,.585,.63)+.227*M.y+.66*max(dot(M,L),0.)*sun);
   col*=.825+.17*smoothstep(.096,.19,abs(local.y));
   col+=.153*sun*pow(f,2.);
  #else
   bool cocoa=base.r>base.g*1.64&&base.r<.82&&shine<.31;
   vec3 M=detailNormal(N,P,uv,rough*(cocoa?.35:.17));
   R=reflect(-V,M);
   if(shine<.44){
    vec3 tint=mix(vec3(.86,.908,1.),sun,.5+.5*M.y);
    float direct=clamp(dot(M,L)*.66+.34,0.,1.);
    float gloss=pow(max(0.,dot(M,H)),cocoa?46.:92.);
    float softbox=pow(max(0.,dot(R,normalize(vec3(-.39,.72,.72)))),23.);
    col=base*(.69+.246*M.y+.58*sun*direct+variation*.068+fine*.057);
    col+=tint*(.44*gloss+.14*softbox+.226*rim+.065*smoothstep(.06,.42,R.y));
    col+=.079*vec3(1.,.899,.623)*pow(max(.0,M.y),4.);
    col+=.068*sun*smoothstep(.73,.914,spec);
    if(cocoa)col*=.875+.14*smoothstep(-.46,-.06,local.y);
   }
  #endif
 #endif
`

