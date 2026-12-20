// Retro Madness — анализ отрендеренного аудио (браузер и Node, без зависимостей).
// Используется в audio-test.html, diagnostics.mjs и браузерных тестах:
// пики/RMS/клиппинг, спектральные полосы, спектрограмма, WAV-экспорт.

export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

const SILENCE = 0.001;

/**
 * Статистика буфера (или его фрагмента).
 * @param {AudioBuffer} buffer
 * @param {{from?:number,to?:number}} [opts] секунды
 */
export function measureBuffer(buffer, opts = {}) {
  const sr = buffer.sampleRate;
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const from = clamp(Number(opts.from) || 0, 0, buffer.duration);
  const to = clamp(opts.to == null ? buffer.duration : Number(opts.to), from, buffer.duration);
  const i0 = Math.floor(from * sr);
  const i1 = Math.min(buffer.length, Math.ceil(to * sr));
  let peak = 0;
  let sum = 0;
  let dc = 0;
  let clipped = 0;
  let over90 = 0;
  let n = 0;
  let maxDelta = 0;
  let lastNonSilent = -1;
  for (let c = 0; c < chans.length; c++) {
    const d = chans[c];
    let prev = c === 0 ? d[Math.max(0, i0 - 1)] : 0;
    for (let i = i0; i < i1; i++) {
      const v = d[i];
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= 0.9) over90++;
      if (a >= 0.999) clipped++;
      sum += v * v;
      dc += v;
      n++;
      const delta = Math.abs(v - prev);
      if (delta > maxDelta) maxDelta = delta;
      prev = v;
      if (a > SILENCE) lastNonSilent = i;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
  return {
    channels: chans.length,
    sampleRate: sr,
    bufferDuration: buffer.duration,
    from,
    to,
    analyzedSeconds: (i1 - i0) / sr,
    peak: +peak.toFixed(6),
    peakDb: +db(peak).toFixed(2),
    rms: +rms.toFixed(6),
    rmsDb: +db(rms).toFixed(2),
    crestDb: +(db(peak) - db(rms)).toFixed(2),
    clippedSamples: clipped,
    pctOver90: +(100 * over90 / Math.max(1, n)).toFixed(4),
    dcOffset: +(dc / Math.max(1, n)).toFixed(6),
    maxDelta: +maxDelta.toFixed(4),
    lastNonSilentSec: lastNonSilent >= 0 ? +((lastNonSilent - i0) / sr).toFixed(4) : 0,
    silent: peak < SILENCE,
  };
}

/** RMS/пик по окнам (для проверки бесшовности петли и пауз). */
export function windowStats(buffer, windowSec = 0.1, opts = {}) {
  const sr = buffer.sampleRate;
  const from = Number(opts.from) || 0;
  const to = opts.to == null ? buffer.duration : Number(opts.to);
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const out = [];
  for (let t = from; t < to - 1e-9; t += windowSec) {
    const i0 = Math.max(0, Math.floor(t * sr));
    const i1 = Math.min(buffer.length, Math.floor(Math.min(to, t + windowSec) * sr));
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (const d of chans) {
      for (let i = i0; i < i1; i++) {
        const v = d[i];
        const a = Math.abs(v);
        if (a > peak) peak = a;
        sum += v * v;
        n++;
      }
    }
    out.push({ t: +t.toFixed(3), peak: +peak.toFixed(5), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(5) });
  }
  return out;
}

// --- FFT (radix-2, in-place) ---
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const bRe = re[i + j + half];
        const bIm = im[i + j + half];
        const vRe = bRe * curRe - bIm * curIm;
        const vIm = bRe * curIm + bIm * curRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nRe;
      }
    }
  }
}

const BANDS = [
  { key: 'sub', label: 'саб 20–80 Гц', lo: 20, hi: 80 },
  { key: 'bass', label: 'бас 80–250 Гц', lo: 80, hi: 250 },
  { key: 'lowmid', label: 'низ. середина 250–700 Гц', lo: 250, hi: 700 },
  { key: 'mid', label: 'середина 700–2000 Гц', lo: 700, hi: 2000 },
  { key: 'highmid', label: 'верх. середина 2–6 кГц', lo: 2000, hi: 6000 },
  { key: 'high', label: 'верх 6–16 кГц', lo: 6000, hi: 16000 },
];

/**
 * Усреднённый спектр фрагмента: энергия по полосам, центроид, rolloff, топ-пики.
 * Полезно, чтобы доказать «плотный рок/метал», а не «пищалку».
 */
