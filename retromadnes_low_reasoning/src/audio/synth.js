// Retro Madness — рок/метал-синтезатор на WebAudio.
//
// Инструменты:
//   27 Clean Guitar     — чистый электро-гитарный арпеджио-тембр (triangle+saw, мягкий фильтр, хорус);
//   29 Lead Guitar      — овердрайв-соло (две расстроенные пилы → waveshaper → кабинетный фильтр, вибрато, дилей);
//   30 Rhythm Guitar    — дисторшн-ритм (пилы+квадрат → жёсткий waveshaper → lowpass; короткие ноты = palm-mute);
//   33 Finger Bass      — тёплый пальцевый бас (saw+triangle+sub sine → мягкий драйв);
//   34 Pick Bass        — агрессивный медиаторный бас (saw+square+sub → драйв, ярче атака);
//   48 Strings          — струнный пэд (три пилы, медленная атака, хорус+реверб);
//   53 Choir            — хор/«voice oohs» (пилы+треугольник, формантный пик, хорус+реверб);
//   Drums (канал 9)     — kick/snare/hats/toms/crash/ride/... полностью синтезированные.
//
// Каждая нота — отдельный голос с ADSR-огибающей; функция возвращает список источников,
// чтобы движок мог мгновенно остановить голоса при паузе/стопе/смене трека.

import {
  clamp, midiToFreq, velocityGain, noteEnvelope, pulseGain,
  makeOsc, makeGain, makeFilter, makeShaper, chain,
} from './dsp.js';

export const DRUM_KEY = -1;

// Микс инструментов: trim — громкость шины, pan — панорама (-1..1),
// reverb/delay/chorus/haas — уровни посылов (0..1).
export const INSTRUMENT_MIX = Object.freeze({
  [DRUM_KEY]: { trim: 0.84, pan: 0, reverb: 0.14 },
  27: { trim: 1.1, pan: -0.34, reverb: 0.42, chorus: 0.5 },
  29: { trim: 1.0, pan: 0.2, reverb: 0.34, delay: 0.42 },
  30: { trim: 0.98, pan: -0.22, reverb: 0.16, haas: 0.34 },
  33: { trim: 0.84, pan: 0, reverb: 0.02 },
  34: { trim: 0.82, pan: 0, reverb: 0.02 },
  48: { trim: 1.1, pan: 0.26, reverb: 0.55, chorus: 0.42 },
  53: { trim: 1.15, pan: -0.14, reverb: 0.56, chorus: 0.42 },
});

export function getInstrumentMix(program) {
  if (program === DRUM_KEY || program === -1) return INSTRUMENT_MIX[DRUM_KEY];
  return INSTRUMENT_MIX[program] || { trim: 0.85, pan: 0, reverb: 0.2 };
}

// ---------------------------------------------------------------------------
// Гитары / бас / пэды
// ---------------------------------------------------------------------------

function scheduleClean(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.25);
  const saw = makeOsc(ctx, 'sawtooth', freq, 5);
  const tri = makeOsc(ctx, 'triangle', freq, -4);
  const pre = makeGain(ctx, 0.42);
  const hp = makeFilter(ctx, 'highpass', 115, 0.7);
  const lp = makeFilter(ctx, 'lowpass', 2800, 0.9);
  const bright = clamp(duration, 0.1, 0.32);
  lp.frequency.setValueAtTime(3400 + 500 * vel, when);
  lp.frequency.exponentialRampToValueAtTime(1900 + 800 * vel, when + bright);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.37 * vel, attack: 0.012, decay: 0.17, sustain: 0.62, release: 0.16,
  });
  chain(saw, pre);
  chain(tri, pre);
  chain(pre, hp, lp, env.gain, dest);
  saw.start(when); tri.start(when);
  saw.stop(env.stopAt); tri.stop(env.stopAt);
  return [saw, tri];
}

