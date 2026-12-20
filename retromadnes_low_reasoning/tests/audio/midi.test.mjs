// Retro Madness — Node-тесты MIDI-парсера, сборщика SMF и сверки с source/music/songs.js.
//
// Запуск (из корня рабочей папки):
//   node --test retro-madness/tests/audio/midi.test.mjs
// или все аудио-тесты:
//   node --test retro-madness/tests/audio/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseMidi, MidiParseError, midiNoteToFrequency, DRUM_CHANNEL, DEFAULT_PPQ,
} from '../../src/audio/midi.js';
import { buildMidiForSong, verifyBuiltSong } from '../../tools/audio/build-midi.mjs';
import { loadSongObjects, PROJECT_ROOT } from '../../tools/audio/read-songs.mjs';
import { SONG_DEFS, PPQ, getTrackDef } from '../../tools/audio/song-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MUSIC_DIR = path.join(PROJECT_ROOT, 'assets', 'music');
const songs = loadSongObjects();

// ---------------------------------------------------------------------------
// Мини-писатель SMF для синтетических тестов парсера.
// ---------------------------------------------------------------------------

function vlq(n) {
  const out = [n & 0x7f];
  n >>>= 7;
  while (n > 0) { out.unshift((n & 0x7f) | 0x80); n >>>= 7; }
  return out;
}
function u16(n) { return [(n >> 8) & 0xff, n & 0xff]; }
function u32(n) { return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]; }
function chunk(id, data) { return [...Buffer.from(id, 'ascii'), ...u32(data.length), ...data]; }

/**
 * events: [{tick, bytes}] или [{tick, dt, bytes}]; абсолютные тики преобразуются в дельты.
 */
function smf(tracks, { format = 1, ppq = 480 } = {}) {
  const trk = (events) => {
    const sorted = events.slice().sort((a, b) => a.tick - b.tick);
    const data = [];
    let prev = 0;
    for (const ev of sorted) {
      const delta = ev.tick - prev;
      data.push(...vlq(delta), ...ev.bytes);
      prev = ev.tick;
    }
    return chunk('MTrk', data);
  };
  const head = chunk('MThd', [...u16(format), ...u16(tracks.length), ...u16(ppq)]);
  return new Uint8Array([...head, ...tracks.flatMap((t) => trk(t))]);
}

const EOT = (tick = 0) => ({ tick, bytes: [0xff, 0x2f, 0x00] });
const TEMPO = (tick, us) => ({ tick, bytes: [0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff] });
const NAME = (tick, text) => ({ tick, bytes: [0xff, 0x03, text.length, ...Buffer.from(text, 'ascii')] });
const TEXT = (tick, text) => ({ tick, bytes: [0xff, 0x01, text.length, ...Buffer.from(text, 'ascii')] });
const META = (tick, type, data) => ({ tick, bytes: [0xff, type, data.length, ...data] });

// ---------------------------------------------------------------------------
// 1. Собранные файлы: структура SMF
// ---------------------------------------------------------------------------

