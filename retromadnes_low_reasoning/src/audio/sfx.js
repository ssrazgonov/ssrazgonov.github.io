// Retro Madness — синтезированные SFX (без сэмплов и внешних файлов).
//
// Все 18 имён из контракта:
//   ui_move, ui_select, ui_back, buy, error,
//   shoot_mg, shoot_shotgun, shoot_rocket, mine_drop, explosion,
//   hit, shield_hit, countdown, go, finish, respawn, low_hp, bump.
//
// Каждый звук — короткая процедурная композиция из осцилляторов, шумовых всплесков,
// фильтров и waveshaper-драйва. Громкости подобраны так, чтобы эффекты были
// выразительными, но не перекрывали музыку; мастер-компрессор и лимитер страхуют пики.

import { clamp, makeGain, makeOsc, makeFilter, makeShaper, pulseGain } from './dsp.js';

export const SFX_NAMES = Object.freeze([
  'ui_move', 'ui_select', 'ui_back', 'buy', 'error',
  'shoot_mg', 'shoot_shotgun', 'shoot_rocket', 'mine_drop', 'explosion',
  'hit', 'shield_hit', 'countdown', 'go', 'finish', 'respawn', 'low_hp', 'bump',
]);

// Вспомогательные примитивы, замкнутые на конкретный вызов (kit, выход, время, питч).
function makeVoiceHelpers(kit, out, t0, pitch) {
  const ctx = kit.ctx;

  // Тон с опциональным свипом частоты, фильтром, драйвом и огибающей.
  function tone({ at = 0, type = 'sine', freq, to = null, dur = 0.1, peak = 0.25, attack = 0.004, hold = 0, filterType = null, filterFreq = 0, filterQ = 0.7, drive = null, detune = 0, sweepTime = null }) {
    const when = t0 + at;
    const f = Math.max(16, freq * pitch);
    const osc = makeOsc(ctx, type, f, detune);
    if (to != null) {
      osc.frequency.setValueAtTime(f, when);
      osc.frequency.exponentialRampToValueAtTime(Math.max(16, to * pitch), when + (sweepTime ?? Math.max(0.02, dur + hold)));
    }
    let node = osc;
    if (filterType) {
      const flt = makeFilter(ctx, filterType, filterFreq, filterQ);
      node.connect(flt);
      node = flt;
    }
    if (drive) {
      const sh = makeShaper(ctx, kit.driveCurve(drive), 'none');
      node.connect(sh);
      node = sh;
    }
    const env = pulseGain(ctx, when, peak, attack, dur, hold);
    node.connect(env.gain);
    env.gain.connect(out);
    osc.start(when);
    osc.stop(env.stopAt);
    return osc;
  }

  // Шумовой всплеск с фильтром (и опциональным свипом).
  function noise({ at = 0, dur = 0.12, peak = 0.3, attack = 0.002, hold = 0, filterType = 'highpass', filterFreq = 1200, filterTo = null, filterQ = 0.7, rate = null, sweepTime = null, drive = null }) {
    const when = t0 + at;
    const src = kit.noiseSource();
    if (rate != null) src.playbackRate.value = rate;
    let node = src;
    if (filterType) {
      const flt = makeFilter(ctx, filterType, filterFreq, filterQ);
      if (filterTo != null) {
        flt.frequency.setValueAtTime(filterFreq, when);
        flt.frequency.exponentialRampToValueAtTime(Math.max(20, filterTo), when + (sweepTime ?? Math.max(0.02, dur + hold)));
      }
      node.connect(flt);
      node = flt;
    }
    if (drive) {
      const sh = makeShaper(ctx, kit.driveCurve(drive), 'none');
      node.connect(sh);
      node = sh;
    }
    const env = pulseGain(ctx, when, peak, attack, dur, hold);
    node.connect(env.gain);
    env.gain.connect(out);
    src.start(when, kit.noiseOffset());
    src.stop(env.stopAt);
    return src;
  }

  return { tone, noise, ctx, kit, out, t0, pitch };
}