function scheduleLead(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.3);
  const short = duration < 0.13;
  const sawA = makeOsc(ctx, 'sawtooth', freq, -7);
  const sawB = makeOsc(ctx, 'sawtooth', freq, 7);
  const pre = makeGain(ctx, 0.46);
  const shaper = makeShaper(ctx, kit.driveCurve('lead'), '2x');
  const hp = makeFilter(ctx, 'highpass', 170, 0.7);
  const lp = makeFilter(ctx, 'lowpass', short ? 3000 : 4200, 1.0);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.42 * vel,
    attack: short ? 0.004 : 0.009,
    decay: short ? 0.06 : 0.16,
    sustain: 0.78,
    release: short ? 0.05 : 0.09,
  });
  chain(sawA, pre);
  chain(sawB, pre);
  chain(pre, shaper, hp, lp, env.gain, dest);
  const sources = [sawA, sawB];
  let lfo = null;
  let lfoDepth = null;
  if (duration >= 0.3) {
    // Лёгкое вибрато на длинных нотах — «поёт» как соло-гитара.
    lfo = makeOsc(ctx, 'sine', 5.2, 0);
    lfoDepth = makeGain(ctx, 7);
    lfo.connect(lfoDepth);
    lfoDepth.connect(sawA.detune);
    lfoDepth.connect(sawB.detune);
    lfo.start(when);
    sources.push(lfo);
  }
  const stopAt = env.stopAt;
  sawA.start(when); sawB.start(when);
  sawA.stop(stopAt); sawB.stop(stopAt);
  if (lfo) lfo.stop(stopAt);
  return sources;
}

function scheduleRhythm(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.3);
  const chug = duration <= 0.145;
  const sawA = makeOsc(ctx, 'sawtooth', freq, -6);
  const sawB = makeOsc(ctx, 'sawtooth', freq, 7);
  const sq = makeOsc(ctx, 'square', freq, 0);
  const pre = makeGain(ctx, 0.34);
  const shaper = makeShaper(ctx, kit.driveCurve('rhythm'), '2x');
  const hp = makeFilter(ctx, 'highpass', 120, 0.7);
  const lp = makeFilter(ctx, 'lowpass', chug ? 2400 : 4300, 0.95);
  if (chug) {
    lp.frequency.setValueAtTime(3100, when);
    lp.frequency.exponentialRampToValueAtTime(1800, when + Math.max(0.04, duration));
  }
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.42 * vel,
    attack: chug ? 0.0025 : 0.004,
    decay: chug ? 0.07 : 0.18,
    sustain: chug ? 0.6 : 0.76,
    release: chug ? 0.035 : 0.07,
  });
  chain(sawA, pre);
  chain(sawB, pre);
  chain(sq, pre);
  chain(pre, shaper, hp, lp, env.gain, dest);
  sawA.start(when); sawB.start(when); sq.start(when);
  sawA.stop(env.stopAt); sawB.stop(env.stopAt); sq.stop(env.stopAt);
  return [sawA, sawB, sq];
}

function scheduleFingerBass(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.25);
  const saw = makeOsc(ctx, 'sawtooth', freq, 0);
  const tri = makeOsc(ctx, 'triangle', freq, 3);
  const pre = makeGain(ctx, 0.44);
  const shaper = makeShaper(ctx, kit.driveCurve('finger'), 'none');
  const lp = makeFilter(ctx, 'lowpass', 640, 1.1);
  const hp = makeFilter(ctx, 'highpass', 45, 0.7);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.44 * vel, attack: 0.007, decay: 0.2, sustain: 0.74, release: 0.06,
  });
  chain(saw, pre); chain(tri, pre);
  chain(pre, shaper, hp, lp, env.gain, dest);
  saw.start(when); tri.start(when);
  saw.stop(env.stopAt); tri.stop(env.stopAt);
  return [saw, tri];
}

function schedulePickBass(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.25);
  const saw = makeOsc(ctx, 'sawtooth', freq, -3);
  const sq = makeOsc(ctx, 'square', freq, 4);
  const pre = makeGain(ctx, 0.4);
  const shaper = makeShaper(ctx, kit.driveCurve('pick'), 'none');
  const lp = makeFilter(ctx, 'lowpass', 1250, 1.2);
  const hp = makeFilter(ctx, 'highpass', 42, 0.7);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.44 * vel, attack: 0.003, decay: 0.13, sustain: 0.68, release: 0.045,
  });
  chain(saw, pre); chain(sq, pre);
  chain(pre, shaper, hp, lp, env.gain, dest);
  // Короткий щелчок медиатора для разборчивости на быстрых нотах.
  const click = kit.noiseSource();
  const clickHp = makeFilter(ctx, 'highpass', 1800, 0.7);
  const clickEnv = pulseGain(ctx, when, 0.11 * vel, 0.001, 0.012);
  chain(click, clickHp, clickEnv.gain, dest);
  click.start(when, kit.noiseOffset());
  click.stop(clickEnv.stopAt);
  saw.start(when); sq.start(when);
  saw.stop(env.stopAt); sq.stop(env.stopAt);
  return [saw, sq, click];
}