test('Poet.mid и RedSector.mid — валидные SMF format 1, 480 PPQ, с названиями дорожек', () => {
  for (const def of SONG_DEFS) {
    const file = path.join(MUSIC_DIR, def.file);
    assert.ok(fs.existsSync(file), `${def.file} должен существовать`);
    const bytes = new Uint8Array(fs.readFileSync(file));
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'MThd');
    const parsed = parseMidi(bytes);
    assert.equal(parsed.format, 1);
    assert.equal(parsed.ppq, PPQ);
    assert.equal(parsed.ppq, 480);
    assert.equal(parsed.title, def.title);
    assert.equal(parsed.tracks.length, def.trackOrder.length + 1);
    assert.equal(parsed.tracks[0].name, def.title);
    assert.equal(parsed.tracks[0].noteCount, 0);
    const srcSong = songs[def.sourceIndex];
    const srcCount = srcSong.notes.length;
    assert.equal(parsed.notes.length, srcCount);
    assert.equal(parsed.warnings.length, 0);
    // Темп и граница цикла
    assert.ok(Math.abs(parsed.bpm - def.bpm) < 0.01, `BPM ${parsed.bpm} ≈ ${def.bpm}`);
    assert.ok(Math.abs(parsed.loopDuration - srcSong.duration) < 0.002);
    assert.equal(parsed.timeSignatures[0].numerator, 4);
    assert.equal(parsed.timeSignatures[0].denominator, 4);
    assert.deepEqual(parsed.tracks[0].markers, ['LOOP_START', 'LOOP_END']);
    // Дорожки: имя, канал, программа, ударные на канале 9
    def.trackOrder.forEach((program, i) => {
      const tr = parsed.tracks[i + 1];
      const tdef = getTrackDef(program);
      assert.equal(tr.name, tdef.name, `дорожка ${i + 1}`);
      assert.equal(tr.channel, tdef.channel);
      if (program === -1) {
        assert.equal(tr.drum, true);
        assert.equal(tr.program, -1);
        assert.ok(tr.notes.every((n) => n.channel === 9 && n.drum && n.program === -1));
        assert.equal(tr.programChanges.length, 0);
      } else {
        assert.equal(tr.drum, false);
        assert.equal(tr.program, program);
        assert.ok(tr.programChanges.length >= 1);
        assert.ok(tr.notes.every((n) => n.program === program && !n.drum));
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 2. Обратное чтение и сверка нот/таймингов с songs.js
// ---------------------------------------------------------------------------

test('Обратное чтение MIDI: количество нот, программы, тики и тайминги совпадают с songs.js', () => {
  for (const def of SONG_DEFS) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(MUSIC_DIR, def.file)));
    const song = songs[def.sourceIndex];
    const check = verifyBuiltSong(bytes, def, song);
    assert.deepEqual(check.errors, [], `ошибки сверки ${def.file}: ${check.errors.join('; ')}`);
    assert.equal(check.ok, true);
    // Прямая независимая проверка счётчиков и таймингов.
    const parsed = check.parsed;
    assert.equal(parsed.notes.length, song.notes.length);
    const srcByProg = new Map();
    for (const n of song.notes) srcByProg.set(n.program, (srcByProg.get(n.program) || 0) + 1);
    for (const [p, count] of srcByProg) {
      assert.equal(parsed.notes.filter((n) => n.program === p).length, count, `program ${p}`);
    }
    // Каждая нота источника имеет пару в MIDI с точностью < 1 мс по старту/длительности.
    assert.ok(check.stats.maxStartErrorMs < 0.8, `старт ${check.stats.maxStartErrorMs} мс`);
    assert.ok(check.stats.maxDurationErrorMs < 1.2, `длительность ${check.stats.maxDurationErrorMs} мс`);
    assert.ok(check.stats.maxEndErrorMs < 1.6, `конец ${check.stats.maxEndErrorMs} мс`);
    assert.ok(check.stats.durationErrorMs < 2, `цикл ${check.stats.durationErrorMs} мс`);
    // Крайние события: самая ранняя нота и самый поздний конец (порядок слияния дорожек
    // в MIDI отличается от порядка источника, поэтому сравниваем времена и наличие пары).
    const firstSrc = song.notes.reduce((a, b) => (b.time < a.time ? b : a));
    const firstMidi = parsed.notes.reduce((a, b) => (b.time < a.time ? b : a));
    assert.ok(Math.abs(firstMidi.time - firstSrc.time) < 0.001);
    assert.ok(parsed.notes.some((n) => n.program === firstSrc.program && n.note === firstSrc.note && Math.abs(n.time - firstSrc.time) < 0.001));
    const lastEndSrc = Math.max(...song.notes.map((n) => n.time + n.duration));
    const lastEndMidi = Math.max(...parsed.notes.map((n) => n.time + n.duration));
    assert.ok(Math.abs(lastEndMidi - lastEndSrc) < 0.002);
  }
});

test('Сборщик воспроизводим: buildMidiForSong даёт байт-в-байт те же файлы', () => {
  for (const def of SONG_DEFS) {
    const song = songs[def.sourceIndex];
    const built = buildMidiForSong(def, song);
    const onDisk = new Uint8Array(fs.readFileSync(path.join(MUSIC_DIR, def.file)));
    assert.equal(Buffer.compare(Buffer.from(built.bytes), Buffer.from(onDisk)), 0, `${def.file} отличается от пересборки`);
    assert.equal(built.expected.noteCount, song.notes.length);
  }
});

test('verifyBuiltSong ловит расхождение (удалённая нота)', () => {
  const def = SONG_DEFS[0];
  const song = songs[def.sourceIndex];
  const bytes = new Uint8Array(fs.readFileSync(path.join(MUSIC_DIR, def.file)));
  const broken = { ...song, notes: song.notes.slice(0, -1) };
  const check = verifyBuiltSong(bytes, def, broken);
  assert.equal(check.ok, false);
  assert.ok(check.errors.some((e) => /нот|событие/.test(e)), `ожидалась ошибка по нотам: ${check.errors}`);
});

// ---------------------------------------------------------------------------
// 3. Парсер: running status, tempo map, note-on/off, барабаны
// ---------------------------------------------------------------------------

test('Парсер: running status для note-on/note-off (format 0)', () => {
  const bytes = smf([[
    TEMPO(0, 500000),
    { tick: 0, bytes: [0xc0, 30] },             // program 30
    { tick: 0, bytes: [0x90, 60, 100] },        // note on 60
    { tick: 480, bytes: [62, 80] },             // running status 0x90 → note on 62
    { tick: 960, bytes: [0x80, 60, 0] },        // note off 60
    { tick: 960, bytes: [62, 0] },              // running status 0x80 → note off 62
    EOT(1440),
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(parsed.format, 0);
  assert.equal(parsed.notes.length, 2);
  const n60 = parsed.notes.find((n) => n.note === 60);
  const n62 = parsed.notes.find((n) => n.note === 62);
  assert.equal(n60.program, 30);
  assert.ok(Math.abs(n60.time - 0) < 1e-9);
  assert.ok(Math.abs(n60.duration - 1.0) < 1e-9); // 960 тиков при 500000 мкс = 1 с
  assert.ok(Math.abs(n62.time - 0.5) < 1e-9);
  assert.ok(Math.abs(n62.duration - 0.5) < 1e-9);
  assert.ok(Math.abs(parsed.duration - 1.5) < 1e-9);
  assert.equal(parsed.tracks[0].program, 30);
  assert.equal(parsed.tracks[0].channel, 0);
});

test('Парсер: data-байт без running status — ошибка', () => {
  const bytes = smf([[
    TEMPO(0, 500000),
    { tick: 0, bytes: [60, 100] }, // нет статуса
    EOT(480),
  ]], { format: 0 });
  assert.throws(() => parseMidi(bytes), MidiParseError);
});

test('Парсер: tempo map с двумя темпами', () => {
  const bytes = smf([[
    TEMPO(0, 500000),                            // 120 BPM
    { tick: 0, bytes: [0x90, 60, 100] },
    { tick: 480, bytes: [0x80, 60, 0] },          // 0.5 с
    TEMPO(480, 250000),                           // 240 BPM
    { tick: 480, bytes: [0x90, 64, 100] },
    { tick: 960, bytes: [0x80, 64, 0] },          // ещё 0.25 с
    EOT(1440),                                    // ещё 0.25 с
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(parsed.tempos.length, 2);
  assert.equal(parsed.tempos[0].tick, 0);
  assert.equal(parsed.tempos[0].time, 0);
  assert.equal(parsed.tempos[0].microseconds, 500000);
  assert.equal(parsed.tempos[1].tick, 480);
  assert.ok(Math.abs(parsed.tempos[1].time - 0.5) < 1e-9);
  assert.equal(parsed.tempos[1].microseconds, 250000);
  assert.ok(Math.abs(parsed.bpm - 120) < 1e-9);
  const a = parsed.notes.find((n) => n.note === 60);
  const b = parsed.notes.find((n) => n.note === 64);
  assert.ok(Math.abs(a.time - 0) < 1e-9 && Math.abs(a.duration - 0.5) < 1e-9);
  assert.ok(Math.abs(b.time - 0.5) < 1e-9 && Math.abs(b.duration - 0.25) < 1e-9);
  // 0.5 с (120 BPM) + 0.25 с (нота при 240 BPM) + 0.25 с (хвост до EOT при 240 BPM) = 1.0 с
  assert.ok(Math.abs(parsed.duration - 1.0) < 1e-9);
});

test('Парсер: барабаны (канал 9), note-on velocity 0 = note-off', () => {
  const bytes = smf([[
    TEMPO(0, 500000),
    { tick: 0, bytes: [0xc0, 27] },
    { tick: 0, bytes: [0x99, 36, 110] },          // kick на канале 9
    { tick: 0, bytes: [0x90, 60, 90] },           // мелодия на канале 0
    { tick: 240, bytes: [0x99, 36, 0] },          // velocity 0 → note-off kick
    { tick: 240, bytes: [0x99, 38, 100] },        // snare
    { tick: 480, bytes: [0x90, 60, 0] },          // velocity 0 → note-off мелодии
    { tick: 480, bytes: [0x99, 38, 0] },
    EOT(720),
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(DRUM_CHANNEL, 9);
  const drums = parsed.notes.filter((n) => n.drum);
  const mel = parsed.notes.filter((n) => !n.drum);
  assert.equal(drums.length, 2);
  assert.equal(mel.length, 1);
  assert.ok(drums.every((n) => n.channel === 9 && n.program === -1));
  assert.equal(drums.find((n) => n.note === 36).velocity, 110);
  assert.ok(Math.abs(drums.find((n) => n.note === 36).duration - 0.25) < 1e-9);
  assert.ok(Math.abs(drums.find((n) => n.note === 38).duration - 0.25) < 1e-9);
  assert.equal(mel[0].program, 27);
  assert.ok(Math.abs(mel[0].duration - 0.5) < 1e-9);
  assert.deepEqual(parsed.programs, [27]);
});

test('Парсер: FIFO-пары для перекрывающихся нот одной высоты', () => {
  // on(0), on(240), off(480), off(720) → (0, 480) и (240, 480)
  const bytes = smf([[
    TEMPO(0, 500000),
    { tick: 0, bytes: [0x90, 60, 100] },
    { tick: 240, bytes: [0x90, 60, 80] },
    { tick: 480, bytes: [0x80, 60, 0] },
    { tick: 720, bytes: [0x80, 60, 0] },
    EOT(960),
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(parsed.notes.length, 2);
  const sorted = parsed.notes.slice().sort((a, b) => a.time - b.time);
  assert.equal(sorted[0].velocity, 100);
  assert.equal(sorted[1].velocity, 80);
  assert.ok(Math.abs(sorted[0].duration - 0.5) < 1e-9);
  assert.ok(Math.abs(sorted[1].duration - 0.5) < 1e-9);
  assert.equal(parsed.warnings.length, 0);
});

test('Парсер: незакрытые ноты и note-off без note-on дают предупреждения', () => {
  const bytes = smf([[
    TEMPO(0, 500000),
    { tick: 0, bytes: [0x80, 60, 0] },     // лишний off
    { tick: 0, bytes: [0x90, 64, 100] },   // on без off
    EOT(480),
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(parsed.notes.length, 1);
  assert.ok(parsed.warnings.length >= 2);
  assert.ok(parsed.warnings.some((w) => /note-off без note-on/.test(w)));
  assert.ok(parsed.warnings.some((w) => /note-on без note-off/.test(w)));
  assert.ok(Math.abs(parsed.notes[0].duration - 0.5) < 1e-9);
});

test('Парсер: мета-события, sysex и неизвестные channel messages не ломают разбор', () => {
  const bytes = smf([[
    NAME(0, 'TestSong'),
    TEXT(0, 'hello'),
    TEMPO(0, 500000),
    META(0, 0x58, [4, 2, 24, 8]),
    { tick: 0, bytes: [0xf0, 0x03, 0x7e, 0x7f, 0xf7] }, // sysex
    { tick: 0, bytes: [0xc0, 29] },
    { tick: 0, bytes: [0xb0, 7, 100] },                 // CC
    { tick: 0, bytes: [0xb0, 10, 64] },
    { tick: 0, bytes: [0xe0, 0x00, 0x40] },             // pitch bend
    { tick: 0, bytes: [0xd0, 0x40] },                   // channel pressure
    { tick: 0, bytes: [0xa0, 60, 0x20] },               // poly aftertouch
    { tick: 0, bytes: [0x90, 60, 100] },
    { tick: 480, bytes: [0x80, 60, 0] },
    EOT(960),
  ]], { format: 0 });
  const parsed = parseMidi(bytes);
  assert.equal(parsed.title, 'TestSong');
  assert.equal(parsed.notes.length, 1);
  assert.equal(parsed.notes[0].program, 29);
  assert.equal(parsed.tracks[0].texts[0], 'hello');
  assert.equal(parsed.timeSignatures[0].numerator, 4);
  assert.equal(parsed.timeSignatures[0].denominator, 4);
});

test('Парсер: ошибки на битых/SMPTE/неподдерживаемых файлах', () => {
  assert.throws(() => parseMidi(new Uint8Array([1, 2, 3])), MidiParseError);
  assert.throws(() => parseMidi(new Uint8Array([...Buffer.from('NOPE'), 0, 0, 0, 6, 0, 1, 0, 1, 1, 0xe0])), MidiParseError);
  // SMPTE division (старший бит = 1)
  const smpte = new Uint8Array([
    ...Buffer.from('MThd'), 0, 0, 0, 6, 0, 1, 0, 1, 0xe7, 0x28,
    ...Buffer.from('MTrk'), 0, 0, 0, 4, 0, 0xff, 0x2f, 0x00,
  ]);
  assert.throws(() => parseMidi(smpte), /SMPTE/);
  // Обрезанный трек
  const trunc = new Uint8Array([
    ...Buffer.from('MThd'), 0, 0, 0, 6, 0, 1, 0, 1, 0x01, 0xe0,
    ...Buffer.from('MTrk'), 0, 0, 0, 20, 0, 0x90, 0x3c, 0x64,
  ]);
  assert.throws(() => parseMidi(trunc), MidiParseError);
});

test('Вспомогательные функции: midiNoteToFrequency', () => {
  assert.ok(Math.abs(midiNoteToFrequency(69) - 440) < 1e-9);
  assert.ok(Math.abs(midiNoteToFrequency(81) - 880) < 1e-9);
  assert.ok(Math.abs(midiNoteToFrequency(57) - 220) < 1e-9);
  assert.equal(DEFAULT_PPQ, 480);
});
