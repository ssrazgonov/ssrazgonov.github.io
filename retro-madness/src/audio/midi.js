// Retro Madness — собственный парсер Standard MIDI File (SMF).
//
// Поддерживается:
//   • format 0 и format 1, PPQ-деление (SMPTE не поддерживается);
//   • running status;
//   • tempo map (несколько meta 0x51, время считается по сегментам);
//   • program change (на канал) и note on/off (velocity 0 = note off);
//   • канал 9 (0-based) — ударные, для таких нот program = -1, drum = true;
//   • meta: название трека (0x03), текст/маркеры, размер (0x58), темп (0x51);
//   • sysex и прочие channel messages (CC, pitch bend, aftertouch) безопасно пропускаются.
//
// Модуль чистый ESM без DOM/Node API: работает и в браузере, и в Node-тестах.

export const DRUM_CHANNEL = 9;
export const DEFAULT_TEMPO_US = 500000; // 120 BPM
export const DEFAULT_PPQ = 480;

// Названия программ, используемых в композициях Retro Madness (0-based GM).
export const PROGRAM_NAMES = Object.freeze({
  27: 'Electric Guitar (clean)',
  29: 'Overdriven Guitar',
  30: 'Distortion Guitar',
  33: 'Electric Bass (finger)',
  34: 'Electric Bass (pick)',
  48: 'String Ensemble 1',
  53: 'Voice Oohs',
});

// Ударные: GM percussion map для нот, которые реально встречаются в песнях.
export const DRUM_NAMES = Object.freeze({
  35: 'kick2',
  36: 'kick',
  38: 'snare',
  39: 'clap',
  41: 'tom_floor_low',
  42: 'closed_hat',
  43: 'tom_floor_high',
  44: 'pedal_hat',
  45: 'tom_low',
  46: 'open_hat',
  47: 'tom_low_mid',
  48: 'tom_hi_mid',
  49: 'crash',
  50: 'tom_high',
  51: 'ride',
  52: 'chinese',
  53: 'ride_bell',
  55: 'splash',
  57: 'crash2',
  59: 'ride2',
});

export class MidiParseError extends Error {
  constructor(message, offset = null) {
    super(offset == null ? message : `${message} (offset ${offset})`);
    this.name = 'MidiParseError';
    this.offset = offset;
  }
}

let textDecoder = null;
if (typeof TextDecoder !== 'undefined') {
  try { textDecoder = new TextDecoder('utf-8', { fatal: false }); } catch { textDecoder = null; }
}

function decodeText(bytes) {
  if (!bytes.length) return '';
  if (textDecoder) {
    try { return textDecoder.decode(bytes); } catch { /* fallthrough */ }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('parseMidi: ожидается ArrayBuffer, Uint8Array или DataView');
}

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.pos = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get remaining() { return this.bytes.length - this.pos; }
  need(n, what = 'data') {
    if (this.pos + n > this.bytes.length) {
      throw new MidiParseError(`Неожиданный конец файла: нужно ${n} байт (${what})`, this.pos);
    }
  }
  u8() { this.need(1); return this.bytes[this.pos++]; }
  u16() { this.need(2); const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.pos); this.pos += 4; return v; }
  take(n) { this.need(n); const out = this.bytes.subarray(this.pos, this.pos + n); this.pos += n; return out; }
  ascii(n) { return String.fromCharCode(...this.take(n)); }
  vlq() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      value = (value << 7) | (b & 0x7f);
      if (!(b & 0x80)) return value;
    }
    throw new MidiParseError('Некорректный variable-length quantity (> 4 байт)', this.pos);
  }
}

// MIDI-нота → частота (A4 = 440 Гц).
export function midiNoteToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

// Собирает карту темпов: [{tick, time, microseconds, bpm}]. Время — в секундах от начала.
function buildTempoMap(tempoEvents, ppq) {
  const byTick = new Map();
  byTick.set(0, DEFAULT_TEMPO_US);
  for (const ev of tempoEvents) byTick.set(ev.tick, ev.microseconds);
  const ticks = Array.from(byTick.keys()).sort((a, b) => a - b);
  const segments = [];
  let time = 0;
  let prevTick = 0;
  let us = byTick.get(0);
  for (const tick of ticks) {
    if (tick === 0) {
      segments.push({ tick: 0, time: 0, microseconds: us, bpm: 60e6 / us });
      prevTick = 0;
      continue;
    }
    time += ((tick - prevTick) * us) / (ppq * 1e6);
    us = byTick.get(tick);
    segments.push({ tick, time, microseconds: us, bpm: 60e6 / us });
    prevTick = tick;
  }
  return segments;
}