function scheduleStrings(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.2);
  const a = makeOsc(ctx, 'sawtooth', freq, -8);
  const b = makeOsc(ctx, 'sawtooth', freq, 0);
  const c = makeOsc(ctx, 'sawtooth', freq, 7);
  const pre = makeGain(ctx, 0.3);
  const hp = makeFilter(ctx, 'highpass', 140, 0.7);
  const lp = makeFilter(ctx, 'lowpass', 2500, 0.8);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.33 * vel, attack: 0.16, decay: 0.25, sustain: 0.85, release: 0.32,
  });
  chain(a, pre); chain(b, pre); chain(c, pre);
  chain(pre, hp, lp, env.gain, dest);
  a.start(when); b.start(when); c.start(when);
  a.stop(env.stopAt); b.stop(env.stopAt); c.stop(env.stopAt);
  return [a, b, c];
}

function scheduleChoir(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.22);
  const a = makeOsc(ctx, 'sawtooth', freq, -7);
  const b = makeOsc(ctx, 'sawtooth', freq, 6);
  const c = makeOsc(ctx, 'triangle', freq, -3);
  const pre = makeGain(ctx, 0.32);
  const hp = makeFilter(ctx, 'highpass', 160, 0.7);
  const lp = makeFilter(ctx, 'lowpass', 2200, 0.8);
  const formant = makeFilter(ctx, 'peaking', 900, 1.1, 5.5);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.38 * vel, attack: 0.09, decay: 0.18, sustain: 0.82, release: 0.26,
  });
  chain(a, pre); chain(b, pre); chain(c, pre);
  chain(pre, hp, lp, formant, env.gain, dest);
  a.start(when); b.start(when); c.start(when);
  a.stop(env.stopAt); b.stop(env.stopAt); c.stop(env.stopAt);
  return [a, b, c];
}

function scheduleFallback(kit, dest, note, velocity, when, duration) {
  const ctx = kit.ctx;
  const freq = midiToFreq(note);
  const vel = velocityGain(velocity, 1.25);
  const a = makeOsc(ctx, 'triangle', freq, 0);
  const b = makeOsc(ctx, 'sawtooth', freq, 6);
  const pre = makeGain(ctx, 0.36);
  const lp = makeFilter(ctx, 'lowpass', 2200, 0.8);
  const env = noteEnvelope(ctx, when, duration, {
    peak: 0.3 * vel, attack: 0.01, decay: 0.16, sustain: 0.7, release: 0.12,
  });
  chain(a, pre); chain(b, pre);
  chain(pre, lp, env.gain, dest);
  a.start(when); b.start(when);
  a.stop(env.stopAt); b.stop(env.stopAt);
  return [a, b];
}

/**
 * Планирует одну мелодическую ноту.
 * @returns {AudioScheduledSourceNode[]} источники (для panic/очистки).
 */
export function scheduleProgramNote(kit, dest, program, note, velocity, when, duration) {
  switch (program) {
    case 27: return scheduleClean(kit, dest, note, velocity, when, duration);
    case 29: return scheduleLead(kit, dest, note, velocity, when, duration);
    case 30: return scheduleRhythm(kit, dest, note, velocity, when, duration);
    case 33: return scheduleFingerBass(kit, dest, note, velocity, when, duration);
    case 34: return schedulePickBass(kit, dest, note, velocity, when, duration);
    case 48: return scheduleStrings(kit, dest, note, velocity, when, duration);
    case 53: return scheduleChoir(kit, dest, note, velocity, when, duration);
    default: return scheduleFallback(kit, dest, note, velocity, when, duration);
  }
}

// ---------------------------------------------------------------------------
// Ударные
// ---------------------------------------------------------------------------

const TOM_FREQ = { 41: 68, 43: 76, 45: 86, 47: 98, 48: 110, 50: 128 };

function startNoise(kit, when, stopAt) {
  const src = kit.noiseSource();
  src.start(when, kit.noiseOffset());
  src.stop(stopAt);
  return src;
}

