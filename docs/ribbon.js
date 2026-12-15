// The handoff mark is a single closed, twisting strip. Surface, reflections and
// moving strand highlights are computed locally, with no texture or network input.
const vertexSource = `#version 300 es
precision highp float;
in vec2 uv;
uniform vec4 action;  // clock, turn, focus, activity
uniform vec2 lean;
uniform float aspect;
uniform float sceneHeight;
out vec3 world;
out vec3 normal;
out vec3 crossSection;
out float phase;
const float PI=3.14159265;

mat2 rot(float a) { float c=cos(a),s=sin(a);return mat2(c,s,-s,c); }
vec3 orbit(float u){
  float t=action.x;
  float breath=.045*sin(t*.68);
  float swell=.052*cos(t*.75+u*2.);
  return vec3((1.56-breath)*sin(u),(.68+breath+swell)*sin(2.*u)+.055*cos(3.*u-t*.54),
        .52*cos(u)+.135*sin(u*3.+.55*t));
}
vec3 shape(float u,float v,out vec3 radial,out vec3 profile){
  vec3 center=orbit(u);
  vec3 tangent=normalize(orbit(u+.003)-orbit(u-.003));
  vec3 side=normalize(vec3(-tangent.y,tangent.x,0.));
  vec3 up=cross(tangent,side);
  float twist=u+.54+.55*sin(2.*u+.4+sin(action.x*.38))
            +.38*sin(u-action.x*.65)+.28*sin(action.x*.74)+action.y*.5;
  vec3 a=side*cos(twist)+up*sin(twist);
  vec3 b=up*cos(twist)-side*sin(twist);
  float width=.422+.045*sin(u*2.+1.1+action.x*.6)+.044*action.z;
  float depth=.158+.018*sin(u*4.+action.x);
  vec2 circle=vec2(cos(v),sin(v));
  vec2 r=sign(circle)*pow(abs(circle),vec2(.72));
  vec2 m=sign(circle)*pow(abs(circle),vec2(1.28));
  radial=normalize(a*m.x/width+b*m.y/depth);
  profile=vec3(r,twist);
  return center+a*r.x*width+b*r.y*depth;
}
vec3 turn(vec3 p){
  p.yz=rot(.12+lean.y+action.y)*p.yz;
  p.xz=rot(-.10+lean.x+.13*sin(action.x*.42))*p.xz;
  p.xy=rot(.155+.036*sin(action.x*.84)+.08*sin(action.y))*p.xy;
  return p;
}
void main(){
  float u=uv.x*2.*PI;
  float v=uv.y*2.*PI;
  vec3 radial,unused;
  vec3 p=shape(u,v,radial,crossSection);
  vec3 tangent=normalize(shape(u+.003,v,unused,unused)-shape(u-.003,v,unused,unused));
  normal=normalize(turn(radial-tangent*dot(tangent,radial)));
  world=turn(p);
  phase=uv.x;
  float perspective=1./(1.-world.z*.112);
  float scale=(.640+.009*action.z+.007*action.w)*min(sceneHeight,aspect/1.68);
  gl_Position=vec4(world.xy*vec2(1./aspect,1.)*scale*perspective,-world.z*.24,1.);
}`

