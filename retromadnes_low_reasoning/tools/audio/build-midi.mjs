#!/usr/bin/env node
// Retro Madness — сборка Standard MIDI File из source/music/songs.js.
//
//   node retro-madness/tools/audio/build-midi.mjs            собрать оба файла в assets/music/
//   node retro-madness/tools/audio/build-midi.mjs --verify   только проверить уже собранные файлы
//   node retro-madness/tools/audio/build-midi.mjs --out DIR  куда писать
//
// Формат: SMF format 1, 480 PPQ. Дорожка 0 — дирижёрская (название, темп, размер, маркеры LOOP_START/LOOP_END).
// Остальные дорожки: Drums (канал 9), бас, ритм/лид/чистая гитара, струнные, хор — у каждой своё имя,
// program change, CC7/CC10/CC91/CC93 и note on/off. End of Track стоит на границе цикла, поэтому
// длительность петли = длительности композиции из songs.js.
//
// События songs.js: [time, midiNote, velocity, duration, program]; program = -1 — ударные.
// Время переводится в тики по сетке 480 PPQ; проверка ниже подтверждает, что все события лежат
// на сетке (макс. отклонение < 0.5 мс), а обратное чтение парсером даёт те же ноты/тайминги.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMidi } from '../../src/audio/midi.js';
import { loadSongObjects, PROJECT_ROOT } from './read-songs.mjs';
import { PPQ, SONG_DEFS, TRACK_DEFS, getTrackDef, getSongDef } from './song-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT_DIR = path.join(PROJECT_ROOT, 'assets', 'music');
const QN = PPQ;

// ---------------------------------------------------------------------------
// Низкоуровневый писатель SMF
// ---------------------------------------------------------------------------

function u16(n) { return [(n >> 8) & 0xff, n & 0xff]; }
function u32(n) { return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]; }

function vlq(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new RangeError(`VLQ вне диапазона: ${value}`);
  const out = [value & 0x7f];
  value >>>= 7;
  while (value > 0) { out.unshift((value & 0x7f) | 0x80); value >>>= 7; }
  return out;
}

function asciiBytes(text) {
  // Имена и мета-тексты в файлах — ASCII; для не-ASCII используем UTF-8.
  if (/^[\x00-\x7f]*$/.test(text)) return Array.from(text, (c) => c.charCodeAt(0));
  return Array.from(new TextEncoder().encode(text));
}

function meta(type, data) {
  const bytes = typeof data === 'string' ? asciiBytes(data) : Array.from(data);
  return [0xff, type, ...vlq(bytes.length), ...bytes];
}

function chunk(id, payload) {
  return [...asciiBytes(id), ...u32(payload.length), ...payload];
}

function encodeTrack(events) {
  // events: [{ tick, order, seq, bytes }]
  const sorted = events.slice().sort((a, b) => a.tick - b.tick || a.order - b.order || a.seq - b.seq);
  const out = [];
  let prev = 0;
  for (const ev of sorted) {
    const delta = ev.tick - prev;
    if (delta < 0) throw new Error('События трека не отсортированы по тику');
    out.push(...vlq(delta), ...ev.bytes);
    prev = ev.tick;
  }
  return chunk('MTrk', out);
}

function tempoBytes(bpm) {
  const us = Math.round(60e6 / bpm);
  return [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff];
}

function panToCC(pan) { return Math.max(0, Math.min(127, Math.round(64 + pan * 63))); }

// ---------------------------------------------------------------------------
// Сборка треков
// ---------------------------------------------------------------------------

function buildConductorTrack(def, loopTicks) {
  let seq = 0;
  const ev = (tick, order, bytes) => ({ tick, order, seq: seq++, bytes });
  const events = [];
  events.push(ev(0, 0, meta(0x03, def.title)));
  events.push(ev(0, 1, meta(0x01, `Retro Madness / ${def.title} / ${def.subtitle} / ${def.bpm} BPM / built from source/music/songs.js`)));
  events.push(ev(0, 2, meta(0x02, 'Retro Madness — original soundtrack, generated SMF')));
  events.push(ev(0, 3, meta(0x51, tempoBytes(def.bpm))));
  events.push(ev(0, 4, meta(0x58, [4, 2, 24, 8]))); // 4/4, 24 clocks/click, 8 32nds per quarter
  events.push(ev(0, 5, meta(0x06, 'LOOP_START')));
  events.push(ev(loopTicks, 5, meta(0x06, 'LOOP_END')));
  events.push(ev(loopTicks, 30, [0xff, 0x2f, 0x00]));
  return encodeTrack(events);
}

