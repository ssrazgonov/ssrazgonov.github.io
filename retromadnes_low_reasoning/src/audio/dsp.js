// Retro Madness — общие DSP-примитивы для синтезатора и SFX.
// Чистый WebAudio: никаких внешних библиотек, сэмплов и готовых mp3.
// Шум и импульсный отклик реверба генерируются детерминированно (seeded PRNG),
// поэтому офлайн-рендеры в тестах воспроизводимы.

export const TAU = Math.PI * 2;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function midiToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

// Скорость MIDI → громкость. 110/127 ≈ 0.83, 94 ≈ 0.67, 74 ≈ 0.48 при curve=1.35.
export function velocityGain(velocity, curve = 1.35) {
  const v = clamp((Number(velocity) || 0) / 127, 0, 1);
  return Math.pow(v, curve);
}

// Белый шум для ударных/SFX. 2 секунды, моно, детерминированный.
export function createNoiseBuffer(ctx, seconds = 2, seed = 0x51f15e) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rnd = mulberry32(seed);
  for (let i = 0; i < len; i++) data[i] = rnd() * 2 - 1;
  return buf;
}

// Импульсный отклик для ConvolverNode: короткий пред-дилей + шумовой хвост с затуханием.
// Энергия каждого канала нормируется к 1, поэтому convolver.normalize = false и
// уровень "мокрого" сигнала предсказуем (примерно равен уровню посыла).
export function createImpulseResponse(ctx, seconds = 1.9, decay = 2.5, seed = 0x5eed) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * seconds));
  const buf = ctx.createBuffer(2, len, sr);
  const rnd = mulberry32(seed);
  const preDelay = Math.floor(sr * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let lp = 0;
    let energy = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = i < preDelay ? 0 : Math.pow(1 - t, decay);
      const white = rnd() * 2 - 1;
      lp += 0.42 * (white - lp);
      const v = lp * env;
      data[i] = v;
      energy += v * v;
    }
    const norm = energy > 0 ? 1 / Math.sqrt(energy) : 1;
    for (let i = 0; i < len; i++) data[i] *= norm;
  }
  return buf;
}

// Кривые перегруза: tanh-насыщение, нормированное к ±1. Вход шейпера — [-1, 1].
export function makeDriveCurve(kind = 'rhythm') {
  const k = kind === 'rhythm' ? 4.9
    : kind === 'lead' ? 3.0
      : kind === 'pick' ? 2.8
        : kind === 'finger' ? 2.0
          : kind === 'clean' ? 1.2
            : kind === 'kick' ? 2.6
              : 2.0;
  const n = 2048;
  const curve = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

// Мягкий лимитер для мастера. До порога — линейный, выше — плавное насыщение к ±1.
// Важно: WaveShaper клэмпит вход к [-1, 1], поэтому выход НИКОГДА не превышает
// значения в крайней точке кривой (~0.933) — это аппаратная гарантия отсутствия клиппинга.
export function makeLimiterCurve(threshold = 0.72) {
  const n = 4097;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    let y;
    if (a <= threshold) y = x;
    else y = Math.sign(x) * (threshold + (1 - threshold) * Math.tanh((a - threshold) / (1 - threshold)));
    curve[i] = y;
  }
  return curve;
}

// Набор общих ресурсов синтезатора для конкретного AudioContext.
export function createSynthKit(ctx) {
  const noise = createNoiseBuffer(ctx, 2.0);
  const impulse = createImpulseResponse(ctx, 1.9, 2.5);
  const driveCurves = new Map();
  let limiterCurve = null;
  let noiseCursor = 0;
  const rnd = mulberry32(0x0badf00d);
  const offsets = [0.13, 0.71, 1.29, 0.37, 0.93, 1.61, 0.53, 1.11];

  return {
    ctx,
    noise,
    impulse,
    noiseOffset() {
      const base = offsets[noiseCursor++ % offsets.length];
      return Math.min(1.8, base + rnd() * 0.06);
    },
    noiseRate() {
      return 0.955 + rnd() * 0.09;
    },
    noiseSource() {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.playbackRate.value = this.noiseRate();
      return src;
    },
    driveCurve(kind) {
      let c = driveCurves.get(kind);
      if (!c) { c = makeDriveCurve(kind); driveCurves.set(kind, c); }
      return c;
    },
    limiterCurve() {
      if (!limiterCurve) limiterCurve = makeLimiterCurve(0.72);
      return limiterCurve;
    },
  };
}

// Быстрая огибающая для ударных и SFX: 0.0001 → peak → экспоненциальный спад → 0.
export function pulseGain(ctx, when, peak, attack = 0.002, decay = 0.2, hold = 0) {
  const g = ctx.createGain();
  const p = Math.max(0.0002, peak);
  const a = Math.max(0.0005, attack);
  const d = Math.max(0.004, decay);
  const t = when;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(p, t + a);
  if (hold > 0) g.gain.setValueAtTime(p, t + a + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + d);
  g.gain.linearRampToValueAtTime(0, t + a + hold + d + 0.012);
  return { gain: g, stopAt: t + a + hold + d + 0.05 };
}

// ADSR-огибающая для нот: атака, спад к sustain, удержание до конца ноты, release.
export function noteEnvelope(ctx, when, duration, { peak, attack = 0.008, decay = 0.12, sustain = 0.75, release = 0.08 }) {
  const g = ctx.createGain();
  const dur = Math.max(0.03, duration);
  const p = Math.max(0.0002, peak);
  const a = Math.min(Math.max(0.002, attack), dur * 0.4);
  const d = Math.min(Math.max(0.005, decay), Math.max(0.005, dur - a - 0.004));
  const sus = clamp(sustain, 0.02, 1);
  const gateEnd = when + dur;
  const susStart = when + a + d;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(p, when + a);
  g.gain.linearRampToValueAtTime(p * sus, susStart);
  if (gateEnd > susStart) g.gain.setValueAtTime(p * sus, gateEnd);
  const relStart = Math.max(gateEnd, susStart);
  const relEnd = relStart + Math.max(0.02, release);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, p * sus * 0.0008), relEnd);
  g.gain.linearRampToValueAtTime(0, relEnd + 0.012);
  return { gain: g, stopAt: relEnd + 0.06 };
}

export function chain(...nodes) {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1];
}

// Хелперы создания нод с короткой записью.
export function makeOsc(ctx, type, freq, detune = 0) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detune;
  return o;
}

export function makeGain(ctx, value = 1) {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
}

export function makeFilter(ctx, type, freq, q = 0.7, gainDb = 0) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  if (gainDb) f.gain.value = gainDb;
  return f;
}

export function makeShaper(ctx, curve, oversample = 'none') {
  const s = ctx.createWaveShaper();
  s.curve = curve;
  s.oversample = oversample;
  return s;
}

// Утилита для отладки/тестов: пиковое и RMS значения массива сэмплов.
export function measureSamples(samples) {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    sum += v * v;
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, samples.length)), clipped, samples: samples.length };
}
