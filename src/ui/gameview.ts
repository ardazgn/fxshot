// WebGL2 view of FiveM's game-view texture. GLUE CODE: depends on FiveM's NUI texture hook, cannot be unit
// tested outside the game. The pure parts (geometry, analysis) live in src/shared.
import { analyzeSample, PLACEHOLDER_RGB } from '../shared/frame';
import type { ChromaKey } from '../shared/options';
import type { WatermarkSpec } from '../shared/protocol';
import { fillWatermarkTemplate, watermarkFontPx, watermarkLayout } from '../shared/wmtext';

/** Value FiveM watches for in texParameterf(TEXTURE_2D, TEXTURE_WRAP_T, X) to bind the unflipped game view. */
export const CFX_BIND_GAME_VIEW = 0x47d87380;

export type BindPath = 'new' | 'legacy';

export interface UvRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vT;
void main() {
  vT = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); // (0,0) = top-left of the output image
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Averages taps.x * taps.y bilinear samples spread over the output pixel's footprint inside the uv rect.
// 9.5 chroma key: per sample alpha = smoothstep(tol, tol + soft, distance(rgb, key)), key spill removed where
// alpha < 1 (the key's dominant channel is clamped to the larger of the other two); samples are averaged
// premultiplied and written back un-premultiplied (the context is premultipliedAlpha: false).
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec4 uRect;   // x, y, w, h in texture fractions (image space, y down)
uniform vec2 uOut;    // output size in pixels
uniform ivec2 uTaps;
uniform float uFlip;  // 1.0 when the texture is vertically flipped (legacy bind path)
uniform float uKeyOn;
uniform vec3 uKey;
uniform vec3 uKeyMask; // 1.0 on the key's dominant channel
uniform vec2 uTolSoft;
in vec2 vT;
out vec4 o;
void main() {
  vec2 foot = uRect.zw / uOut;
  vec4 acc = vec4(0.0);
  for (int j = 0; j < 8; j++) {
    if (j >= uTaps.y) break;
    for (int i = 0; i < 8; i++) {
      if (i >= uTaps.x) break;
      vec2 off = (vec2((float(i) + 0.5) / float(uTaps.x), (float(j) + 0.5) / float(uTaps.y)) - 0.5) * foot;
      vec2 p = clamp(uRect.xy + vT * uRect.zw + off, 0.0, 1.0);
      if (uFlip > 0.5) p.y = 1.0 - p.y;
      vec3 c = texture(uTex, p).rgb;
      float a = 1.0;
      if (uKeyOn > 0.5) {
        a = smoothstep(uTolSoft.x, uTolSoft.x + uTolSoft.y, distance(c, uKey));
        if (a < 1.0) {
          float others = max(max(c.r * (1.0 - uKeyMask.r), c.g * (1.0 - uKeyMask.g)), c.b * (1.0 - uKeyMask.b));
          float dom = dot(c, uKeyMask);
          c = c * (1.0 - uKeyMask) + uKeyMask * min(dom, others);
        }
      }
      acc += vec4(c * a, a);
    }
  }
  float n = float(uTaps.x * uTaps.y);
  if (uKeyOn > 0.5) {
    o = vec4(acc.a > 0.0 ? acc.rgb / acc.a : vec3(0.0), acc.a / n);
  } else {
    o = vec4(acc.rgb / n, 1.0);
  }
}`;

// 9.5 watermark: a textured box (straight alpha text texture) blended over the finished frame.
const WM_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uWm;
uniform vec2 uOut;
uniform vec4 uBox;     // x, y, w, h in output pixels, top-left origin
uniform float uOpacity;
in vec2 vT;
out vec4 o;
void main() {
  vec2 q = (vT * uOut - uBox.xy) / uBox.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) discard;
  vec4 c = texture(uWm, q);
  o = vec4(c.rgb, c.a * uOpacity);
}`;