function tickToTime(tempoMap, tick, ppq) {
  if (!tempoMap.length) return (tick * DEFAULT_TEMPO_US) / (ppq * 1e6);
  let lo = 0;
  let hi = tempoMap.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tempoMap[mid].tick <= tick) lo = mid; else hi = mid - 1;
  }
  const seg = tempoMap[lo];
  return seg.time + ((tick - seg.tick) * seg.microseconds) / (ppq * 1e6);
}

/**
 * Разбирает Standard MIDI File.
 * @param {ArrayBuffer|Uint8Array|DataView} input
 * @param {{ merge?: boolean }} [options] merge=false — не собирать общий список notes (чуть быстрее).
 * @returns {object} подробное описание файла (см. README / audio-test.html).
 */
export function parseMidi(input, options = {}) {
  const bytes = asBytes(input);
  const r = new Reader(bytes);
  if (bytes.length < 14) throw new MidiParseError('Файл слишком короткий для SMF', 0);
  const magic = r.ascii(4);
  if (magic !== 'MThd') throw new MidiParseError(`Ожидался заголовок MThd, получено "${magic}"`, 0);
  const headerLen = r.u32();
  if (headerLen < 6) throw new MidiParseError(`Некорректная длина MThd: ${headerLen}`, 4);
  const format = r.u16();
  const trackCount = r.u16();
  const division = r.u16();
  if (format === 2) throw new MidiParseError('SMF format 2 не поддерживается', 8);
  if (format !== 0 && format !== 1) throw new MidiParseError(`Неизвестный формат SMF: ${format}`, 8);
  if (division & 0x8000) throw new MidiParseError('SMPTE-деление времени не поддерживается', 12);
  const ppq = division & 0x7fff;
  if (!ppq) throw new MidiParseError('PPQ не может быть 0', 12);
  if (format === 0 && trackCount !== 1) {
    // Не ошибка парсинга, но по спецификации format 0 содержит ровно один трек.
  }
  if (trackCount === 0) throw new MidiParseError('В файле нет треков', 10);
  if (r.pos < 8 + headerLen) r.pos = 8 + headerLen; // пропускаем расширение заголовка

  const warnings = [];
  const tempoEvents = [];
  const rawTracks = [];

  for (let ti = 0; ti < trackCount; ti++) {
    if (r.remaining < 8) {
      throw new MidiParseError(`Объявлено треков ${trackCount}, но файл кончился на треке ${ti}`, r.pos);
    }
    const chunkId = r.ascii(4);
    const chunkLen = r.u32();
    if (chunkId !== 'MTrk') {
      throw new MidiParseError(`Ожидался чанк MTrk, получено "${chunkId}" (трек ${ti})`, r.pos - 8);
    }
    if (chunkLen > r.remaining) {
      throw new MidiParseError(`Длина трека ${ti} (${chunkLen}) выходит за пределы файла`, r.pos);
    }
    const trackBytes = r.take(chunkLen);
    rawTracks.push(parseTrackChunk(trackBytes, ti, { tempoEvents, warnings }));
  }

  // tempo map строится по всем трекам
  const tempoEventsSorted = tempoEvents
    .map((ev, i) => ({ ...ev, seq: i }))
    .sort((a, b) => a.tick - b.tick || a.track - b.track || a.seq - b.seq);
  const tempos = buildTempoMap(tempoEventsSorted, ppq);
  const timeAt = (tick) => tickToTime(tempos, tick, ppq);

  const timeSignatures = [];
  const tracks = [];
  let durationTicks = 0;
  let title = '';

  for (const raw of rawTracks) {
    const notes = raw.notes.map((n) => {
      const time = timeAt(n.startTick);
      return {
        time,
        tick: n.startTick,
        durationTicks: n.durationTicks,
        endTick: n.endTick,
        duration: timeAt(n.endTick) - time,
        note: n.note,
        velocity: n.velocity,
        channel: n.channel,
        program: n.drum ? -1 : n.program,
        drum: n.drum,
        track: raw.index,
      };
    }).sort((a, b) => a.time - b.time || a.note - b.note || b.velocity - a.velocity || a.duration - b.duration);

    let channel = null;
    if (notes.length) {
      channel = raw.noteChannels.length ? raw.noteChannels[0] : notes[0].channel;
    } else if (raw.programChanges.length) {
      channel = raw.programChanges[raw.programChanges.length - 1].channel;
    }
    const drumTrack = channel === DRUM_CHANNEL || (raw.noteChannels.length > 0 && raw.noteChannels.every((c) => c === DRUM_CHANNEL));
    let program = null;
    if (drumTrack && (notes.length || raw.noteChannels.length)) program = -1;
    else if (notes.length) program = notes[0].program;
    else if (raw.programChanges.length) program = raw.programChanges[raw.programChanges.length - 1].program;

    const programChanges = raw.programChanges.map((pc) => ({
      tick: pc.tick,
      time: timeAt(pc.tick),
      channel: pc.channel,
      program: pc.program,
    }));

    tracks.push({
      index: raw.index,
      name: raw.name,
      channel,
      program,
      drum: drumTrack,
      noteCount: notes.length,
      startTick: 0,
      endTick: raw.endTick,
      endTime: timeAt(raw.endTick),
      notes,
      programChanges,
      texts: raw.texts,
      markers: raw.markers,
      eot: raw.eot,
    });
    if (raw.endTick > durationTicks) durationTicks = raw.endTick;

    for (const ts of raw.timeSignatures) {
      timeSignatures.push({
        tick: ts.tick,
        time: timeAt(ts.tick),
        numerator: ts.numerator,
        denominator: Math.pow(2, ts.denominatorPow),
        clocksPerClick: ts.clocksPerClick,
        thirtySeconds: ts.thirtySeconds,
      });
    }
  }

  // Название композиции: имя первого трека (conductor), иначе первого именованного.
  title = tracks[0] && tracks[0].name ? tracks[0].name : '';
  if (!title) {
    const named = tracks.find((t) => t.name);
    if (named) title = named.name;
  }
  // Если дирижёрский трек назван не выразительно, а в тексте есть название — не подменяем:
  // title всегда имя первого трека, а полный текст доступен в tracks[0].texts.

  const notes = [];
  if (options.merge !== false) {
    for (const track of tracks) {
      for (const n of track.notes) notes.push(n);
    }
    notes.sort((a, b) =>
      a.time - b.time ||
      a.track - b.track ||
      a.note - b.note ||
      b.velocity - a.velocity ||
      a.duration - b.duration);
  }

  const programs = Array.from(new Set(notes.filter((n) => !n.drum).map((n) => n.program))).sort((a, b) => a - b);
  const duration = timeAt(durationTicks);
  const loopTicks = durationTicks;
  const loopDuration = duration;

  return {
    format,
    ppq,
    trackCount,
    title,
    tracks,
    notes,
    programs,
    tempos,
    timeSignatures,
    durationTicks,
    duration,
    loopTicks,
    loopDuration,
    bpm: tempos.length ? tempos[0].bpm : 60e6 / DEFAULT_TEMPO_US,
    warnings,
    byteLength: bytes.length,
  };
}

