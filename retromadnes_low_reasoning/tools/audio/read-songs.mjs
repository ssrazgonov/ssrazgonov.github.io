// Чтение исходных композиций из source/music/songs.js (только для инструментов и тестов).
// Если локального файла нет (например, инструмент запущен в старой раскладке), ищем
// _ref_site/songs.js в одном из родительских каталогов.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = path.resolve(HERE, '..', '..');
export const WORKSPACE_ROOT = path.dirname(PROJECT_ROOT);

/** Ищет каталог, где лежит исходник песен: сначала source/music, затем _ref_site. */
export function findWorkspaceRoot(startDir = PROJECT_ROOT) {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'source', 'music', 'songs.js'))) return dir;
    if (fs.existsSync(path.join(dir, '_ref_site', 'songs.js'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('Не найден source/music/songs.js — проверьте комплектность проекта');
}

function resolveSongsJs() {
  let dir = PROJECT_ROOT;
  for (let i = 0; i < 8; i++) {
    const local = path.join(dir, 'source', 'music', 'songs.js');
    if (fs.existsSync(local)) return local;
    const legacy = path.join(dir, '_ref_site', 'songs.js');
    if (fs.existsSync(legacy)) return legacy;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('Не найден source/music/songs.js — проверьте комплектность проекта');
}

export const SONGS_JS = resolveSongsJs();

/**
 * Возвращает массив песен: [ [duration, [[time, note, velocity, duration, program], ...]], ... ].
 * Формат файла: `const songs=[[...],[...]];`.
 */
export function loadSongs() {
  const src = fs.readFileSync(SONGS_JS, 'utf8');
  const m = src.match(/const\s+songs\s*=\s*(\[\[.*\]\])\s*;?\s*$/s);
  if (!m) throw new Error(`Не удалось разобрать const songs=... в ${SONGS_JS}`);
  const songs = JSON.parse(m[1]);
  if (!Array.isArray(songs) || songs.length < 2) throw new Error('Ожидались две композиции в songs.js');
  for (const [i, song] of songs.entries()) {
    if (!Array.isArray(song) || song.length !== 2 || !Array.isArray(song[1])) {
      throw new Error(`Некорректная структура song ${i}`);
    }
    for (const ev of song[1]) {
      if (!Array.isArray(ev) || ev.length !== 5 || ev.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        throw new Error(`Некорректное событие в song ${i}: ${JSON.stringify(ev)}`);
      }
    }
  }
  return songs;
}

/** Удобное представление: { index, duration, notes:[{time,note,velocity,duration,program}] }. */
export function loadSongObjects() {
  return loadSongs().map(([duration, events], index) => ({
    index,
    duration,
    notes: events.map(([time, note, velocity, dur, program]) => ({ time, note, velocity, duration: dur, program })),
  }));
}