const fragmentSource=`#version 300 es
precision highp float;
in vec3 world;
in vec3 normal;
in vec3 crossSection;
in float phase;
out vec4 color;
uniform vec4 action;
uniform vec4 mood; // receive, team, pulse, completion
const float TAU=6.28318531;

float band(float x,float at,float width) {
  float d=(x-at)/width;
  return exp(-d*d);
}
float periodic(float x){return abs(fract(x+.5)-.5);}
vec3 spectrum(float x){
  vec3 blue=vec3(.025,.23,.93);
  vec3 sky=vec3(.12,.77,1.);
  vec3 iris=vec3(.54,.24,.985);
  vec3 col=mix(blue,sky,smoothstep(-.56,.8,sin(x)));
  col=mix(col,iris,smoothstep(.04,1.,cos(.87*x+.72))*.92);
  return col;
}
void main(){
  vec3 n=normalize(normal);
  vec3 eye=normalize(vec3(0,0,8.93)-world);
  if(dot(n,eye)<0.)n=-n;
  vec3 r=reflect(-eye,n);
  float t=action.x;
  float face=clamp(dot(n,eye),0.,1.);
  float rim=pow(1.-face,2.);
  float u=phase*TAU;
  float w=crossSection.x;
  float v=crossSection.y;
  float grain=w+.075*sin(4.*u+.5*t)+.21*v;
  // Broad studio panels, narrow rim lights and chromatic light paths.
  float beam=r.y+.37*r.x-.12*r.z+.13*sin(u+t*.37);
  float window1=r.x+.38*r.y+.19*r.z;
  float internal=.5+.5*cos(4.*grain+2.*u+.32*t);
  float shift=world.x*1.18+world.y*.5+1.75*n.y+1.32*w+.55*sin(.64*t)+.5;
  vec3 hue=spectrum(shift+1.+mood.x*1.9);
  hue=mix(hue,vec3(.57,.26,.97),.30*mood.y);
  vec3 light=mix(vec3(.71,.86,1.),vec3(.89,.79,1.),.5+.5*sin(shift));
  vec3 base=mix(hue*.76+.018,light,.12+.56*internal);
  float depth=smoothstep(-1.,1.,world.z);
  base=mix(base,vec3(.055,.105,.43),.34*(1.-depth));
  base=mix(base,hue,.70*band(w,-.35,.49));
  base*=.69+.39*smoothstep(-.82,.44,beam);
  base*=1.-.27*band(beam,-.57,.17);
  base=mix(base,vec3(.93,.981,1.),.70*band(beam,.35,.34));
  base=mix(base,light,.45*band(window1,-.32,.22));
  base=mix(base,.44*hue,.55*band(window1,.48,.15));
  vec3 sheen=vec3(band(beam,.71,.067),band(beam,.68,.066),band(beam,.65,.077));
  sheen+=vec3(.69,.79,1.)*band(beam,-.87,.085);
  sheen+=vec3(.9,.96,1.)*band(window1,-.48,.035)*.64;
  sheen+=vec3(1.,.73,.94)*band(window1,.76,.06)*.58;
  base+=sheen*.56;
  // Light carried along the laminated core; suppress sub-pixel filaments.
  float strands=grain*12.5+sin(u*2.-t*.46)*.23;
  float aa=1.-smoothstep(.18,.52,fwidth(strands));
  float strand=band(periodic(strands),0.,.079)*aa;
  float ridge=band(w,-.886,.036)+band(w,.9,.045)+band(w,.60,.012);
  base+=vec3(.66,.85,1.)*(.21*strand+.37*ridge)*(.45+.55*internal);
  base+=vec3(.12,.21,.31)*band(w,.18,.09);
  base=mix(base,vec3(.11,.25,.76),.46*rim);
  base+=vec3(.68,.85,1.)*pow(rim,2.)*.83;
  base+=vec3(.21,.2,.3)*band(face,.34,.05);
  float sweep=periodic(phase-mood.z+.035*sin(v*1.75));
  float trail=band(sweep,0.,.06);
  float energy=action.w*.72+.16+.64*action.z;
  base+=trail*energy*vec3(.57,.81,1.)*(.48+.42*strand+.64*ridge);
  base=mix(base,vec3(.16,.88,.84),mood.w*.62);
  base+=mood.w*band(sweep,0.,.16)*.48;
  color=vec4(base,1.);
}`

function renderer(canvas){
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'})
  if(!gl)return null
  const program=gl.createProgram()
  for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,source)
    gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const nx=292,ny=64,vertices=[],indices=[]
  for(let i=0;i<=nx;i++){
    for(let j=0;j<=ny;j++){
      vertices.push(i/nx,j/ny)
      if(i<nx&&j<ny){
        const a=i*(ny+1)+j,b=a+ny+1
        indices.push(a,b,a+1,b,b+1,a+1)
      }
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW)
  const attr=gl.getAttribLocation(program,'uv')
  gl.enableVertexAttribArray(attr)
  gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW)
  const locations=['action','lean','aspect','mood'].map(key=>gl.getUniformLocation(program,key))
  const sceneHeight=gl.getUniformLocation(program,'sceneHeight')
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0,0,0,0)
  return state=>{
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    gl.uniform4f(locations[0],state.clock,state.turn,state.focus,state.busy)
    gl.uniform2f(locations[1],state.x,state.y)
    gl.uniform1f(locations[2],canvas.width/canvas.height)
    gl.uniform1f(sceneHeight,state.height)
    gl.uniform4f(locations[3],state.direction,state.team,state.pulse,state.done)
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0)
  }
}