function parseTrackChunk(trackBytes, index, { tempoEvents, warnings }) {
  const tr = new Reader(trackBytes);
  let tick = 0;
  let running = 0;
  let endTick = 0;
  let eot = false;
  let name = '';
  const texts = [];
  const markers = [];
  const programChanges = [];
  const programByChannel = new Map();
  const active = new Map(); // key channel*128+note -> FIFO очередь note-on
  const notes = [];
  const noteChannels = [];
  const timeSignatures = [];

  const keyOf = (ch, note) => ch * 128 + note;

  function openNote(ch, note, velocity, atTick) {
    const key = keyOf(ch, note);
    const q = active.get(key);
    const on = {
      startTick: atTick,
      note,
      velocity,
      channel: ch,
      drum: ch === DRUM_CHANNEL,
      program: ch === DRUM_CHANNEL ? -1 : (programByChannel.get(ch) ?? 0),
    };
    if (q) q.push(on);
    else active.set(key, [on]);
    noteChannels.push(ch);
  }

  function closeNote(ch, note, atTick) {
    const key = keyOf(ch, note);
    const q = active.get(key);
    if (!q || !q.length) {
      warnings.push(`Трек ${index}: note-off без note-on (канал ${ch}, нота ${note}, тик ${atTick})`);
      return;
    }
    const on = q.shift();
    if (!q.length) active.delete(key);
    const end = Math.max(on.startTick, atTick);
    notes.push({
      startTick: on.startTick,
      endTick: end,
      durationTicks: end - on.startTick,
      note: on.note,
      velocity: on.velocity,
      channel: on.channel,
      program: on.program,
      drum: on.drum,
    });
  }

  let lastEventTick = 0;
  while (tr.remaining > 0) {
    const delta = tr.vlq();
    tick += delta;
    lastEventTick = tick;
    const first = tr.u8();
    let status;
    let firstData = null;
    if (first < 0x80) {
      if (!running) {
        throw new MidiParseError(`Трек ${index}: data-байт 0x${first.toString(16)} без running status (тик ${tick})`, tr.pos);
      }
      status = running;
      firstData = first;
    } else {
      status = first;
      running = status >= 0x80 && status <= 0xEF ? status : 0;
    }

    if (status === 0xff) {
      running = 0;
      const type = tr.u8();
      const len = tr.vlq();
      const data = tr.take(len);
      switch (type) {
        case 0x03: name = decodeText(data); break;
        case 0x01: texts.push(decodeText(data)); break;
        case 0x02: texts.push(decodeText(data)); break;
        case 0x04: if (!name) name = decodeText(data); break;
        case 0x05: /* lyric */ break;
        case 0x06: markers.push(decodeText(data)); break;
        case 0x07: /* cue */ break;
        case 0x51: {
          if (len !== 3) {
            warnings.push(`Трек ${index}: tempo meta длиной ${len} (ожидалось 3), пропущено`);
            break;
          }
          const microseconds = (data[0] << 16) | (data[1] << 8) | data[2];
          if (microseconds > 0) tempoEvents.push({ tick, track: index, microseconds });
          break;
        }
        case 0x58: {
          if (len >= 4) {
            timeSignatures.push({
              tick,
              numerator: data[0],
              denominatorPow: data[1],
              clocksPerClick: data[2],
              thirtySeconds: data[3],
            });
          }
          break;
        }
        case 0x2f: {
          endTick = tick;
          eot = true;
          if (tr.remaining > 0) {
            warnings.push(`Трек ${index}: после End of Track осталось ${tr.remaining} байт`);
          }
          break;
        }
        default:
          break;
      }
      if (eot) break;
      continue;
    }

    if (status === 0xf0 || status === 0xf7) {
      running = 0;
      const len = tr.vlq();
      tr.take(len);
      continue;
    }

    if (status >= 0xf1 && status <= 0xfe) {
      // System Common / Realtime в SMF не встречаются; аккуратно пропускаем.
      running = 0;
      const skip = status === 0xf2 ? 2 : (status === 0xf1 || status === 0xf3 ? 1 : 0);
      if (skip) tr.take(skip);
      continue;
    }

    const type = status & 0xf0;
    const ch = status & 0x0f;
    const need = type === 0xc0 || type === 0xd0 ? 1 : 2;
    const data = new Array(need);
    let di = 0;
    if (firstData !== null) { data[0] = firstData; di = 1; }
    for (; di < need; di++) data[di] = tr.u8();

    switch (type) {
      case 0x80:
        closeNote(ch, data[0], tick);
        break;
      case 0x90:
        if (data[1] === 0) closeNote(ch, data[0], tick);
        else openNote(ch, data[0], data[1], tick);
        break;
      case 0xb0:
        // CC (громкость/панорама/посылы) для синтеза не обязательны — пропускаем.
        break;
      case 0xc0:
        programByChannel.set(ch, data[0]);
        programChanges.push({ tick, channel: ch, program: data[0] });
        break;
      case 0xa0:
      case 0xd0:
      case 0xe0:
        break;
      default:
        break;
    }
  }

  // Не закрытые note-on: закрываем на конце трека, чтобы не терять ноты.
  let maxNoteEnd = 0;
  for (const q of active.values()) {
    for (const on of q) {
      const end = Math.max(endTick || lastEventTick || on.startTick, on.startTick);
      warnings.push(`Трек ${index}: note-on без note-off (канал ${on.channel}, нота ${on.note}, тик ${on.startTick})`);
      notes.push({
        startTick: on.startTick,
        endTick: end,
        durationTicks: end - on.startTick,
        note: on.note,
        velocity: on.velocity,
        channel: on.channel,
        program: on.program,
        drum: on.drum,
      });
    }
  }
  for (const n of notes) if (n.endTick > maxNoteEnd) maxNoteEnd = n.endTick;
  if (!eot) endTick = Math.max(tick, lastEventTick, maxNoteEnd);

  notes.sort((a, b) => a.startTick - b.startTick || a.note - b.note || a.velocity - b.velocity || a.durationTicks - b.durationTicks);

  return {
    index,
    name,
    notes,
    noteChannels,
    programChanges,
    texts,
    markers,
    timeSignatures,
    endTick,
    eot,
  };
}

export default parseMidi;