function buildInstrumentTrack(def, program, sourceEvents, loopTicks, tps, loopUsPerQuarter) {
  const tdef = getTrackDef(program);
  const isDrums = program === -1;
  const ch = tdef.channel;
  if (isDrums && ch !== 9) throw new Error('Ударные должны быть на канале 9');
  if (!isDrums && ch === 9) throw new Error(`Мелодическая программа ${program} не может быть на канале 9`);

  let seq = 0;
  const ev = (tick, order, bytes) => ({ tick, order, seq: seq++, bytes });
  const events = [];

  // Мета и настройки в начале трека.
  events.push(ev(0, 0, meta(0x03, tdef.name)));
  events.push(ev(0, 1, meta(0x04, tdef.name)));
  events.push(ev(0, 2, [0xb0 | ch, 7, tdef.volume & 0x7f]));
  events.push(ev(0, 3, [0xb0 | ch, 10, panToCC(tdef.pan)]));
  events.push(ev(0, 4, [0xb0 | ch, 91, tdef.reverb & 0x7f]));
  events.push(ev(0, 5, [0xb0 | ch, 93, tdef.chorus & 0x7f]));
  if (!isDrums) events.push(ev(0, 6, [0xc0 | ch, program & 0x7f]));

  let maxEndTick = 0;
  let noteOnCount = 0;
  for (const src of sourceEvents) {
    const [time, note, velocity, duration] = src;
    if (!Number.isInteger(note) || note < 0 || note > 127) throw new Error(`Некорректная нота ${note}`);
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    const startTick = Math.round(time * tps);
    const durTicks = Math.max(1, Math.round(duration * tps));
    const endTick = startTick + durTicks;
    if (startTick < 0) throw new Error(`Отрицательное время: ${time}`);
    if (endTick > loopTicks) throw new Error(`${def.file}: событие (t=${time}) выходит за границу цикла ${loopTicks}`);
    if (endTick > maxEndTick) maxEndTick = endTick;
    noteOnCount++;
    // Пары note-off/note-on на одном тике: off идёт раньше on (важно для повторяющихся нот).
    events.push(ev(endTick, 10, [0x80 | ch, note, 0]));
    events.push(ev(startTick, 20, [0x90 | ch, note, vel]));
  }
  events.push(ev(loopTicks, 30, [0xff, 0x2f, 0x00]));
  return { bytes: encodeTrack(events), maxEndTick, noteOnCount };
}

/**
 * Собирает SMF для одной композиции.
 * @param {object} songDef запись из SONG_DEFS
 * @param {{index:number,duration:number,notes:{time:number,note:number,velocity:number,duration:number,program:number}[]}} song
 * @returns {{bytes:Uint8Array, def:object, expected:object}}
 */