// Writes textureSize(uTex, 0) into one RGBA8 pixel: (w >> 8, w & 255, h >> 8, h & 255).
const SIZE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
out vec4 o;
void main() {
  ivec2 s = textureSize(uTex, 0);
  o = vec4(float(s.x / 256), float(s.x - (s.x / 256) * 256), float(s.y / 256), float(s.y - (s.y / 256) * 256)) / 255.0;
}`;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Per-draw effects (9.5). */
export interface DrawFx {
  key?: ChromaKey;
  watermark?: WatermarkSpec | null;
}

export class GameView {
  readonly canvas: HTMLCanvasElement;
  path: BindPath | null = null;
  lost = false;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private sizeProg: WebGLProgram | null = null;
  private wmProg: WebGLProgram | null = null;
  private wmTex: WebGLTexture | null = null;
  private wmCanvas: HTMLCanvasElement | null = null;
  private wmKey = '';
  private wmSize = { w: 1, h: 1 };
  private tex: WebGLTexture | null = null;
  private probeTex: WebGLTexture;
  private probeFbo: WebGLFramebuffer;
  private u: Record<string, WebGLUniformLocation | null> = {};

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
    this.prog = prog;
    for (const n of ['uTex', 'uRect', 'uOut', 'uTaps', 'uFlip', 'uKeyOn', 'uKey', 'uKeyMask', 'uTolSoft']) this.u[n] = gl.getUniformLocation(prog, n);
    try {
      const wp = gl.createProgram()!;
      gl.attachShader(wp, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(wp, sh(gl.FRAGMENT_SHADER, WM_FRAG));
      gl.bindAttribLocation(wp, 0, 'aPos');
      gl.linkProgram(wp);
      if (gl.getProgramParameter(wp, gl.LINK_STATUS)) this.wmProg = wp;
    } catch {
      this.wmProg = null; // optional: no watermark
    }
    try {
      const sp = gl.createProgram()!;
      gl.attachShader(sp, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(sp, sh(gl.FRAGMENT_SHADER, SIZE_FRAG));
      gl.bindAttribLocation(sp, 0, 'aPos');
      gl.linkProgram(sp);
      if (gl.getProgramParameter(sp, gl.LINK_STATUS)) this.sizeProg = sp;
    } catch {
      this.sizeProg = null; // optional: fall back to the screen size the client reports
    }

    // quad: (-1,-1) (1,-1) (-1,1) (1,1) as a triangle strip
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.probeTex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.probeTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 16, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.probeFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.probeTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0); // the game-view texture lives on unit 0
  }

  /** null when WebGL2 is unavailable or setup fails. */
  static create(): GameView | null {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 2;
      const gl = canvas.getContext('webgl2', {
        alpha: true, // 9.5 chroma key needs an alpha channel (straight, see premultipliedAlpha)
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      return gl ? new GameView(canvas, gl) : null;
    } catch (e) {
      console.warn('[fxshot] GameView.create failed', e);
      return null;
    }
  }

  /** Frees the WebGL context now (Chromium keeps only ~16 contexts; replay restarts and live sessions make new views). */
  dispose(): void {
    try {
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      /* already gone */
    }
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  resize(w: number, h: number): void {
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** Creates a fresh placeholder texture and triggers one of FiveM's bind hooks on it. */
  private bind(path: BindPath): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    if (this.tex) gl.deleteTexture(this.tex);
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...PLACEHOLDER_RGB, 255]));
    // Only texParameterf is hooked by FiveM, not texParameteri.
    if (path === 'new') {
      const magic = (gl as unknown as Record<string, unknown>)['CFX_BIND_GAME_VIEW'];
      gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, typeof magic === 'number' ? magic : CFX_BIND_GAME_VIEW);
    } else {
      gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    }
    gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  private async tryPath(path: BindPath): Promise<boolean> {
    this.bind(path);
    this.path = path;
    // The core copies the backbuffer once per game frame after the bind; give it a few frames.
    for (let i = 0; i < 12; i++) {
      await sleep(i === 0 ? 40 : 60);
      if (this.lost) return false;
      if (!analyzeSample(this.sample({ x: 0, y: 0, w: 1, h: 1 })).placeholder) return true;
    }
    return false;
  }

  /** Binds the game view (new path, then legacy). Returns the working path, or null. */
  async prepare(force = false): Promise<BindPath | null> {
    if (this.path && !force && this.tex) {
      if (!analyzeSample(this.sample({ x: 0, y: 0, w: 1, h: 1 })).placeholder) return this.path;
    }
    if (await this.tryPath('new')) return 'new';
    if (await this.tryPath('legacy')) return 'legacy';
    this.path = null;
    return null;
  }

  private setUniforms(uv: UvRect, outW: number, outH: number, tx: number, ty: number, key?: ChromaKey): void {
    const gl = this.gl;
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.u.uTex!, 0);
    gl.uniform4f(this.u.uRect!, uv.x, uv.y, uv.w, uv.h);
    gl.uniform2f(this.u.uOut!, outW, outH);
    gl.uniform2i(this.u.uTaps!, tx, ty);
    gl.uniform1f(this.u.uFlip!, this.path === 'legacy' ? 1 : 0);
    if (key) {
      const r = parseInt(key.color.slice(1, 3), 16) / 255;
      const g = parseInt(key.color.slice(3, 5), 16) / 255;
      const b = parseInt(key.color.slice(5, 7), 16) / 255;
      const m = Math.max(r, g, b);
      gl.uniform1f(this.u.uKeyOn!, 1);
      gl.uniform3f(this.u.uKey!, r, g, b);
      gl.uniform3f(this.u.uKeyMask!, r === m ? 1 : 0, r !== m && g === m ? 1 : 0, r !== m && g !== m ? 1 : 0);
      gl.uniform2f(this.u.uTolSoft!, key.tolerance, Math.max(0.001, key.softness));
    } else {
      gl.uniform1f(this.u.uKeyOn!, 0);
    }
  }

  /** Renders `text` (white, dark outline) into the watermark texture, only when text or pixel height changed. */
  private updateWatermark(text: string, px: number): void {
    const gl = this.gl;
    const k = `${px}|${text}`;
    if (k === this.wmKey && this.wmTex) return;
    this.wmKey = k;
    const c = this.wmCanvas ?? (this.wmCanvas = document.createElement('canvas'));
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const font = `600 ${px}px sans-serif`;
    ctx.font = font;
    const pad = Math.ceil(px * 0.3);
    c.width = Math.max(1, Math.ceil(ctx.measureText(text).width) + pad * 2);
    c.height = Math.ceil(px * 1.4) + pad;
    ctx.font = font; // resizing a canvas resets its state
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, px / 5);
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    ctx.fillStyle = '#ffffff';
    ctx.strokeText(text, pad, c.height / 2);
    ctx.fillText(text, pad, c.height / 2);
    if (!this.wmTex) this.wmTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.wmTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE0);
    this.wmSize = { w: c.width, h: c.height };
  }

  private drawWatermark(spec: WatermarkSpec, outW: number, outH: number): void {
    const gl = this.gl;
    if (!this.wmProg) return;
    this.updateWatermark(fillWatermarkTemplate(spec.text, new Date()), watermarkFontPx(spec, outH));
    if (!this.wmTex) return;
    const box = watermarkLayout(spec.position, outW, outH, this.wmSize.w, this.wmSize.h);
    gl.useProgram(this.wmProg);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.wmTex);
    gl.uniform1i(gl.getUniformLocation(this.wmProg, 'uWm'), 2);
    gl.uniform2f(gl.getUniformLocation(this.wmProg, 'uOut'), outW, outH);
    gl.uniform4f(gl.getUniformLocation(this.wmProg, 'uBox'), box.x, box.y, box.w, box.h);
    gl.uniform1f(gl.getUniformLocation(this.wmProg, 'uOpacity'), spec.opacity);
    gl.enable(gl.BLEND);
    // colour: straight-alpha text over the frame; alpha: normal "over" so a keyed image keeps a valid channel
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Draws the (cropped, downscaled) game view into the canvas at its current size, plus optional 9.5 effects. */
  draw(uv: UvRect, taps: { x: number; y: number }, fx?: DrawFx): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.setUniforms(uv, this.canvas.width, this.canvas.height, taps.x, taps.y, fx?.key);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (fx?.watermark) this.drawWatermark(fx.watermark, this.canvas.width, this.canvas.height);
  }

  /** Whole canvas as top-down RGBA (alpha preserved), for `alphaBounds`. Call right after `draw`. */
  readRgba(): Uint8Array {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const raw = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    const out = new Uint8Array(raw.length);
    const row = w * 4;
    for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    return out;
  }

  /**
   * Real size of the bound game-view texture (FiveM copies the backbuffer 1:1), or null if unknown.
   * Used instead of the client-reported screen size so a full-size capture is an exact pixel copy.
   */
  textureSize(): { width: number; height: number } | null {
    if (!this.sizeProg || !this.tex) return null;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo);
    gl.viewport(0, 0, 1, 1);
    gl.useProgram(this.sizeProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(gl.getUniformLocation(this.sizeProg, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const px = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const width = px[0]! * 256 + px[1]!;
    const height = px[2]! * 256 + px[3]!;
    // the 1x1 placeholder means the game view is not bound
    return width >= 16 && height >= 16 ? { width, height } : null;
  }

  /** 16x16 RGBA sample of the uv rect (for blank/placeholder/hash analysis). */
  sample(uv: UvRect): Uint8Array {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.probeFbo);
    gl.viewport(0, 0, 16, 16);
    this.setUniforms(uv, 16, 16, 4, 4);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const px = new Uint8Array(16 * 16 * 4);
    gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }
}