const SFX_FUNCS = {
  // Курсор по меню: мягкий короткий «тик».
  ui_move(h) {
    h.tone({ type: 'triangle', freq: 780, to: 880, dur: 0.032, peak: 0.14, attack: 0.002 });
    h.tone({ type: 'sine', freq: 1560, to: 1650, dur: 0.022, peak: 0.05, attack: 0.001 });
  },

  // Подтверждение выбора: восходящие две ноты, аркадный акцент.
  ui_select(h) {
    h.tone({ type: 'triangle', freq: 880, dur: 0.05, peak: 0.16, attack: 0.003, filterType: 'lowpass', filterFreq: 4200 });
    h.tone({ type: 'triangle', freq: 1318.51, at: 0.055, dur: 0.085, peak: 0.14, attack: 0.003, filterType: 'lowpass', filterFreq: 5200 });
    h.noise({ at: 0.05, dur: 0.06, peak: 0.035, filterType: 'highpass', filterFreq: 5200 });
  },

  // Назад/отмена: нисходящие две ноты, мягче.
  ui_back(h) {
    h.tone({ type: 'triangle', freq: 659.25, dur: 0.05, peak: 0.14, attack: 0.003, filterType: 'lowpass', filterFreq: 3000 });
    h.tone({ type: 'triangle', freq: 440, at: 0.055, dur: 0.09, peak: 0.12, attack: 0.003, filterType: 'lowpass', filterFreq: 2400 });
  },

  // Покупка: звонкий «кассовый» аккорд + низкий толчок.
  buy(h) {
    const notes = [[1046.5, 0, 0.2], [1318.51, 0.05, 0.18], [1567.98, 0.1, 0.22], [2093, 0.16, 0.24]];
    for (const [f, off, peak] of notes) {
      h.tone({ type: 'sine', freq: f, at: off, dur: 0.28, peak, attack: 0.004 });
      h.tone({ type: 'sine', freq: f * 2, at: off, dur: 0.12, peak: peak * 0.28, attack: 0.003 });
    }
    h.noise({ at: 0.08, dur: 0.32, peak: 0.07, attack: 0.02, filterType: 'highpass', filterFreq: 6500 });
    h.tone({ type: 'sine', freq: 150, to: 70, dur: 0.12, peak: 0.3, attack: 0.003, drive: 'kick' });
  },

  // Ошибка/недостаточно денег: низкий диссонирующий зуммер в две пульсации.
  error(h) {
    for (const off of [0, 0.14]) {
      h.tone({ type: 'square', freq: 110, to: 104, at: off, dur: 0.1, peak: 0.3, attack: 0.004, filterType: 'lowpass', filterFreq: 780, filterQ: 1.2 });
      h.tone({ type: 'square', freq: 116.5, to: 110, at: off, dur: 0.1, peak: 0.22, attack: 0.004, filterType: 'lowpass', filterFreq: 900, filterQ: 1.2 });
      h.noise({ at: off, dur: 0.08, peak: 0.06, filterType: 'lowpass', filterFreq: 500 });
    }
  },

  // Пулемёт: короткий сухой хлопок + низкий толчок (рассчитан на частые очереди).
  shoot_mg(h) {
    h.noise({ dur: 0.05, peak: 0.36, attack: 0.001, filterType: 'lowpass', filterFreq: 2200, rate: 1.12 });
    h.noise({ dur: 0.022, peak: 0.17, attack: 0.001, filterType: 'highpass', filterFreq: 3200 });
    h.tone({ type: 'sine', freq: 210, to: 62, dur: 0.075, peak: 0.3, attack: 0.0015, drive: 'kick' });
  },

  // Дробовик: плотный «бум» с низом и коротким хвостом.
  shoot_shotgun(h) {
    h.noise({ dur: 0.22, peak: 0.62, attack: 0.002, filterType: 'lowpass', filterFreq: 1500, filterTo: 400, sweepTime: 0.2, drive: 'rhythm' });
    h.noise({ dur: 0.1, peak: 0.16, attack: 0.001, filterType: 'highpass', filterFreq: 2600 });
    h.tone({ type: 'sine', freq: 155, to: 38, dur: 0.28, peak: 0.62, attack: 0.002, drive: 'kick' });
    h.tone({ type: 'triangle', freq: 300, to: 80, dur: 0.12, peak: 0.18, attack: 0.002 });
  },

  // Ракета: свистящий запуск с разгоном фильтра и тона.
  shoot_rocket(h) {
    h.noise({ dur: 0.38, peak: 0.72, attack: 0.04, filterType: 'bandpass', filterFreq: 320, filterTo: 2800, sweepTime: 0.36, filterQ: 0.9 });
    h.tone({ type: 'sawtooth', freq: 105, to: 340, dur: 0.36, peak: 0.28, attack: 0.03, filterType: 'lowpass', filterFreq: 1300, sweepTime: 0.36 });
    h.noise({ at: 0.32, dur: 0.14, peak: 0.24, attack: 0.005, filterType: 'highpass', filterFreq: 3000 });
  },

  // Сброс мины: металлический лязг + глухой удар.
  mine_drop(h) {
    h.noise({ dur: 0.03, peak: 0.22, attack: 0.001, filterType: 'bandpass', filterFreq: 2800, filterQ: 1.2 });
    const partials = [[720, 0.22, 0.2], [1130, 0.16, 0.16], [1560, 0.1, 0.12], [2420, 0.06, 0.08]];
    for (const [f, peak, dur] of partials) h.tone({ type: 'sine', freq: f, dur, peak, attack: 0.002 });
    h.tone({ type: 'sine', freq: 120, to: 52, dur: 0.16, peak: 0.34, attack: 0.003, drive: 'kick' });
  },

  // Взрыв: низкий саб, широкополосный шум, треск и рокочущий хвост.
  explosion(h) {
    h.tone({ type: 'sine', freq: 96, to: 30, dur: 0.5, peak: 0.8, attack: 0.004, hold: 0.01, drive: 'kick' });
    h.noise({ dur: 0.75, peak: 0.62, attack: 0.004, filterType: 'lowpass', filterFreq: 1400, filterTo: 220, sweepTime: 0.7, drive: 'lead' });
    h.noise({ at: 0.015, dur: 0.3, peak: 0.3, attack: 0.002, filterType: 'bandpass', filterFreq: 900, filterQ: 0.6 });
    h.noise({ at: 0.005, dur: 0.09, peak: 0.3, attack: 0.001, filterType: 'highpass', filterFreq: 2400 });
    h.tone({ type: 'sine', freq: 72, to: 28, at: 0.13, dur: 0.45, peak: 0.34, attack: 0.02 });
  },

  // Попадание по броне: металлический щелчок и короткий удар.
  hit(h) {
    h.noise({ dur: 0.04, peak: 0.32, attack: 0.001, filterType: 'bandpass', filterFreq: 2400, filterQ: 1.1 });
    h.tone({ type: 'sine', freq: 220, to: 78, dur: 0.09, peak: 0.36, attack: 0.002 });
    h.tone({ type: 'square', freq: 430, to: 210, dur: 0.035, peak: 0.12, attack: 0.001, filterType: 'lowpass', filterFreq: 1600 });
  },

  // Щит: энергетический «ззап» — биения двух тонов + шипящий шум.
  shield_hit(h) {
    h.tone({ type: 'sine', freq: 640, to: 480, dur: 0.24, peak: 0.22, attack: 0.006 });
    h.tone({ type: 'sine', freq: 960, to: 720, dur: 0.2, peak: 0.13, attack: 0.006 });
    h.tone({ type: 'triangle', freq: 1740, to: 880, dur: 0.16, peak: 0.1, attack: 0.004 });
    h.noise({ dur: 0.18, peak: 0.16, attack: 0.004, filterType: 'highpass', filterFreq: 2800 });
    h.noise({ at: 0.02, dur: 0.22, peak: 0.08, attack: 0.02, filterType: 'bandpass', filterFreq: 3200, filterQ: 2, filterTo: 1500, sweepTime: 0.2 });
  },

  // Отсчёт: короткий собранный бип.
  countdown(h) {
    h.tone({ type: 'square', freq: 660, dur: 0.09, peak: 0.26, attack: 0.003, hold: 0.045, filterType: 'lowpass', filterFreq: 2800 });
    h.tone({ type: 'sine', freq: 1320, dur: 0.08, peak: 0.12, attack: 0.003, hold: 0.03 });
  },

  // Старт: яркий продолжительный аккорд с восходящим подводом.
  go(h) {
    h.tone({ type: 'square', freq: 990, dur: 0.16, peak: 0.28, attack: 0.003, hold: 0.09, filterType: 'lowpass', filterFreq: 3800 });
    h.tone({ type: 'square', freq: 1320, at: 0.01, dur: 0.15, peak: 0.2, attack: 0.003, hold: 0.08, filterType: 'lowpass', filterFreq: 4200 });
    h.tone({ type: 'sawtooth', freq: 495, to: 990, dur: 0.12, peak: 0.14, attack: 0.004, filterType: 'lowpass', filterFreq: 2200, sweepTime: 0.11 });
    h.noise({ dur: 0.3, peak: 0.06, attack: 0.01, filterType: 'highpass', filterFreq: 5200 });
  },

  // Финиш: победная рок-фанфара (восходящее арпеджио с драйвом и тарелкой).
  finish(h) {
    const notes = [[659.25, 0, 0.14, 0.18], [987.77, 0.11, 0.14, 0.18], [1318.51, 0.22, 0.16, 0.2], [1661.22, 0.36, 0.5, 0.24]];
    for (const [f, off, dur, peak] of notes) {
      h.tone({ type: 'sawtooth', freq: f, at: off, dur, peak, attack: 0.008, hold: Math.max(0, dur * 0.5), filterType: 'lowpass', filterFreq: 3200, drive: 'lead' });
      h.tone({ type: 'triangle', freq: f * 2, at: off, dur: dur * 0.7, peak: peak * 0.3, attack: 0.006 });
    }
    h.tone({ type: 'sawtooth', freq: 329.63, at: 0.36, dur: 0.55, peak: 0.18, attack: 0.01, hold: 0.25, filterType: 'lowpass', filterFreq: 1200, drive: 'lead' });
    h.noise({ at: 0.36, dur: 0.7, peak: 0.1, attack: 0.01, filterType: 'highpass', filterFreq: 4500 });
  },

  // Возрождение: восходящий «материализующий» свист и искры.
  respawn(h) {
    h.noise({ dur: 0.4, peak: 0.34, attack: 0.08, filterType: 'bandpass', filterFreq: 280, filterTo: 3000, sweepTime: 0.38, filterQ: 0.8 });
    h.tone({ type: 'sine', freq: 220, to: 880, dur: 0.35, peak: 0.22, attack: 0.06, sweepTime: 0.34 });
    for (const [f, off, p] of [[880, 0.16, 0.2], [1174.66, 0.25, 0.19], [1567.98, 0.34, 0.22]]) {
      h.tone({ type: 'triangle', freq: f, at: off, dur: 0.22, peak: p, attack: 0.006 });
      h.tone({ type: 'sine', freq: f * 2, at: off, dur: 0.15, peak: p * 0.3, attack: 0.004 });
    }
  },

  // Мало здоровья: две тревожные пульсации с низким «сердцебиением».
  low_hp(h) {
    for (const off of [0, 0.14]) {
      h.tone({ type: 'square', freq: 880, at: off, dur: 0.07, peak: 0.22, attack: 0.003, hold: 0.035, filterType: 'lowpass', filterFreq: 3200 });
      h.tone({ type: 'sine', freq: 92, to: 58, at: off, dur: 0.11, peak: 0.3, attack: 0.004 });
    }
  },

  // Толчок/таран: низкий глухой удар с коротким шумом.
  bump(h) {
    h.tone({ type: 'sine', freq: 112, to: 42, dur: 0.16, peak: 0.52, attack: 0.003, drive: 'kick' });
    h.noise({ dur: 0.08, peak: 0.24, attack: 0.002, filterType: 'lowpass', filterFreq: 700 });
    h.noise({ at: 0.002, dur: 0.03, peak: 0.1, attack: 0.001, filterType: 'bandpass', filterFreq: 900, filterQ: 1 });
  },
};