export function analyzeSpectrum(buffer, opts = {}) {
  const sr = buffer.sampleRate;
  const from = Number(opts.from) || 0;
  const to = opts.to == null ? buffer.duration : Number(opts.to);
  const fftSize = opts.fftSize || 2048;
  const hop = opts.hop || fftSize;
  const i0 = Math.max(0, Math.floor(from * sr));
  const i1 = Math.min(buffer.length, Math.floor(to * sr));
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const win = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
  const power = new Float64Array(fftSize / 2);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let frames = 0;
  for (let start = i0; start + fftSize <= i1; start += hop) {
    for (let i = 0; i < fftSize; i++) {
      const v = 0.5 * (L[start + i] + R[start + i]);
      re[i] = v * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < power.length; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  const binHz = sr / fftSize;
  if (!frames) return { frames: 0, bands: [], centroidHz: 0, rolloff85Hz: 0, topPeaks: [] };
  let total = 0;
  let weighted = 0;
  let totalForBands = 0;
  const bandEnergy = new Map(BANDS.map((b) => [b.key, 0]));
  const bins = [];
  for (let k = 0; k < power.length; k++) {
    const f = k * binHz;
    const p = power[k] / frames;
    bins.push({ f, p });
    if (f >= 20 && f <= 16000) {
      total += p;
      weighted += p * f;
    }
  }
  const centroidHz = total > 0 ? weighted / total : 0;
  // rolloff 85%
  let acc = 0;
  let rolloff = 0;
  for (const b of bins) {
    if (b.f < 20 || b.f > 16000) continue;
    acc += b.p;
    if (acc >= total * 0.85) { rolloff = b.f; break; }
  }
  // полосы
  const bandList = [];
  for (const b of BANDS) {
    let e = 0;
    for (const bin of bins) {
      if (bin.f >= b.lo && bin.f < b.hi) e += bin.p;
    }
    bandEnergy.set(b.key, e);
    totalForBands += e;
    bandList.push({ key: b.key, label: b.label, hz: [b.lo, b.hi] });
  }
  for (const b of bandList) {
    const e = bandEnergy.get(b.key);
    b.pct = +(100 * e / Math.max(1e-12, totalForBands)).toFixed(2);
    b.db = +(10 * Math.log10(Math.max(1e-12, e / totalForBands))).toFixed(1);
  }
  // топ-пики (локальные максимумы, 40–8000 Гц)
  const peaks = [];
  for (let k = 2; k < power.length - 2; k++) {
    const f = k * binHz;
    if (f < 40 || f > 8000) continue;
    const p = power[k] / frames;
    if (p > power[k - 1] / frames && p >= power[k + 1] / frames && p >= power[k - 2] / frames && p >= power[k + 2] / frames) {
      peaks.push({ hz: +f.toFixed(1), relDb: 0, p });
    }
  }
  const maxP = peaks.reduce((m, x) => Math.max(m, x.p), 1e-12);
  const topPeaks = peaks
    .sort((a, b) => b.p - a.p)
    .slice(0, 6)
    .map((x) => ({ hz: x.hz, relDb: +(10 * Math.log10(x.p / maxP)).toFixed(1) }))
    .sort((a, b) => a.hz - b.hz);
  return {
    frames,
    fftSize,
    sampleRate: sr,
    centroidHz: +centroidHz.toFixed(1),
    rolloff85Hz: +rolloff.toFixed(1),
    bands: bandList,
    topPeaks,
  };
}

let _btoa = null;
function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }
  if (!_btoa) _btoa = globalThis.btoa ? globalThis.btoa.bind(globalThis) : null;
  if (!_btoa) throw new Error('Нет btoa/Buffer для base64');
  return _btoa(binary);
}

/**
 * Кодирует AudioBuffer в 16-bit PCM WAV и возвращает base64.
 * @param {AudioBuffer} buffer
 * @returns {{base64:string, bytes:number, sampleRate:number, channels:number, frames:number, duration:number}}
 */
export function encodeWavBase64(buffer, opts = {}) {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate;
  const frames = buffer.length;
  const bytesPerSample = 2;
  const dataLen = frames * numCh * bytesPerSample;
  const out = new Uint8Array(44 + dataLen);
  const view = new DataView(out.buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * bytesPerSample, true);
  view.setUint16(32, numCh * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLen, true);
  const chans = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      let v = chans[c][i];
      if (!Number.isFinite(v)) v = 0;
      v = clamp(v, -1, 1);
      const s = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
      view.setInt16(off, clamp(s, -32768, 32767), true);
      off += 2;
    }
  }
  return {
    base64: bytesToBase64(out),
    bytes: out.length,
    sampleRate: sr,
    channels: numCh,
    frames,
    duration: frames / sr,
  };
}

/** Полный отчёт по буферу: статистика + спектр. */
export function analyzeBuffer(buffer, opts = {}) {
  return {
    stats: measureBuffer(buffer, opts),
    spectrum: analyzeSpectrum(buffer, opts),
  };
}