function scheduleKick(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const osc = makeOsc(ctx, 'sine', 160);
  osc.frequency.setValueAtTime(172, when);
  osc.frequency.exponentialRampToValueAtTime(62, when + 0.075);
  osc.frequency.exponentialRampToValueAtTime(48, when + 0.22);
  const shaper = makeShaper(ctx, kit.driveCurve('kick'), 'none');
  const env = ctx.createGain();
  const peak = 0.95 * vel;
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, when + 0.205);
  env.gain.linearRampToValueAtTime(0, when + 0.245);
  chain(osc, shaper, env, dest);
  // Щелчок для читаемости атаки в плотном миксе.
  const click = kit.noiseSource();
  const clickHp = makeFilter(ctx, 'highpass', 1900, 0.7);
  const clickEnv = pulseGain(ctx, when, 0.36 * vel, 0.001, 0.022);
  chain(click, clickHp, clickEnv.gain, dest);
  osc.start(when); osc.stop(when + 0.28);
  click.start(when, kit.noiseOffset()); click.stop(clickEnv.stopAt);
  return [osc, click];
}

function scheduleSnare(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.65);
  const sources = [];

  const n1 = kit.noiseSource();
  const bp = makeFilter(ctx, 'bandpass', 2200, 0.7);
  bp.frequency.setValueAtTime(2600, when);
  bp.frequency.exponentialRampToValueAtTime(1500, when + 0.13);
  const g1 = pulseGain(ctx, when, 0.74 * vel, 0.0015, 0.16);
  chain(n1, bp, g1.gain, dest);
  n1.start(when, kit.noiseOffset()); n1.stop(g1.stopAt);
  sources.push(n1);

  const n2 = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', 5200, 0.7);
  const g2 = pulseGain(ctx, when, 0.3 * vel, 0.001, 0.08);
  chain(n2, hp, g2.gain, dest);
  n2.start(when, kit.noiseOffset()); n2.stop(g2.stopAt);
  sources.push(n2);

  const t1 = makeOsc(ctx, 'triangle', 185, 0);
  const gt1 = pulseGain(ctx, when, 0.4 * vel, 0.002, 0.085);
  chain(t1, gt1.gain, dest);
  t1.start(when); t1.stop(gt1.stopAt);
  sources.push(t1);

  const t2 = makeOsc(ctx, 'sine', 330, 0);
  const gt2 = pulseGain(ctx, when, 0.17 * vel, 0.002, 0.055);
  chain(t2, gt2.gain, dest);
  t2.start(when); t2.stop(gt2.stopAt);
  sources.push(t2);

  return sources;
}

function scheduleHat(kit, dest, velocity, when, open) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.75);
  const n = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', open ? 6800 : 7600, 0.8);
  const env = pulseGain(ctx, when, (open ? 0.62 : 0.74) * vel, 0.001, open ? 0.3 : 0.046);
  chain(n, hp, env.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(env.stopAt);
  return [n];
}

function scheduleCrash(kit, dest, velocity, when, duration) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.65);
  const long = duration >= 0.5;
  const sources = [];
  const n1 = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', 3600, 0.7);
  const g1 = pulseGain(ctx, when, 0.68 * vel, 0.002, long ? 1.2 : 0.8);
  chain(n1, hp, g1.gain, dest);
  n1.start(when, kit.noiseOffset()); n1.stop(g1.stopAt);
  sources.push(n1);
  const n2 = kit.noiseSource();
  const bp = makeFilter(ctx, 'bandpass', 7600, 0.55);
  const g2 = pulseGain(ctx, when, 0.3 * vel, 0.002, 0.55);
  chain(n2, bp, g2.gain, dest);
  n2.start(when, kit.noiseOffset()); n2.stop(g2.stopAt);
  sources.push(n2);
  return sources;
}

function scheduleRide(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.75);
  const sources = [];
  const o1 = makeOsc(ctx, 'sine', 3420, 0);
  const g1 = pulseGain(ctx, when, 0.42 * vel, 0.001, 0.24);
  chain(o1, g1.gain, dest);
  o1.start(when); o1.stop(g1.stopAt);
  sources.push(o1);
  const o2 = makeOsc(ctx, 'sine', 5230, 0);
  const g2 = pulseGain(ctx, when, 0.26 * vel, 0.001, 0.17);
  chain(o2, g2.gain, dest);
  o2.start(when); o2.stop(g2.stopAt);
  sources.push(o2);
  const n = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', 7200, 0.8);
  const g3 = pulseGain(ctx, when, 0.3 * vel, 0.001, 0.085);
  chain(n, hp, g3.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(g3.stopAt);
  sources.push(n);
  return sources;
}

