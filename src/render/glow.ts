// Optional bloom ("Glow") post-pass. The field is still painted by the 2D renderer; this takes
// that finished frame, keeps only its brightest parts, blurs them on the GPU and paints the
// result onto a second canvas laid over the field with `mix-blend-mode: screen`. Explosions,
// beams, lava and the sun gain a soft halo; nothing about the simulation or the 2D renderer
// changes, and when WebGL is unavailable the overlay simply stays empty.
//
// Everything runs at a fraction of the field's resolution (a blur has no fine detail to lose),
// so the per-frame cost is one small canvas copy, one small texture upload and five cheap passes.

const VERT = `
attribute vec2 p;
varying vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// Keep what reads as a light source. Brightness alone won't do: a noon sky and its clouds are as
// bright as lava, and blooming them just fogs the picture. So warm light (red well above blue:
// fire, lava, muzzle flash, the sun) is boosted and cool light (sky, cloud, water) held back.
// The source canvas is top-down, hence the flipped v.
const BRIGHT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D t;
uniform float threshold;
void main() {
  vec3 c = texture2D(t, vec2(uv.x, 1.0 - uv.y)).rgb;
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  float heat = luma + 0.45 * max(c.r - c.b, 0.0) - 0.5 * max(c.b - c.r, 0.0);
  float k = smoothstep(threshold, threshold + 0.22, heat);
  gl_FragColor = vec4(c * k, 1.0);
}`;

// One direction of a 9-tap Gaussian; run horizontally then vertically.
const BLUR = `
precision mediump float;
varying vec2 uv;
uniform sampler2D t;
uniform vec2 step;
void main() {
  vec3 c = texture2D(t, uv).rgb * 0.227027;
  c += (texture2D(t, uv + step * 1.384615).rgb + texture2D(t, uv - step * 1.384615).rgb) * 0.316216;
  c += (texture2D(t, uv + step * 3.230769).rgb + texture2D(t, uv - step * 3.230769).rgb) * 0.070270;
  gl_FragColor = vec4(c, 1.0);
}`;

const OUT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D t;
uniform float strength;
void main() { gl_FragColor = vec4(texture2D(t, uv).rgb * strength, 1.0); }`;

/** The "heat" (see BRIGHT) at which a pixel starts to glow; full glow 0.22 above it. */
const THRESHOLD = 0.74;
/** How strongly the blurred highlights are laid back over the picture. */
const STRENGTH = 1.0;

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture }

export class Glow {
  private gl: WebGLRenderingContext | null = null;
  private small: HTMLCanvasElement;
  private sctx: CanvasRenderingContext2D | null;
  private progs: { bright: WebGLProgram; blur: WebGLProgram; out: WebGLProgram } | null = null;
  private src: WebGLTexture | null = null;
  private a: Target | null = null;
  private b: Target | null = null;
  private w = 0;
  private h = 0;
  private shown = false;
  private box = '';

  constructor(private out: HTMLCanvasElement) {
    this.small = document.createElement('canvas');
    this.sctx = this.small.getContext('2d');
    try {
      this.gl = out.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'low-power' });
      if (this.gl) this.init(this.gl);
    } catch {
      this.gl = null;
    }
    // A lost context (GPU reset, tab backgrounded on mobile) drops every GL object: start over.
    out.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.progs = null; this.w = 0; });
    out.addEventListener('webglcontextrestored', () => { if (this.gl) { try { this.init(this.gl); } catch { this.gl = null; } } });
  }

  /** Whether the effect can run here at all (the setup screen says so when it can't). */
  get supported(): boolean { return !!this.gl && !!this.sctx; }

  private init(gl: WebGLRenderingContext): void {
    const compile = (type: number, text: string): WebGLShader => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const link = (frag: string): WebGLProgram => {
      const p = gl.createProgram()!;
      gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, frag));
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      return p;
    };
    this.progs = { bright: link(BRIGHT), blur: link(BLUR), out: link(OUT) };
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.src = this.texture(gl);
    this.a = null; this.b = null; this.w = 0; this.h = 0;
  }

  private texture(gl: WebGLRenderingContext): WebGLTexture {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private target(gl: WebGLRenderingContext, w: number, h: number): Target {
    const tex = this.texture(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fb, tex };
  }

  /** Paint the glow for the frame currently on `field`. Call right after the 2D renderer draws. */
  render(field: HTMLCanvasElement): void {
    const gl = this.gl, sctx = this.sctx, P = this.progs;
    if (!gl || !sctx || !P || !this.src || gl.isContextLost() || !field.width || !field.height) return;
    // Work at about 400px wide whatever the field's size: the halo should span the same fraction
    // of the picture on a phone as on a 4K monitor.
    const w = Math.min(480, Math.max(160, Math.round(field.width / 4))), h = Math.max(2, Math.round((w * field.height) / field.width));
    if (w !== this.w || h !== this.h) {
      this.w = w; this.h = h;
      this.small.width = w; this.small.height = h; this.out.width = w; this.out.height = h;
      this.a = this.target(gl, w, h); this.b = this.target(gl, w, h);
    }
    // Sit exactly over the field, wherever layout has put it (both share the stage as offset parent).
    const box = `${field.offsetLeft},${field.offsetTop},${field.offsetWidth},${field.offsetHeight}`;
    if (box !== this.box) {
      this.box = box;
      const st = this.out.style;
      st.left = field.offsetLeft + 'px'; st.top = field.offsetTop + 'px'; st.width = field.offsetWidth + 'px'; st.height = field.offsetHeight + 'px';
    }
    const A = this.a!, B = this.b!;
    sctx.drawImage(field, 0, 0, w, h);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.small);

    const pass = (prog: WebGLProgram, from: WebGLTexture, to: WebGLFramebuffer | null, set: () => void): void => {
      gl.useProgram(prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to);
      gl.bindTexture(gl.TEXTURE_2D, from);
      gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
      set();
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const blur = (from: WebGLTexture, to: WebGLFramebuffer, dx: number, dy: number): void =>
      pass(P.blur, from, to, () => gl.uniform2f(gl.getUniformLocation(P.blur, 'step'), dx / w, dy / h));

    pass(P.bright, this.src, A.fb, () => gl.uniform1f(gl.getUniformLocation(P.bright, 'threshold'), THRESHOLD));
    // Two rounds, the second wider: a tight core plus a broad soft skirt.
    blur(A.tex, B.fb, 1, 0); blur(B.tex, A.fb, 0, 1);
    blur(A.tex, B.fb, 2.2, 0); blur(B.tex, A.fb, 0, 2.2);
    pass(P.out, A.tex, null, () => gl.uniform1f(gl.getUniformLocation(P.out, 'strength'), STRENGTH));
    if (!this.shown) { this.out.style.display = 'block'; this.shown = true; }
  }

  /** Hide the overlay (the effect is switched off). */
  hide(): void {
    if (this.shown) { this.out.style.display = 'none'; this.shown = false; }
  }
}

