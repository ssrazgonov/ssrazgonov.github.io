// Retro Madness — описание композиций для сборки MIDI и проверок.
// Источник событий: source/music/songs.js (song 0 = Poet, song 1 = RedSector).
// В events [time, midiNote, velocity, duration, program]; program = -1 — ударные.
// Program — 0-based GM: 27 clean guitar, 29 overdrive guitar, 30 distortion guitar,
// 33 finger bass, 34 pick bass, 48 strings, 53 voice oohs.

export const PPQ = 480;
export const DRUM_CHANNEL = 9;

// Каналы и дорожки. Используются и сборщиком MIDI, и тестами.
// channel: MIDI-канал (0-based); pan: -1..1; volume/reverb/chorus — значения CC (0..127).
export const TRACK_DEFS = {
  [-1]: { name: 'Drums', short: 'drums', channel: DRUM_CHANNEL, pan: 0, volume: 118, reverb: 22, chorus: 0 },
  27: { name: 'Clean Guitar', short: 'clean', channel: 0, pan: -0.38, volume: 96, reverb: 68, chorus: 74 },
  29: { name: 'Lead Guitar', short: 'lead', channel: 1, pan: 0.22, volume: 108, reverb: 55, chorus: 0 },
  30: { name: 'Rhythm Guitar', short: 'rhythm', channel: 2, pan: -0.28, volume: 112, reverb: 28, chorus: 0 },
  33: { name: 'Finger Bass', short: 'finger_bass', channel: 3, pan: 0, volume: 112, reverb: 0, chorus: 0 },
  34: { name: 'Pick Bass', short: 'pick_bass', channel: 4, pan: 0, volume: 112, reverb: 0, chorus: 0 },
  48: { name: 'Strings', short: 'strings', channel: 5, pan: 0.34, volume: 86, reverb: 90, chorus: 70 },
  53: { name: 'Choir', short: 'choir', channel: 6, pan: -0.16, volume: 88, reverb: 90, chorus: 70 },
};

// Порядок дорожек в файле: сначала дирижёрская, затем trackOrder.
export const SONG_DEFS = [
  {
    mode: 'menu',
    file: 'Poet.mid',
    title: 'Poet',
    subtitle: 'menu theme',
    sourceIndex: 0,
    bpm: 144,
    trackOrder: [-1, 33, 30, 29, 27, 48, 53],
  },
  {
    mode: 'race',
    file: 'RedSector.mid',
    title: 'RedSector',
    subtitle: 'race theme',
    sourceIndex: 1,
    bpm: 176,
    trackOrder: [-1, 34, 30, 29, 53],
  },
];

export function getTrackDef(program) {
  const def = TRACK_DEFS[program];
  if (!def) throw new Error(`Нет описания дорожки для program=${program}`);
  return def;
}

export function getSongDef(modeOrFile) {
  const def = SONG_DEFS.find((s) => s.mode === modeOrFile || s.file === modeOrFile || s.title === modeOrFile);
  if (!def) throw new Error(`Неизвестная песня: ${modeOrFile}`);
  return def;
}

// Вспомогательное: сгруппировать события источника по дорожкам.
export function groupByProgram(events) {
  const map = new Map();
  for (const ev of events) {
    const p = ev[4];
    let list = map.get(p);
    if (!list) { list = []; map.set(p, list); }
    list.push(ev);
  }
  return map;
}