export function buildMidiForSong(songDef, song) {
  const def = songDef || getSongDef(song.index);
  const usPerQuarter = Math.round(60e6 / def.bpm);
  const tps = (PPQ * 1e6) / (usPerQuarter * 60); // тиков в секунду по реальному темпу MIDI
  // Для квантизации используем номинал BPM (совпадает с сеткой songs.js); фактический темп отличается < 1e-6.
  const nominalTps = (def.bpm * PPQ) / 60;
  const loopTicks = Math.round(song.duration * nominalTps);
  if (loopTicks <= 0) throw new Error('Нулевая длительность песни');
  const loopTime = (loopTicks / PPQ) * (usPerQuarter / 1e6);
  if (Math.abs(loopTime - song.duration) > 0.002) {
    throw new Error(`${def.title}: длительность цикла не попадает на сетку (${loopTime} vs ${song.duration})`);
  }
  if (loopTicks % 4 !== 0) throw new Error(`${def.title}: граница цикла не кратна 16-й доле`);

  // Сверяем набор программ с конфигурацией.
  const byProgram = new Map();
  for (const n of song.notes) {
    let list = byProgram.get(n.program);
    if (!list) { list = []; byProgram.set(n.program, list); }
    list.push([n.time, n.note, n.velocity, n.duration, n.program]);
  }
  const used = Array.from(byProgram.keys()).sort((a, b) => a - b);
  const configured = def.trackOrder.slice().sort((a, b) => a - b);
  if (JSON.stringify(used) !== JSON.stringify(configured)) {
    throw new Error(`${def.title}: программы источника [${used}] не совпадают с trackOrder [${configured}]`);
  }

  const tracks = [buildConductorTrack(def, loopTicks)];
  let maxEndTick = 0;
  for (const program of def.trackOrder) {
    const list = byProgram.get(program);
    if (!list) throw new Error(`${def.title}: нет событий для дорожки ${program}`);
    // Внутри дорожки — стабильная сортировка по (время, нота, скорость, длительность).
    list.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
    const built = buildInstrumentTrack(def, program, list, loopTicks, nominalTps, usPerQuarter);
    tracks.push(built.bytes);
    if (built.maxEndTick > maxEndTick) maxEndTick = built.maxEndTick;
  }
  if (maxEndTick > loopTicks) throw new Error(`${def.title}: последняя нота выходит за границу цикла`);

  const header = chunk('MThd', [...u16(1), ...u16(tracks.length), ...u16(PPQ)]);
  const bytes = new Uint8Array([...header, ...tracks.flatMap((t) => Array.from(t))]);

  // Эталон для сверки: события источника, разложенные по (тик, программа, нота, скорость, длительность).
  const expected = {
    duration: loopTime,
    sourceDuration: song.duration,
    loopTicks,
    usPerQuarter,
    bpm: 60e6 / usPerQuarter,
    noteCount: song.notes.length,
    programs: used,
    perProgram: Object.fromEntries(used.map((p) => [p, byProgram.get(p).length])),
    trackNames: [def.title, ...def.trackOrder.map((p) => getTrackDef(p).name)],
    trackCount: tracks.length,
  };
  return { bytes, def, expected, tps: nominalTps, loopTicks };
}

/**
 * Сверяет собранный MIDI с исходными событиями.
 * Проверяет: количество нот, распределение по программам, тики, длительности в тиках,
 * абсолютные тайминги (старт/длительность/конец), длительность цикла, темп, дорожки.
 */