export function createRibbon(canvas){
  let draw=null,frame=0,last=0,inView=true,paused=false,covered=false
  let turnGoal=0,impulse=0
  const state={clock:0,turn:0,focus:0,busy:0,x:0,y:0,direction:0,team:0,pulse:.18,done:0}
  const target={focus:0,busy:0,x:0,y:0,direction:0,team:0,done:0}
  const active=()=>draw&&!paused&&!covered&&inView&&!document.hidden
  function schedule(){
    if(active()&&!frame)frame=requestAnimationFrame(update)
  }
  function update(now){
    frame=0
    if(!active())return
    // A high refresh display needn't shade the resting glass at 144–240 Hz.
    const interval=1000/(target.focus||target.busy||impulse>.1?90:60)
    if(last&&now-last<interval-.6){schedule();return}
    const dt=last?Math.min(.05,(now-last)*.001):.016
    last=now
    for(const key of Object.keys(target)){
      state[key]+=(target[key]-state[key])*(1-Math.exp(-dt*7.4))
    }
    state.turn+=(turnGoal-state.turn)*(1-Math.exp(-dt*4.9))
    impulse*=Math.exp(-dt*3.1)
    state.clock+=dt*(.64+state.busy*1.45+impulse)
    state.pulse=(state.pulse+dt*(1-2*state.direction)*(.117+state.busy*.68+impulse*.14))%1
    draw(state)
    schedule()
  }
  function redraw(){
    last=0
    if(frame)cancelAnimationFrame(frame)
    frame=0
    if(draw&&inView&&!covered&&!document.hidden)draw(state)
    schedule()
  }
  function resize(){
    const ratio=Math.min(Math.max(devicePixelRatio||1,1.5),2)
    state.height=canvas.parentElement.clientHeight/Math.max(1,canvas.clientHeight)
    canvas.width=Math.max(2,Math.round(canvas.clientWidth*ratio))
    canvas.height=Math.max(2,Math.round(canvas.clientHeight*ratio))
    redraw()
  }
  function init(){
    try{draw=renderer(canvas)}catch{draw=null}
    canvas.parentElement.classList.toggle('no-gpu',!draw)
    resize()
  }
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();draw=null;canvas.parentElement.classList.add('no-gpu')})
  canvas.addEventListener('webglcontextrestored',init)
  new ResizeObserver(resize).observe(canvas)
  new IntersectionObserver(([item])=>{inView=item.isIntersecting;redraw()}).observe(canvas)
  document.addEventListener('visibilitychange',redraw)
  canvas.addEventListener('pointermove',e=>{
    if(paused||e.pointerType==='touch')return
    const box=canvas.getBoundingClientRect()
    target.x=((e.clientX-box.left)/box.width-.5)*.68
    target.y=((e.clientY-box.top)/box.height-.5)*.74
    target.focus=1
  })
  canvas.addEventListener('pointerleave',()=>{target.x=target.y=target.focus=0})
  canvas.addEventListener('click',()=>{if(!paused){turnGoal+=Math.PI*2;impulse=4}})
  init()
  return {
    cover(value){
      if(covered===value)return
      covered=value
      redraw()
    },
    set(next){
      if('direction' in next&&next.direction!==target.direction&&!paused){
        turnGoal+=(next.direction?1:-1)*Math.PI*2
        impulse=2.7
      }
      if(next.done||next.busy)impulse=3
      Object.assign(target,next)
      if(paused){Object.assign(state,target);redraw()}
    },
    pause(value){
      paused=value
      if(value){
        target.x=target.y=target.focus=0
        impulse=turnGoal=0
        Object.assign(state,target,{turn:0,clock:0,pulse:.18})
      }
      redraw()
    }
  }
}
