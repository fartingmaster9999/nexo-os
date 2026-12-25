/**
 * Wallpapers are fragment shaders: about a kilobyte each instead of megabytes of images, and
 * always rendered at native resolution in the current accent color. Each one draws once into
 * a plain 2D canvas; nothing keeps running afterwards.
 */
const PRELUDE = `
precision highp float;
uniform vec2 R; uniform vec3 A;
float hash(vec2 p){ vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
`;
const FINISH = `
void main(){
  vec2 uv=gl_FragCoord.xy/R; vec2 p=(gl_FragCoord.xy-.5*R)/min(R.x,R.y);
  vec3 c=scene(uv,p);
  c+=(hash(gl_FragCoord.xy)-.5)/170.;
  gl_FragColor=vec4(c,1.);
}`;

export const WALLPAPERS = {
  // Obsidian breaks conchoidally: smooth shells rippling out from the point of impact.
  obsidian: { name: 'Obsidian', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec2 d=p-vec2(1.12,-.86); float a=atan(d.y,d.x);
  float bend=.085*sin(a*2.+1.1)+.035*sin(a*4.-.6);
  float r=length(d)*(1.+bend); float x=pow(r,.86)*3.1+.16;
  float f=fract(x); float id=floor(x);
  float near=smoothstep(2.35,.25,r);
  // Each shell catches light along its lip and falls away behind it.
  float lip=1.-f; float face=pow(lip,2.4); float edge=exp(-f*46.);
  // Soften the step between shells across about two pixels.
  float aa=smoothstep(1.-6./min(R.x,R.y),1.,f); face=mix(face,1.,aa); edge=mix(edge,1.,aa);
  float across=.55+.45*sin(a*1.6+id*1.9+.4);
  vec3 c=vec3(.020,.026,.040)+vec3(.020,.027,.042)*face;
  c+=mix(vec3(.030,.042,.066),A*.52,near*near)*face*(.55+1.05*near)*across;
  c+=mix(vec3(.10,.14,.21),mix(A,vec3(.8,.92,1.),.35),near)*edge*(.16+1.25*near)*across;
  // Wallner lines: the faint fine ripples real fractured glass shows.
  float fine=sin(r*150.+sin(a*7.)*1.4); c+=A*fine*.010*near*face;
  c+=A*exp(-r*2.2)*.20;
  return c*(.94+.06*fbm(p*5.)); }` },
  // A world seen from the night side, just before the sun clears it.
  meridian: { name: 'Meridian', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec2 o=vec2(.12,-1.72); float r=1.5; float d=length(p-o)-r;
  float side=smoothstep(-1.25,.75,p.x);
  vec3 c=mix(vec3(.012,.016,.027),vec3(.022,.03,.05),uv.y*.4);
  float s=hash(floor(gl_FragCoord.xy/1.6)); c+=step(.9988,s)*step(0.,d)*vec3(.55,.65,.8)*hash(floor(gl_FragCoord.xy/1.6)+7.)*.7;
  float air=exp(-max(d,0.)*8.5)*step(0.,d); float thin=exp(-abs(d)*95.);
  c+=A*air*(.10+.62*side*side); c+=A*A*exp(-max(d,0.)*2.4)*.32*side*step(0.,d);
  if(d<0.){ float land=fbm((p-o)*4.2+3.); c=vec3(.008,.011,.018)+vec3(.02,.03,.05)*land*smoothstep(-.7,0.,d); c+=A*exp(d*17.)*.5*side*(.5+land); }
  c+=mix(A,vec3(1.),.6)*thin*(.06+.95*pow(side,3.)); return c; }` },
  // Survey lines over terrain that does not exist.
  contour: { name: 'Contour', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec2 q=p*1.25+vec2(3.7,1.2); float h=fbm(q); float e=.0015;
  float slope=length(vec2(fbm(q+vec2(e,0.))-h,fbm(q+vec2(0.,e))-h))/e*1.25;
  // Dividing by the slope keeps every line one width, however flat the ground.
  float x=h*26.; float away=(.5-abs(fract(x)-.5))/26./max(slope,.12);
  float px=1./min(R.x,R.y); float line=1.-smoothstep(px*.5,px*1.9,away);
  float major=step(4.5,mod(floor(x+.5),5.)+.5)*1.;
  vec3 c=mix(vec3(.022,.028,.041),vec3(.045,.056,.08),smoothstep(.25,.75,h));
  float lit=smoothstep(.95,.1,length(p-vec2(.42,.12)));
  c+=line*mix(vec3(.055,.068,.095),A*.75,lit*lit)*(.55+major*.9);
  return c; }` },
  // Quiet on purpose, for when the work should be louder than the desk.
  graphite: { name: 'Graphite', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec3 c=mix(vec3(.034,.041,.055),vec3(.085,.098,.125),smoothstep(-.7,.75,p.y+p.x*.25+.12*fbm(p*1.1)));
  return c+A*.045*smoothstep(1.1,.0,length(p-vec2(.7,.6))); }` },
  // Curtains of light over a black ridge line.
  aurora: { name: 'Aurora', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec3 c=mix(vec3(.020,.026,.042),vec3(.010,.014,.024),uv.y);
  float s=hash(floor(gl_FragCoord.xy/1.6)); c+=step(.9985,s)*vec3(.5,.6,.75)*hash(floor(gl_FragCoord.xy/1.6)+3.)*.6*uv.y;
  for(int i=0;i<3;i++){ float k=float(i); float x=p.x*(1.1+k*.35)+k*2.7;
    float hem=-.16+k*.13+.17*sin(x*1.7+k)+.10*(fbm(vec2(x*1.6,k*5.))-.5);
    float up=p.y-hem; float ray=.45+.55*noise(vec2(x*16.+fbm(vec2(x*3.,k))*5.,k*9.));
    float veil=smoothstep(-.012,.035,up)*exp(-max(up,0.)*(4.6-k*.8))*ray;
    c+=mix(A,A.zxy*.55+vec3(.02,.10,.09),.30*k*smoothstep(0.,.5,up))*veil*(.62-k*.14)*(.55+.45*sin(x*.9+1.2)); }
  float ridge=-.36+.11*fbm(vec2(p.x*2.1+4.,1.))+.03*fbm(vec2(p.x*9.,2.));
  return mix(c,vec3(.010,.013,.020),smoothstep(.002,-.002,p.y-ridge)); }` },
  // Folded sheets, each lit along the crest it rolls over.
  tide: { name: 'Tide', glsl: `
