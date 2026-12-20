// PS1-рендерер Retro Madness: WebGL2, 426×240, ортографическая изометрия для трассы
// и перспективная камера для гаража. Фишки эпохи: привязка вершин к пикселям,
// аффинное текстурирование, nearest-фильтрация, 15-битный цвет с дизерингом,
// плоские низкополигональные модели и тёплый туман.

import { ISO } from '../game/track.js';
import { CARS } from '../data.js';
import {
  mat4Identity, mat4Multiply, mat4Perspective, mat4Ortho, mat4LookAt,
  mat4CarTransform, mat4ShadowTransform,
} from './math.js';

// Внутренний буфер 3D: 640×360 (высокое разрешение эпохи PS1 / референса).
// UI рисуется отдельно в векторных координатах 426×240 и остаётся чётким.
const W = 640;
const H = 360;

const VERT_SRC = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in float aLight;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform vec2 uResolution;
uniform float uSnap;
uniform vec3 uCamPos;
uniform vec3 uCamForward;

out vec2 vUvW;
out float vW;
out vec3 vNormal;
out float vLight;
out float vFogDepth;

void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vec4 clip = uViewProj * world;
  if (uSnap > 0.5 && clip.w > 0.0001) {
    vec2 ndc = clip.xy / clip.w;
    vec2 px = (ndc * 0.5 + 0.5) * uResolution;
    px = floor(px) + 0.5;
    ndc = (px / uResolution) * 2.0 - 1.0;
    clip.xy = ndc * clip.w;
  }
  gl_Position = clip;

  // PS1 affine mapping: multiply UV by w and divide by interpolated w in fragment.
  vec2 uv = vec2(aUv.x, 1.0 - aUv.y);
  vUvW = uv * clip.w;
  vW = clip.w;
  vNormal = mat3(uModel) * aNormal;
  vLight = aLight;
  vFogDepth = dot(world.xyz - uCamPos, uCamForward);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUvW;
in float vW;
in vec3 vNormal;
in float vLight;
in float vFogDepth;

uniform sampler2D uTex;
uniform int uMode;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uOpacity;
uniform float uDither;

out vec4 outColor;

float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int v;
  if (y == 0) v = (x == 0) ? 0 : (x == 1) ? 8 : (x == 2) ? 2 : 10;
  else if (y == 1) v = (x == 0) ? 12 : (x == 1) ? 4 : (x == 2) ? 14 : 6;
  else if (y == 2) v = (x == 0) ? 3 : (x == 1) ? 11 : (x == 2) ? 1 : 9;
  else v = (x == 0) ? 15 : (x == 1) ? 7 : (x == 2) ? 13 : 5;
  return float(v) / 16.0;
}