function scheduleTom(kit, dest, note, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.65);
  const base = TOM_FREQ[note] || 86;
  const osc = makeOsc(ctx, 'sine', base * 1.35);
  osc.frequency.setValueAtTime(base * 1.35, when);
  osc.frequency.exponentialRampToValueAtTime(base * 0.62, when + 0.17);
  const env = pulseGain(ctx, when, 0.9 * vel, 0.003, 0.27);
  chain(osc, env.gain, dest);
  osc.start(when); osc.stop(env.stopAt);
  const n = kit.noiseSource();
  const bp = makeFilter(ctx, 'bandpass', 1100, 0.7);
  const ng = pulseGain(ctx, when, 0.18 * vel, 0.001, 0.05);
  chain(n, bp, ng.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(ng.stopAt);
  return [osc, n];
}

function scheduleClap(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const sources = [];
  for (let i = 0; i < 3; i++) {
    const t = when + i * 0.012;
    const n = kit.noiseSource();
    const bp = makeFilter(ctx, 'bandpass', 1400, 0.9);
    const env = pulseGain(ctx, t, 0.32 * vel, 0.001, i === 2 ? 0.15 : 0.028);
    chain(n, bp, env.gain, dest);
    n.start(t, kit.noiseOffset()); n.stop(env.stopAt);
    sources.push(n);
  }
  return sources;
}

function scheduleSideStick(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const n = kit.noiseSource();
  const bp = makeFilter(ctx, 'bandpass', 2300, 1.3);
  const env = pulseGain(ctx, when, 0.5 * vel, 0.001, 0.028);
  chain(n, bp, env.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(env.stopAt);
  const o = makeOsc(ctx, 'sine', 1650, 0);
  const g = pulseGain(ctx, when, 0.18 * vel, 0.001, 0.022);
  chain(o, g.gain, dest);
  o.start(when); o.stop(g.stopAt);
  return [n, o];
}

function scheduleTambourine(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const n = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', 6400, 0.8);
  const env = pulseGain(ctx, when, 0.3 * vel, 0.002, 0.14);
  chain(n, hp, env.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(env.stopAt);
  return [n];
}

function scheduleCowbell(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const a = makeOsc(ctx, 'square', 540, 0);
  const b = makeOsc(ctx, 'square', 800, 0);
  const bp = makeFilter(ctx, 'bandpass', 820, 1.1);
  const env = pulseGain(ctx, when, 0.36 * vel, 0.002, 0.19);
  chain(a, bp); chain(b, bp); chain(bp, env.gain, dest);
  a.start(when); b.start(when);
  a.stop(env.stopAt); b.stop(env.stopAt);
  return [a, b];
}

function scheduleGenericDrum(kit, dest, velocity, when) {
  const ctx = kit.ctx;
  const vel = velocityGain(velocity, 1.7);
  const n = kit.noiseSource();
  const hp = makeFilter(ctx, 'highpass', 2500, 0.7);
  const env = pulseGain(ctx, when, 0.34 * vel, 0.001, 0.055);
  chain(n, hp, env.gain, dest);
  n.start(when, kit.noiseOffset()); n.stop(env.stopAt);
  return [n];
}

/**
 * Планирует ударный звук по GM-ноте.
 * @returns {AudioScheduledSourceNode[]}
 */
export function scheduleDrumNote(kit, dest, note, velocity, when, duration = 0.2) {
  switch (note) {
    case 35:
    case 36: return scheduleKick(kit, dest, velocity, when);
    case 38:
    case 40: return scheduleSnare(kit, dest, velocity, when);
    case 39: return scheduleClap(kit, dest, velocity, when);
    case 42:
    case 44: return scheduleHat(kit, dest, velocity, when, false);
    case 46: return scheduleHat(kit, dest, velocity, when, true);
    case 49:
    case 57: return scheduleCrash(kit, dest, velocity, when, duration);
    case 51:
    case 59: return scheduleRide(kit, dest, velocity, when);
    case 41:
    case 43:
    case 45:
    case 47:
    case 48:
    case 50: return scheduleTom(kit, dest, note, velocity, when);
    case 37: return scheduleSideStick(kit, dest, velocity, when);
    case 54: return scheduleTambourine(kit, dest, velocity, when);
    case 56: return scheduleCowbell(kit, dest, velocity, when);
    default: return scheduleGenericDrum(kit, dest, velocity, when);
  }
}