vec3 scene(vec2 uv, vec2 p){
  vec3 c=mix(vec3(.018,.023,.035),vec3(.036,.045,.066),uv.y);
  for(int i=0;i<6;i++){ float k=float(i); float x=p.x+p.y*.22;
    float crest=.40-k*.17+.13*sin(x*(1.35+k*.13)+k*1.35)+.05*sin(x*3.1-k*.9);
    float d=crest-p.y; float px=1.2/min(R.x,R.y); float on=smoothstep(-px,px,d);
    float light=.35+.65*smoothstep(-.9,.8,p.x+.35*sin(k*1.9));
    vec3 sheet=vec3(.016,.021,.032)+A*(.05+.045*k)*exp(-d*5.5)*light+mix(A,vec3(.85,.94,1.),.4)*exp(-d*75.)*.34*light*light;
    c=mix(c*(1.-.35*exp(-max(-d,0.)*14.)*(1.-on)),sheet,on); }
  return c; }` },
} satisfies Record<string, { name: string; glsl: string }>;

export type WallpaperId = keyof typeof WALLPAPERS;
export const isWallpaperId = (id: string): id is WallpaperId => Object.hasOwn(WALLPAPERS, id);

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader failed to compile');
  return shader;
}

/** Paint a wallpaper into `target` at its current pixel size. Falls back to a gradient without WebGL. */
export function paintWallpaper(target: HTMLCanvasElement, id: WallpaperId, accentHex: string): void {
  const { width, height } = target;
  const out = target.getContext('2d');
  if (!out || !width || !height) return;
  const rgb = [1, 3, 5].map((i) => parseInt(accentHex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const gl = surface.getContext('webgl', { antialias: false, preserveDrawingBuffer: true });
  try {
    if (!gl) throw new Error('WebGL is unavailable');
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, PRELUDE + WALLPAPERS[id].glsl + FINISH));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, 'a');
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'a'), 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(program, 'R'), width, height);
    gl.uniform3f(gl.getUniformLocation(program, 'A'), ...rgb);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    out.drawImage(surface, 0, 0);
  } catch (error) {
    console.warn('Wallpaper shader unavailable, using a gradient.', error);
    const gradient = out.createRadialGradient(width * 0.85, height, 0, width * 0.85, height, Math.max(width, height));
    gradient.addColorStop(0, `${accentHex}66`);
    gradient.addColorStop(0.5, '#0c1119');
    gradient.addColorStop(1, '#06080c');
    out.fillStyle = '#06080c';
    out.fillRect(0, 0, width, height);
    out.fillStyle = gradient;
    out.fillRect(0, 0, width, height);
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
