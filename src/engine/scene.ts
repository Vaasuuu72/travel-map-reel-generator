// The GL half of a frame. One MapLibre custom layer that, after the satellite tiles are
// drawn, (1) grades them in place, (2) adds atmosphere, (3) lights every route on top.
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MLMap } from 'maplibre-gl';
import type { Grade } from './palette';
import { Leg, legProgress } from './timeline';
import { clamp, smooth } from './geo';

export interface Frame { t: number; legs: Leg[]; active: number; finale: number; weight: number; grade: Grade; dim: number; focus: [number, number]; elevation?: (leg: Leg) => Float64Array | null }
export interface Projector { project(p: ArrayLike<number>): { x: number; y: number; visible: number }; eye: [number, number, number]; scale: number }

const FULL = `#version 300 es
out vec2 v; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); v=p; gl_Position=vec4(p*2.-1.,0.,1.); }`;

const GRADE = `#version 300 es
precision highp float; in vec2 v; out vec4 o;
uniform sampler2D u_map; uniform mat4 u_inv; uniform vec3 u_eye; uniform vec2 u_px, u_focus; uniform float u_globe,u_exp,u_con,u_sat,u_seed,u_dim;
uniform vec3 u_shadow,u_light,u_air;
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33+u_seed); return fract((q.x+q.y)*q.z); }
void main(){
  vec4 src=texture(u_map,v);
  vec4 f=u_inv*vec4(v*2.-1.,1.,1.); vec3 d=normalize(f.xyz/f.w-u_eye);
  float b=dot(u_eye,d), c=dot(u_eye,u_eye)-1., h=b*b-c;
  vec3 col=vec3(0.); float on=clamp(h/max(fwidth(h),1e-9)+.5,0.,1.);                  // coverage of the limb, so the horizon has no steps
  // paint the void: near-black with a breath of blue, never pure 0
  vec3 space=mix(vec3(.010,.014,.024),vec3(.020,.028,.044),smoothstep(1.1,.0,length(v-vec2(.5,.52))*1.25));
  float closest=length(u_eye-d*b);
  if(on>0.&&b<0.){
    vec3 p=u_eye+d*(-b-sqrt(max(h,0.))); float ndv=max(dot(p,-d),0.);
    // clarity: push against a wide blur, so hazy plains gain structure without crushing mountains
    vec3 wide=.5*textureLod(u_map,v,5.).rgb+.5*textureLod(u_map,v,6.5).rgb; float wl=dot(wide,vec3(.3,.6,.1)), sl=dot(src.rgb,vec3(.3,.6,.1));
    vec3 base=src.rgb*clamp(1.+(sl-wl)/max(sl,.08)*mix(.85,.3,u_globe),.55,1.6);
    vec3 s=pow(max(base,0.),vec3(2.2)); float l=dot(s,vec3(.2126,.7152,.0722));     // work in linear light
    s=max(mix(vec3(l),s,u_sat),0.);
    s*=u_exp*mix(1.,1.5,u_globe);
    s=s*(1.+s*.12)/(1.+s*1.05);                                                     // filmic shoulder: snow and desert keep detail
    float y=dot(s,vec3(.2126,.7152,.0722)); s*=pow((y+.032)/.192,u_con-1.);           // contrast about a dark mid-grey, with a toe so forest still reads
    s*=mix(vec3(.80,.95,1.22),u_light,smoothstep(.0,.22,y));                          // cool shadows, warm light
    s=pow(max(s,0.),vec3(1./2.2)); s=u_shadow+s*(1.-u_shadow);
    // light falls away from the subject, and off the limb of the globe
    vec2 q=(v-u_focus)*vec2(1.,1.15); s*=mix(1.,.6,smoothstep(.16,.9,length(q)));
    float limb=pow(1.-ndv,2.6);
    vec2 sp=v-vec2(.5,.5); float side=smoothstep(-.75,.55,dot(sp,normalize(vec2(-.6,.8))));
    s*=mix(1.,mix(.36,1.08,side),u_globe);
    s=mix(s,u_air*.42*(mix(.35,1.,side)),limb*.8*mix(.55,1.,u_globe));
    col=s;
  }
  if(on<1.||b>=0.){ if(b>=0.) on=0.;
    float e=closest-1.; float side=smoothstep(-.8,.6,dot(normalize(v-vec2(.5,.5)+1e-4),normalize(vec2(-.6,.8))));
    float k=mix(60.,26.,u_globe);
    vec3 sky=space+u_air*(.62*exp(-e*k)+.10*exp(-e*k*.22))*mix(.22,1.,side)*step(b,0.); col=mix(sky,col,on);
  }
  // title-safe falloff top and bottom keeps type readable without a visible box
  col*=1.-.66*u_dim*smoothstep(.70,1.,v.y)-.60*u_dim*smoothstep(.34,.0,v.y);
  // under the type only the highlights give way: snow steps back, dark land is untouched
  float band=u_dim*max(smoothstep(.675,.825,v.y),smoothstep(.36,.245,v.y)), hl=max(0.,dot(col,vec3(.3,.6,.1))-.19); col*=mix(1.,.40/(.40+hl*1.7),band);
  col+=(hash(gl_FragCoord.xy)+hash(gl_FragCoord.xy+17.3)-1.)*(1.6/255.);      // dither: no banding in the dark
  o=vec4(col,1.);
}`;

