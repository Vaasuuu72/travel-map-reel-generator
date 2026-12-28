// Canvas -> I420 in BT.709 video range, on the GPU. Left alone, browsers disagree about colour range when
// they encode a canvas; players then guess, and a dark film comes out washed or crushed. This settles it.
const VERT = `#version 300 es
void main(){ gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0.,1.); }`;
// Four consecutive bytes of the planar buffer per RGBA texel: H rows of luma, then U, then V (two chroma rows per output row).
const FRAG = `#version 300 es
precision highp float; precision highp int; uniform sampler2D s; uniform ivec2 d; out vec4 o;
vec3 px(int x,int y){ return texelFetch(s,ivec2(x,y),0).rgb; }
float luma(vec3 c){ return (16.+219.*dot(c,vec3(.2126,.7152,.0722)))/255.; }
void main(){ ivec2 p=ivec2(gl_FragCoord.xy);
  if(p.y<d.y){ int x=p.x*4; o=vec4(luma(px(x,p.y)),luma(px(x+1,p.y)),luma(px(x+2,p.y)),luma(px(x+3,p.y))); return; }
  int r=p.y-d.y, h=d.y/4, half_=d.x/8; bool v=r>=h; if(v) r-=h; int cy=r*2+(p.x>=half_?1:0), cx=(p.x%half_)*4;
  vec4 q; for(int k=0;k<4;k++){ int X=(cx+k)*2,Y=cy*2; vec3 c=(px(X,Y)+px(X+1,Y)+px(X,Y+1)+px(X+1,Y+1))*.25;
    float u=v?dot(c,vec3(.5,-.45415,-.04585)):dot(c,vec3(-.11457,-.38543,.5)); q[k]=(128.+224.*u)/255.; } o=q;
}`;

export class ToI420 {
  private gl: WebGL2RenderingContext; readonly data: Uint8Array<ArrayBuffer>;
  constructor(readonly w: number, readonly h: number) {
    if (w % 8 || h % 4) throw new Error('Frame size must be a multiple of 8 by 4.');
    const g = (this.gl = new OffscreenCanvas(1, 1).getContext('webgl2')!); if (!g) throw new Error('WebGL 2 is not available.');
    const p = g.createProgram()!; for (const [t, src] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]] as const) { const s = g.createShader(t)!; g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s)!); g.attachShader(p, s); }
    g.linkProgram(p); g.useProgram(p); g.uniform2i(g.getUniformLocation(p, 'd'), w, h);
    const out = g.createTexture(); g.bindTexture(g.TEXTURE_2D, out); g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, w / 4, (h * 3) / 2);
    g.bindFramebuffer(g.FRAMEBUFFER, g.createFramebuffer()); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, out, 0); g.viewport(0, 0, w / 4, (h * 3) / 2); g.disable(g.DITHER);
    g.bindTexture(g.TEXTURE_2D, g.createTexture()); for (const q of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, q, g.NEAREST);
    this.data = new Uint8Array((w * h * 3) / 2);
  }
  /** Row 0 of the buffer is the top of the picture. The buffer is reused by the next call. */
  convert(c: HTMLCanvasElement) {
    const g = this.gl; g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, c); g.drawArrays(g.TRIANGLES, 0, 3);
    g.readPixels(0, 0, this.w / 4, (this.h * 3) / 2, g.RGBA, g.UNSIGNED_BYTE, this.data); return this.data;
  }
  destroy() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