/**
 * Проигрывает SFX в шину dest.
 * @param {object} kit SynthKit
 * @param {string} name одно из SFX_NAMES
 * @param {AudioNode} dest шина (SFX-бус)
 * @param {number|null} when время старта (по умолчанию currentTime + 4 мс)
 * @param {{volume?:number, pan?:number, pitch?:number, rate?:number}} [opts]
 * @returns {boolean} false, если имя неизвестно
 */
export function playSfx(kit, name, dest, when = null, opts = {}) {
  const fn = SFX_FUNCS[name];
  if (!fn) return false;
  const ctx = kit.ctx;
  const t0 = when == null ? ctx.currentTime + 0.004 : when;
  const volume = clamp(Number.isFinite(opts.volume) ? opts.volume : 1, 0, 4);
  const pan = clamp(Number.isFinite(opts.pan) ? opts.pan : 0, -1, 1);
  const rawPitch = Number.isFinite(opts.pitch) ? opts.pitch : Number.isFinite(opts.rate) ? opts.rate : 1;
  const pitch = clamp(rawPitch, 0.5, 2);
  const out = makeGain(ctx, volume);
  if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    out.connect(p);
    p.connect(dest);
  } else {
    out.connect(dest);
  }
  const helpers = makeVoiceHelpers(kit, out, t0, pitch);
  fn(helpers);
  return true;
}

export function hasSfx(name) {
  return Object.prototype.hasOwnProperty.call(SFX_FUNCS, name);
}