const LINE_V = `#version 300 es
in vec4 a_pos; in vec4 a_col; uniform vec2 u_px; out float v_d; out vec4 v_col;
void main(){ v_d=a_pos.z; v_col=a_col; vec2 c=a_pos.xy/u_px*2.-1.; gl_Position=vec4(c.x,-c.y,0.,1.); }`;
const LINE_F = `#version 300 es
precision highp float; in float v_d; in vec4 v_col; uniform float u_w,u_halo,u_shadow; out vec4 o;
void main(){
  float d=abs(v_d);
  if(u_shadow>.5){ float a=v_col.a*.5*exp(-d*d/(u_halo*u_halo*.16)); o=vec4(0.,0.,0.,a); return; }
  float core=1.-smoothstep(u_w*.5-.7,u_w*.5+.7,d);
  float glow=exp(-d*d/(u_halo*u_halo*.05))*.34+exp(-d/(u_halo*.42))*.16*(1.-smoothstep(u_halo*.7,u_halo,d));
  vec3 c=v_col.rgb; vec3 hot=mix(c,vec3(1.),.18*(1.-smoothstep(0.,u_w*.5,d)));
  float a=max(core,glow)*v_col.a; o=vec4(mix(c,hot,core)*a,a);
}`;
const COMP_F = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D u_t; uniform float u_type; out vec4 o; void main(){ float k=1.-u_type*(.62*smoothstep(.29,.24,v.y)*smoothstep(.10,.15,v.y)+.7*smoothstep(.77,.81,v.y)); o=texture(u_t,v)*k; }`;

function invert(m: ArrayLike<number>) {
  const a = Array.from(m), o = new Array(16), b = [
    a[0] * a[5] - a[1] * a[4], a[0] * a[6] - a[2] * a[4], a[0] * a[7] - a[3] * a[4], a[1] * a[6] - a[2] * a[5], a[1] * a[7] - a[3] * a[5], a[2] * a[7] - a[3] * a[6],
    a[8] * a[13] - a[9] * a[12], a[8] * a[14] - a[10] * a[12], a[8] * a[15] - a[11] * a[12], a[9] * a[14] - a[10] * a[13], a[9] * a[15] - a[11] * a[13], a[10] * a[15] - a[11] * a[14]];
  const d = 1 / (b[0] * b[11] - b[1] * b[10] + b[2] * b[9] + b[3] * b[8] - b[4] * b[7] + b[5] * b[6]);
  o[0] = (a[5] * b[11] - a[6] * b[10] + a[7] * b[9]) * d; o[1] = (a[2] * b[10] - a[1] * b[11] - a[3] * b[9]) * d; o[2] = (a[13] * b[5] - a[14] * b[4] + a[15] * b[3]) * d; o[3] = (a[10] * b[4] - a[9] * b[5] - a[11] * b[3]) * d;
  o[4] = (a[6] * b[8] - a[4] * b[11] - a[7] * b[7]) * d; o[5] = (a[0] * b[11] - a[2] * b[8] + a[3] * b[7]) * d; o[6] = (a[14] * b[2] - a[12] * b[5] - a[15] * b[1]) * d; o[7] = (a[8] * b[5] - a[10] * b[2] + a[11] * b[1]) * d;
  o[8] = (a[4] * b[10] - a[5] * b[8] + a[7] * b[6]) * d; o[9] = (a[1] * b[8] - a[0] * b[10] - a[3] * b[6]) * d; o[10] = (a[12] * b[4] - a[13] * b[2] + a[15] * b[0]) * d; o[11] = (a[9] * b[2] - a[8] * b[4] - a[11] * b[0]) * d;
  o[12] = (a[5] * b[7] - a[4] * b[9] - a[6] * b[6]) * d; o[13] = (a[0] * b[9] - a[1] * b[7] + a[2] * b[6]) * d; o[14] = (a[13] * b[1] - a[12] * b[3] - a[14] * b[0]) * d; o[15] = (a[8] * b[3] - a[9] * b[1] + a[10] * b[0]) * d;
  return o as number[];
}

export class Scene implements CustomLayerInterface {
  id = 'scene'; type = 'custom' as const; renderingMode = '3d' as const;
  frame: Frame | null = null; projector: Projector | null = null;
  private gl!: WebGL2RenderingContext; private P: Record<string, WebGLProgram> = {}; private U = new Map<string, WebGLUniformLocation | null>();
  private map!: WebGLTexture; private ink!: WebGLTexture; private fbo!: WebGLFramebuffer; private buf!: WebGLBuffer; private vao!: WebGLVertexArrayObject; private blank!: WebGLVertexArrayObject; private size = [0, 0];

  onAdd(_m: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    const g = (this.gl = gl as WebGL2RenderingContext);
    const prog = (v: string, f: string) => { const p = g.createProgram()!; for (const [t, s] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]] as const) { const h = g.createShader(t)!; g.shaderSource(h, s); g.compileShader(h); if (!g.getShaderParameter(h, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(h)!); g.attachShader(p, h); } g.bindAttribLocation(p, 0, 'a_pos'); g.bindAttribLocation(p, 1, 'a_col'); g.linkProgram(p); return p; };
    this.P = { grade: prog(FULL, GRADE), line: prog(LINE_V, LINE_F), comp: prog(FULL, COMP_F) }; this.U.clear();
    this.map = g.createTexture()!; this.ink = g.createTexture()!; this.fbo = g.createFramebuffer()!; this.buf = g.createBuffer()!; this.blank = g.createVertexArray()!; this.size = [0, 0];
    this.vao = g.createVertexArray()!; g.bindVertexArray(this.vao); g.bindBuffer(g.ARRAY_BUFFER, this.buf);
    g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 4, g.FLOAT, false, 32, 0); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 4, g.FLOAT, false, 32, 16); g.bindVertexArray(null);
  }
  private u(p: string, n: string) { const k = p + n; if (!this.U.has(k)) this.U.set(k, this.gl.getUniformLocation(this.P[p], n)); return this.U.get(k)!; }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const g = this.gl, F = this.frame; const W = g.drawingBufferWidth, H = g.drawingBufferHeight;
    // --- projection, in doubles
    const m = args.defaultProjectionData.mainMatrix as unknown as Float64Array, inv = invert(m);
    const un = (x: number, y: number, z: number) => { const w = inv[3] * x + inv[7] * y + inv[11] * z + inv[15]; return [(inv[0] * x + inv[4] * y + inv[8] * z + inv[12]) / w, (inv[1] * x + inv[5] * y + inv[9] * z + inv[13]) / w, (inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) / w]; };
    // eye = where two view rays meet
    const a0 = un(-0.5, 0, -1), a1 = un(-0.5, 0, 1), b0 = un(0.5, 0, -1), b1 = un(0.5, 0, 1), da = [0, 1, 2].map((i) => a1[i] - a0[i]), db = [0, 1, 2].map((i) => b1[i] - b0[i]), r = [0, 1, 2].map((i) => a0[i] - b0[i]);
    const D = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], aa = D(da, da), bb = D(db, db), ab = D(da, db), s = (ab * D(db, r) - bb * D(da, r)) / (aa * bb - ab * ab);
    const eye = [0, 1, 2].map((i) => a0[i] + da[i] * s) as [number, number, number], ee = D(eye, eye);
    const project = (p: ArrayLike<number>) => {
      const X = p[0], Y = p[1], Z = p[2], w = m[3] * X + m[7] * Y + m[11] * Z + m[15];
      const x = ((m[0] * X + m[4] * Y + m[8] * Z + m[12]) / w + 1) * 0.5 * W, y = (1 - (m[1] * X + m[5] * Y + m[9] * Z + m[13]) / w) * 0.5 * H;
      const dx = X - eye[0], dy = Y - eye[1], dz = Z - eye[2], L = Math.hypot(dx, dy, dz), b = -(eye[0] * dx + eye[1] * dy + eye[2] * dz) / L;
      const miss = Math.sqrt(Math.max(0, ee - b * b)), behind = b < L; // the globe hides it when the ray passes inside the sphere before reaching it
      return { x, y, visible: w <= 0 ? 0 : !behind ? 1 : smooth(0.985, 1.0, miss) };
    };
    this.projector = { project, eye, scale: W / 1080 };
    if (!F) return;

    g.disable(g.DEPTH_TEST); g.disable(g.STENCIL_TEST); g.disable(g.CULL_FACE); g.disable(g.SCISSOR_TEST); g.colorMask(true, true, true, true); g.depthMask(false);
    const target = g.getParameter(g.FRAMEBUFFER_BINDING);
    if (this.size[0] !== W || this.size[1] !== H) {
      for (const t of [this.map, this.ink]) { g.bindTexture(g.TEXTURE_2D, t); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, W, H, 0, g.RGBA, g.UNSIGNED_BYTE, null); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); if (t === this.map) g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); }
      g.bindFramebuffer(g.FRAMEBUFFER, this.fbo); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, this.ink, 0); g.bindFramebuffer(g.FRAMEBUFFER, target); this.size = [W, H];
    }
    // --- 1 + 2: grade
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.map); g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, 0, 0, W, H); g.generateMipmap(g.TEXTURE_2D);
    g.disable(g.BLEND); g.useProgram(this.P.grade); g.bindVertexArray(this.blank);
    const G = F.grade, u = (n: string) => this.u('grade', n), dist = Math.sqrt(ee);
    g.uniform1i(u('u_map'), 0); g.uniformMatrix4fv(u('u_inv'), false, new Float32Array(inv)); g.uniform3fv(u('u_eye'), eye); g.uniform2f(u('u_px'), W, H); g.uniform2f(u('u_focus'), F.focus[0], F.focus[1]);
    g.uniform1f(u('u_globe'), smooth(1.35, 2.6, dist)); g.uniform1f(u('u_exp'), G.exposure); g.uniform1f(u('u_con'), G.contrast); g.uniform1f(u('u_sat'), G.sat); g.uniform1f(u('u_seed'), (F.t * 60) % 97); g.uniform1f(u('u_dim'), F.dim);
    g.uniform3fv(u('u_shadow'), G.shadow); g.uniform3fv(u('u_light'), G.light); g.uniform3fv(u('u_air'), G.air); g.drawArrays(g.TRIANGLES, 0, 3);

    // --- 3: routes
    const k = W / 1080, width = F.weight * k * (1 - 0.14 * F.finale), halo = Math.max(7, F.weight * 4.6) * k;
    const strips: { data: number[]; shadow: boolean }[] = [], shade: number[] = [], line: number[] = [];
    F.legs.forEach((leg, i) => {
      if (i > F.active) return; const q = i < F.active ? 1 : legProgress(leg, F.t); if (q <= 0) return;
      const live = i === F.active ? 1 - smooth(leg.t1, leg.end + 0.9, F.t) : i === F.active - 1 ? 1 - smooth(leg.t1, leg.end + 0.9, F.t) : 0, rt = leg.route;
      const on = 0.74 + 0.26 * Math.max(live, F.finale * 0.9), arc = rt.trip.mode === 'flight', raised = F.elevation?.(leg) ?? rt.pts;
      if (arc) this.ribbon(shade, rt.ground, rt.cum, rt.n, q, project, halo * 0.8, rt.color, 0.7 * (1 - 0.5 * F.finale), 0, W, H);
      this.ribbon(line, raised, rt.cum, rt.n, q, project, halo, rt.color, on, live, W, H);
    });
    strips.push({ data: shade, shadow: true }, { data: line, shadow: false });
    g.useProgram(this.P.line); g.uniform2f(this.u('line', 'u_px'), W, H); g.uniform1f(this.u('line', 'u_w'), width); g.bindVertexArray(this.vao); g.bindBuffer(g.ARRAY_BUFFER, this.buf); g.enable(g.BLEND);
    for (const st of strips) {
      if (!st.data.length) continue; g.bufferData(g.ARRAY_BUFFER, new Float32Array(st.data), g.STREAM_DRAW); g.uniform1f(this.u('line', 'u_shadow'), st.shadow ? 1 : 0); g.uniform1f(this.u('line', 'u_halo'), halo);
      if (st.shadow) { g.blendEquation(g.FUNC_ADD); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.drawArrays(g.TRIANGLES, 0, st.data.length / 8); }
      else { // MAX-blended off screen, so self-overlap and crossings never double up
        g.bindFramebuffer(g.FRAMEBUFFER, this.fbo); g.viewport(0, 0, W, H); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.blendEquation(g.MAX); g.blendFunc(g.ONE, g.ONE); g.drawArrays(g.TRIANGLES, 0, st.data.length / 8);
        g.bindFramebuffer(g.FRAMEBUFFER, target); g.blendEquation(g.FUNC_ADD); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.useProgram(this.P.comp); g.bindVertexArray(this.blank); g.bindTexture(g.TEXTURE_2D, this.ink); g.uniform1i(this.u('comp', 'u_t'), 0); g.uniform1f(this.u('comp', 'u_type'), 1 - F.finale); g.drawArrays(g.TRIANGLES, 0, 3);
      }
    }
    g.bindVertexArray(null); g.depthMask(true);
  }

  /** Screen-space ribbon as triangles: x, y, signed distance, 0, r, g, b, alpha. */
  private ribbon(out: number[], src: Float64Array, cum: Float64Array, n: number, q: number, project: (p: ArrayLike<number>) => { x: number; y: number; visible: number }, hw: number, col: number[], alpha: number, live: number, W: number, H: number) {
    const P: number[][] = []; let px = NaN, py = NaN; const step = Math.max(1.2, hw * 0.12);
    const add = (i: number, last: boolean, p: ArrayLike<number>, c: number) => { const s = project(p), far = s.x < -W * 3 || s.x > W * 4 || s.y < -H * 3 || s.y > H * 4; const v = far ? 0 : s.visible; if (!last && Math.hypot(s.x - px, s.y - py) < step) return; px = s.x; py = s.y; P.push([s.x, s.y, v, c]); };
    for (let i = 0; i < n && cum[i] < q; i++) add(i, i === 0, src.subarray(i * 3, i * 3 + 3), cum[i]);
    let hi = 1; while (hi < n - 1 && cum[hi] < q) hi++; const f = clamp((q - cum[hi - 1]) / (cum[hi] - cum[hi - 1] || 1)), a = hi * 3 - 3, b = hi * 3; add(hi, true, [0, 1, 2].map((c) => src[a + c] + (src[b + c] - src[a + c]) * f), q);
    if (P.length < 2) return; const V: number[][] = [];
    for (let i = 0; i < P.length; i++) {
      const A = P[Math.max(0, i - 1)], B = P[Math.min(P.length - 1, i + 1)]; let dx = B[0] - A[0], dy = B[1] - A[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const hot = live * smooth(q - 0.35, q, P[i][3]), al = P[i][2] * alpha, c = col.map((v) => v + (1 - v) * 0.42 * hot);
      for (const s of [1, -1]) V.push([P[i][0] - dy * hw * s, P[i][1] + dx * hw * s, hw * s, 0, c[0], c[1], c[2], al]);
    }
    for (let i = 0; i < P.length - 1; i++) { if (P[i][2] + P[i + 1][2] === 0) continue; const a = V[i * 2], b = V[i * 2 + 1], c = V[i * 2 + 2], d = V[i * 2 + 3]; out.push(...a, ...b, ...c, ...b, ...d, ...c); }
  }
}