export function verifyBuiltSong(bytes, songDef, song, expected = null) {
  const parsed = parseMidi(bytes);
  const def = songDef || getSongDef(song.index);
  const usPerQuarter = Math.round(60e6 / def.bpm);
  const nominalTps = (def.bpm * PPQ) / 60;
  const loopTicks = Math.round(song.duration * nominalTps);
  const loopTime = (loopTicks / PPQ) * (usPerQuarter / 1e6);
  const errors = [];
  const fail = (msg) => errors.push(msg);

  if (parsed.format !== 1) fail(`format=${parsed.format}, ожидался 1`);
  if (parsed.ppq !== PPQ) fail(`ppq=${parsed.ppq}, ожидался ${PPQ}`);
  if (parsed.title !== def.title) fail(`title="${parsed.title}", ожидалось "${def.title}"`);

  // Дорожки
  // Дорожка 0 — дирижёрская, её имя совпадает с названием композиции.
  const wantNames = [def.title, ...def.trackOrder.map((p) => getTrackDef(p).name)];
  if (parsed.tracks.length !== wantNames.length) {
    fail(`треков ${parsed.tracks.length}, ожидалось ${wantNames.length}`);
  } else {
    parsed.tracks.forEach((tr, i) => {
      if (tr.name !== wantNames[i]) fail(`трек ${i}: имя "${tr.name}", ожидалось "${wantNames[i]}"`);
    });
    for (let i = 1; i < parsed.tracks.length; i++) {
      const program = def.trackOrder[i - 1];
      const tr = parsed.tracks[i];
      const tdef = getTrackDef(program);
      if (tr.channel !== tdef.channel) fail(`трек ${i}: канал ${tr.channel}, ожидался ${tdef.channel}`);
      if (program === -1) {
        if (!tr.drum || tr.program !== -1) fail(`трек ${i}: ударные должны быть drum=true, program=-1`);
        if (tr.notes.some((n) => n.channel !== 9)) fail(`трек ${i}: не все ударные на канале 9`);
      } else {
        if (tr.program !== program) fail(`трек ${i}: program=${tr.program}, ожидался ${program}`);
        if (tr.programChanges.length < 1) fail(`трек ${i}: нет program change`);
      }
    }
  }

  // Общее число нот и распределение по программам
  if (parsed.notes.length !== song.notes.length) {
    fail(`нот ${parsed.notes.length}, в источнике ${song.notes.length}`);
  }
  const srcByProg = new Map();
  for (const n of song.notes) srcByProg.set(n.program, (srcByProg.get(n.program) || 0) + 1);
  for (const [p, count] of srcByProg) {
    const got = parsed.notes.filter((n) => n.program === p).length;
    if (got !== count) fail(`program ${p}: нот ${got}, в источнике ${count}`);
  }
  const parsedProgs = parsed.programs.slice().sort((a, b) => a - b);
  const srcProgs = Array.from(srcByProg.keys()).filter((p) => p !== -1).sort((a, b) => a - b);
  if (JSON.stringify(parsedProgs) !== JSON.stringify(srcProgs)) {
    fail(`программы [${parsedProgs}], ожидались [${srcProgs}]`);
  }

  // Сверка по тикам: каждая нота источника должна превратиться ровно в одну ноту MIDI.
  const srcByTick = new Map();
  for (const n of song.notes) {
    const tick = Math.round(n.time * nominalTps);
    const durTicks = Math.max(1, Math.round(n.duration * nominalTps));
    const key = `${tick}|${n.program}|${n.note}|${n.velocity}|${durTicks}`;
    srcByTick.set(key, (srcByTick.get(key) || 0) + 1);
  }
  const gotByTick = new Map();
  for (const n of parsed.notes) {
    const key = `${n.tick}|${n.program}|${n.note}|${n.velocity}|${n.durationTicks}`;
    gotByTick.set(key, (gotByTick.get(key) || 0) + 1);
  }
  for (const [key, count] of srcByTick) {
    const got = gotByTick.get(key) || 0;
    if (got !== count) fail(`несовпадение события ${key}: в источнике ${count}, в MIDI ${got}`);
  }
  for (const key of gotByTick.keys()) {
    if (!srcByTick.has(key)) fail(`лишнее событие в MIDI: ${key}`);
  }

  // Тайминги в секундах: старт, длительность, конец.
  const secPerTick = usPerQuarter / 1e6 / PPQ;
  let maxStartErr = 0;
  let maxDurErr = 0;
  let maxEndErr = 0;
  // Сопоставляем по тику и ключу (program,note,velocity) очереди.
  const srcQueues = new Map();
  for (const n of song.notes) {
    const tick = Math.round(n.time * nominalTps);
    const key = `${tick}|${n.program}|${n.note}|${n.velocity}`;
    if (!srcQueues.has(key)) srcQueues.set(key, []);
    srcQueues.get(key).push(n);
  }
  for (const n of parsed.notes) {
    const key = `${n.tick}|${n.program}|${n.note}|${n.velocity}`;
    const q = srcQueues.get(key);
    if (!q || !q.length) continue;
    // Выбираем ближайшее по длительности событие (обычно оно одно).
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < q.length; i++) {
      const d = Math.abs(q[i].duration - n.duration);
      if (d < bd) { bd = d; bi = i; }
    }
    const src = q.splice(bi, 1)[0];
    const startSec = n.time;
    const durSec = n.duration;
    maxStartErr = Math.max(maxStartErr, Math.abs(startSec - src.time));
    maxDurErr = Math.max(maxDurErr, Math.abs(durSec - src.duration));
    maxEndErr = Math.max(maxEndErr, Math.abs(startSec + durSec - (src.time + src.duration)));
  }
  const startTol = 0.0008;
  const durTol = 0.0012;
  const endTol = 0.0016;
  if (maxStartErr > startTol) fail(`макс. ошибка старта ${(maxStartErr * 1000).toFixed(3)} мс > ${startTol * 1000} мс`);
  if (maxDurErr > durTol) fail(`макс. ошибка длительности ${(maxDurErr * 1000).toFixed(3)} мс > ${durTol * 1000} мс`);
  if (maxEndErr > endTol) fail(`макс. ошибка конца ${(maxEndErr * 1000).toFixed(3)} мс > ${endTol * 1000} мс`);
  const durErr = Math.abs(parsed.duration - song.duration);
  if (durErr > 0.002) fail(`длительность цикла ${parsed.duration} ≠ ${song.duration}`);
  if (parsed.durationTicks !== loopTicks) fail(`loopTicks ${parsed.durationTicks} ≠ ${loopTicks}`);
  if (Math.abs(parsed.bpm - def.bpm) > 0.01) fail(`BPM ${parsed.bpm} ≠ ${def.bpm}`);
  const ts = parsed.timeSignatures[0];
  if (!ts || ts.numerator !== 4 || ts.denominator !== 4) fail('нет размера 4/4 в дирижёрском треке');
  const markers = parsed.tracks[0].markers || [];
  if (!markers.includes('LOOP_START') || !markers.includes('LOOP_END')) fail('нет маркеров LOOP_START/LOOP_END');
  if (parsed.warnings.length) fail(`предупреждения парсера: ${parsed.warnings.join('; ')}`);

  return {
    ok: errors.length === 0,
    errors,
    parsed,
    stats: {
      format: parsed.format,
      ppq: parsed.ppq,
      tracks: parsed.tracks.map((t) => ({ index: t.index, name: t.name, channel: t.channel, program: t.program, drum: t.drum, notes: t.noteCount })),
      noteCount: parsed.notes.length,
      duration: parsed.duration,
      sourceDuration: song.duration,
      durationErrorMs: durErr * 1000,
      loopTicks: parsed.durationTicks,
      bpm: parsed.bpm,
      tempoUs: usPerQuarter,
      maxStartErrorMs: maxStartErr * 1000,
      maxDurationErrorMs: maxDurErr * 1000,
      maxEndErrorMs: maxEndErr * 1000,
      markers,
      byteLength: bytes.length,
    },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT_DIR, verifyOnly: false, quiet: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') args.out = path.resolve(argv[++i] || '');
    else if (a === '--verify' || a === '--verify-only') args.verifyOnly = true;
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Неизвестный аргумент: ${a}`);
  }
  return args;
}

export function buildAll({ outDir = DEFAULT_OUT_DIR, verifyOnly = false, quiet = false } = {}) {
  const songs = loadSongObjects();
  const results = [];
  for (const def of SONG_DEFS) {
    const song = songs[def.sourceIndex];
    if (!song) throw new Error(`Нет song ${def.sourceIndex} для ${def.file}`);
    const outFile = path.join(outDir, def.file);
    let bytes;
    if (verifyOnly) {
      if (!fs.existsSync(outFile)) throw new Error(`Нет файла ${outFile} — сначала запустите сборку`);
      bytes = new Uint8Array(fs.readFileSync(outFile));
    } else {
      const built = buildMidiForSong(def, song);
      bytes = built.bytes;
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(outFile, bytes);
      if (!quiet) console.log(`[build] ${def.file}: ${bytes.length} байт, ${built.expected.noteCount} нот, ${built.expected.trackCount} треков, цикл ${built.expected.duration.toFixed(6)} с @ ${def.bpm} BPM`);
    }
    const check = verifyBuiltSong(bytes, def, song);
    results.push({ def, file: outFile, bytes, check });
    if (!check.ok) {
      console.error(`[FAIL] ${def.file}:\n  - ${check.errors.join('\n  - ')}`);
    } else if (!quiet) {
      const s = check.stats;
      console.log(`[ok] ${def.file}: ${s.noteCount} нот, ${s.tracks.length} треков, цикл ${s.duration.toFixed(6)} с, BPM ${s.bpm.toFixed(3)}, макс. ошибки: старт ${s.maxStartErrorMs.toFixed(3)} мс, длит. ${s.maxDurationErrorMs.toFixed(3)} мс, конец ${s.maxEndErrorMs.toFixed(3)} мс`);
      for (const t of s.tracks) {
        console.log(`     #${t.index} ${t.name.padEnd(15)} ch=${String(t.channel).padStart(2)} program=${String(t.program).padStart(3)} notes=${t.notes}`);
      }
    }
  }
  return results;
}

export function isCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isCli()) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('Использование: node tools/audio/build-midi.mjs [--out DIR] [--verify] [--quiet]');
      process.exit(0);
    }
    const results = buildAll({ outDir: args.out, verifyOnly: args.verifyOnly, quiet: args.quiet });
    const bad = results.filter((r) => !r.check.ok);
    if (bad.length) process.exit(1);
  } catch (err) {
    console.error('[error]', err && err.stack || err);
    process.exit(1);
  }
}