void main() {
  vec2 uv = vUvW / max(vW, 0.000001);
  vec4 tex = texture(uTex, uv);

  if (uMode == 3) {
    // мягкая тень-пятно под машиной
    outColor = vec4(0.022, 0.012, 0.028, tex.a * uOpacity);
    return;
  }

  vec3 n = normalize(vNormal);
  vec3 rgb = tex.rgb;
  vec3 shade;
  float fog = 0.0;

  if (uMode == 0) {
    // Гараж: запечённый в вершинах свет, лёгкая тёплая подсветка.
    float l = sqrt(clamp(vLight, 0.0, 2.2));
    shade = vec3(1.05, 0.94, 0.86) * l;
    shade *= 0.95 + 0.05 * max(n.z, 0.0);
  } else if (uMode == 1) {
    // Машины: тёплый верхне-передний свет + лёгкий контровой.
    vec3 L = normalize(vec3(-0.42, -0.58, 0.70));
    float nl = max(dot(n, L), 0.0);
    float l = 0.86 + 0.40 * nl + 0.10 * abs(n.z);
    shade = vec3(1.10, 1.00, 0.90) * l;
    fog = smoothstep(uFogNear, uFogFar, vFogDepth) * 0.24;
  } else {
    // Трасса: плоские нормали + запечённый свет. Чуть приподнятая экспозиция,
    // чтобы тёмные текстуры промзоны читались на низком разрешении.
    float nl = abs(n.z) * 0.24 + n.x * 0.11 + n.y * 0.07;
    float l = 0.84 + nl;
    l *= mix(1.0, sqrt(clamp(vLight, 0.0, 2.0)), 0.65);
    shade = vec3(1.30, 1.11, 0.96) * l;
    fog = smoothstep(uFogNear, uFogFar, vFogDepth) * 0.52;
  }

  rgb *= shade;

  if (uMode == 1) {
    rgb = mix(rgb, uFlashColor, clamp(uFlash, 0.0, 1.0));
  }
  rgb = mix(rgb, uFogColor, clamp(fog, 0.0, 1.0));

  if (uDither > 0.5) {
    float b = bayer4(gl_FragCoord.xy) - 0.5;
    vec3 q = floor(rgb * 31.0 + 0.5 + b * 0.9);
    rgb = clamp(q / 31.0, 0.0, 1.0);
  }
  outColor = vec4(rgb, 1.0);
}`;

const SHADOW_QUAD = new Float32Array([
  // x, y, z, nx, ny, nz, u, v, light
  -1, -1, 0, 0, 0, 1, 0, 0, 1,
   1, -1, 0, 0, 0, 1, 1, 0, 1,
   1,  1, 0, 0, 0, 1, 1, 1, 1,
  -1, -1, 0, 0, 0, 1, 0, 0, 1,
   1,  1, 0, 0, 0, 1, 1, 1, 1,
  -1,  1, 0, 0, 0, 1, 0, 1, 1,
]);

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('Ошибка шейдера: ' + log);
  }
  return sh;
}

export class Renderer {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.assets = assets;
    this.width = W;
    this.height = H;
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
      desynchronized: false,
    });
    if (!gl) throw new Error('WebGL 2 недоступен. Обновите браузер или включите аппаратное ускорение.');
    this.gl = gl;
    this.contextLost = false;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.init();
    });
    this.init();
  }

  init() {
    const gl = this.gl;
    this.program = gl.createProgram();
    const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    gl.attachShader(this.program, vs);
    gl.attachShader(this.program, fs);
    gl.linkProgram(this.program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
      throw new Error('Ошибка линковки шейдера: ' + gl.getProgramInfoLog(this.program));
    }
    gl.useProgram(this.program);

    const U = (name) => gl.getUniformLocation(this.program, name);
    this.u = {
      viewProj: U('uViewProj'),
      model: U('uModel'),
      resolution: U('uResolution'),
      snap: U('uSnap'),
      camPos: U('uCamPos'),
      camForward: U('uCamForward'),
      tex: U('uTex'),
      mode: U('uMode'),
      flash: U('uFlash'),
      flashColor: U('uFlashColor'),
      fogColor: U('uFogColor'),
      fogNear: U('uFogNear'),
      fogFar: U('uFogFar'),
      opacity: U('uOpacity'),
      dither: U('uDither'),
    };
    gl.uniform2f(this.u.resolution, W, H);
    gl.uniform1f(this.u.snap, 1);
    gl.uniform1f(this.u.dither, 1);
    gl.uniform3f(this.u.flashColor, 1.0, 0.48, 0.14);
    gl.uniform3f(this.u.fogColor, 0.10, 0.05, 0.065);
    gl.uniform1f(this.u.fogNear, 34.0);
    gl.uniform1f(this.u.fogFar, 76.0);
    gl.uniform1f(this.u.opacity, 1.0);
    gl.uniform3f(this.u.camForward, ISO.forward[0], ISO.forward[1], ISO.forward[2]);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.clearColor(0.085, 0.042, 0.062, 1.0);

    this.textures = new Map();
    for (const [name, image] of Object.entries(this.assets.textures)) {
      this.textures.set(name, this.uploadTexture(image, {
        min: gl.NEAREST_MIPMAP_NEAREST,
        mag: gl.NEAREST,
        mip: true,
        wrap: 'repeat',
      }));
    }
    this.blobTexture = this.makeBlobTexture();
    this.models = new Map();
    for (const [id, model] of Object.entries(this.assets.models)) {
      this.models.set(id, this.buildModel(id, model.meta, model.buffer));
    }
    this.buildShadowVAO();
    this.identity = mat4Identity();
    this.tmpView = new Float32Array(16);
    this.tmpProj = new Float32Array(16);
    this.tmpViewProj = new Float32Array(16);
    this.tmpModel = new Float32Array(16);
    this.tmpShadow = new Float32Array(16);
    this.carInfo = CARS.map((car) => {
      const model = this.models.get(car.model);
      if (!model) throw new Error('Не найдена модель машины ' + car.model);
      const [lo, hi] = model.meta.bounds;
      const scale = Math.min(1.13, 5.3 / (hi[1] - lo[1]));
      return {
        model,
        scale,
        bounds: model.meta.bounds,
        cx: (lo[0] + hi[0]) / 2,
        cy: (lo[1] + hi[1]) / 2,
        cz: lo[2],
        width: hi[0] - lo[0],
        length: hi[1] - lo[1],
        height: hi[2] - lo[2],
      };
    });
    this.garageModel = this.models.get('garage');
    this.trackModel = this.models.get('track');
    if (!this.garageModel || !this.trackModel) throw new Error('Не загружены модели гаража или трассы');
  }

  uploadTexture(image, { min, mag, mip = false, wrap = 'clamp' } = {}) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag || gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min || (mip ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  makeBlobTexture() {
    const gl = this.gl;
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x + 0.5) / size * 2 - 1;
        const dy = (y + 0.5) / size * 2 - 1;
        const d = Math.hypot(dx, dy);
        let a = Math.max(0, 1 - d);
        a = a * a * (3 - 2 * a);
        const i = (y * size + x) * 4;
        data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
        data[i + 3] = Math.round(a * 255);
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  buildModel(id, meta, buffer) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, buffer, gl.STATIC_DRAW);
    const stride = 36;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    const draws = (meta.groups || []).map((g) => {
      const tex = this.textures.get(g.texture);
      if (!tex) throw new Error(`Модель ${id}: нет текстуры ${g.texture}`);
      return { texture: tex, offset: g.offset, count: g.count, material: g.material, textureName: g.texture };
    });
    return { id, meta, vao, vbo, draws };
  }

  buildShadowVAO() {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, SHADOW_QUAD, gl.STATIC_DRAW);
    const stride = 36;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.shadowVAO = vao;
  }

  setCommon(viewProj, camPos, { dither = 1 } = {}) {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.u.viewProj, false, viewProj);
    gl.uniform3f(this.u.camPos, camPos[0], camPos[1], camPos[2]);
    gl.uniform3f(this.u.camForward, ISO.forward[0], ISO.forward[1], ISO.forward[2]);
    gl.uniform1f(this.u.dither, dither);
  }

  drawModel(model, matrix, mode, flash = 0, opacity = 1) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.u.model, false, matrix);
    gl.uniform1i(this.u.mode, mode);
    gl.uniform1f(this.u.flash, flash);
    gl.uniform1f(this.u.opacity, opacity);
    gl.bindVertexArray(model.vao);
    for (const d of model.draws) {
      if (!d.count) continue;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, d.texture);
      gl.uniform1i(this.u.tex, 0);
      gl.drawArrays(gl.TRIANGLES, d.offset, d.count);
    }
    gl.bindVertexArray(null);
  }

  drawShadow(matrix, opacity = 0.62) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.u.model, false, matrix);
    gl.uniform1i(this.u.mode, 3);
    gl.uniform1f(this.u.flash, 0);
    gl.uniform1f(this.u.opacity, opacity);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blobTexture);
    gl.uniform1i(this.u.tex, 0);
    gl.bindVertexArray(this.shadowVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  ensureViewport() {
    const gl = this.gl;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
  }

  renderRace({ trackPath, racers, target, time = 0 }) {
    if (this.contextLost) return;
    const gl = this.gl;
    this.ensureViewport();
    gl.clearColor(0.10, 0.05, 0.065, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Камера: фиксированный изометрический ракурс, цель следует за игроком.
    const tx = target[0];
    const ty = target[1];
    const eye = [tx + ISO.offset[0], ty + ISO.offset[1], ISO.offset[2]];
    const center = [tx, ty, 0];
    mat4LookAt(eye, center, [0, 0, 1], this.tmpView);
    const halfW = ISO.halfW / ISO.zoom;
    const halfH = ISO.halfH / ISO.zoom;
    mat4Ortho(-halfW, halfW, -halfH, halfH, 0.5, 120, this.tmpProj);
    mat4Multiply(this.tmpProj, this.tmpView, this.tmpViewProj);
    this.setCommon(this.tmpViewProj, eye);

    // Трасса.
    this.drawModel(this.trackModel, this.identity, 2, 0);

    // Тени под машинами.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const visible = [];
    for (const r of racers) {
      if (r.dead > 0) continue;
      const info = this.carInfo[r.carIndex];
      if (!info) continue;
      const [wx, wy] = trackPath.loc(r.d, r.x);
      const yaw = trackPath.heading(r.d) + Math.PI / 2 - r.vx * 0.018;
      visible.push({ r, info, wx, wy, yaw });
      mat4ShadowTransform(wx, wy, 0.045, yaw, info.width * info.scale * 0.68, info.length * info.scale * 0.64, this.tmpShadow);
      this.drawShadow(this.tmpShadow, 0.66);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Машины.
    for (const { r, info, wx, wy, yaw } of visible) {
      const lift = 0.065 + (r.hurt > 0 ? Math.sin(time * 70 + r.carIndex) * 0.018 : 0);
      mat4CarTransform(wx, wy, lift, yaw, info.scale, info.cx, info.cy, info.cz, this.tmpModel);
      const flash = r.hurt > 0 ? Math.min(1, r.hurt / 0.16) * 0.78 : 0;
      this.drawModel(info.model, this.tmpModel, 1, flash, 1);
    }
  }

  renderGarage({ carIndex, angle = 0.72, time = 0 }) {
    if (this.contextLost) return;
    const gl = this.gl;
    this.ensureViewport();
    gl.clearColor(0.03, 0.018, 0.028, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    const info = this.carInfo[carIndex] || this.carInfo[0];
    const scale = Math.min(1.05, 5.25 / (info.bounds[1][1] - info.bounds[0][1]));
    const h = info.height * scale;
    const a = angle;
    const rad = 4.85 + 1.65 * Math.max(0, Math.cos(a));
    const targetZ = h * 0.47;
    const eye = [rad * Math.sin(a), -rad * Math.cos(a), targetZ + 2.05];
    const center = [0, 0, targetZ];
    const ratio = W / H;
    const focal = Math.min(2.12, 2.24 * ratio, (rad * 1.12) / (h * 0.5 + 0.58));
    const fovy = 2 * Math.atan(1 / focal);
    mat4LookAt(eye, center, [0, 0, 1], this.tmpView);
    mat4Perspective(fovy, ratio, 0.12, 80, this.tmpProj);
    mat4Multiply(this.tmpProj, this.tmpView, this.tmpViewProj);
    this.setCommon(this.tmpViewProj, eye);

    // Гараж.
    this.drawModel(this.garageModel, this.identity, 0, 0);

    // Тень под машиной.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    mat4ShadowTransform(0.06, -0.2, 0.03, 0, info.width * scale * 0.70, info.length * scale * 0.64, this.tmpShadow);
    this.drawShadow(this.tmpShadow, 0.6);
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // Машина на подиуме.
    mat4CarTransform(0, 0, 0.02, 0, scale, info.cx, info.cy, info.cz, this.tmpModel);
    this.drawModel(info.model, this.tmpModel, 1, 0, 1);
  }

  // Небольшая диагностика для тестов/отладки.
  getStats() {
    const gl = this.gl;
    return {
      webgl2: !!gl,
      renderer: gl ? gl.getParameter(gl.RENDERER) : null,
      models: this.models ? [...this.models.keys()] : [],
      textures: this.textures ? this.textures.size : 0,
    };
  }
}
