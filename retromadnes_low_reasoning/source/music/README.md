# Исходник музыки

`songs.js` — предоставленные музыкальные события двух композиций Retro Madness:

* `songs[0]` — **Poet** (меню): 210.000168 с, 144 BPM, 3799 нот; clean/overdrive/distortion гитары,
  finger-бас, strings, choir, ударные.
* `songs[1]` — **RedSector** (заезд): 147.272688 с, 176 BPM, 4927 нот; distortion/overdrive гитары,
  pick-бас, choir, ударные.

Формат события: `[время_с, midi_нота, velocity, длительность_с, программа]`; `program = -1` — ударные.
Никакие ноты не дописывались: из этих событий детерминированно собираются
`assets/music/Poet.mid` и `assets/music/RedSector.mid` (Standard MIDI File format 1, 480 PPQ).

Пересобрать MIDI и проверить обратное чтение:

```powershell
node tools/audio/build-midi.mjs
node tools/audio/build-midi.mjs --verify --quiet
node --test tests/audio/midi.test.mjs
```

Скрипты (`tools/audio/`) сами находят `source/music/songs.js`; старый путь `_ref_site/songs.js`
поддерживается как запасной. Проверка MIDI подтверждает 3799 и 4927 нот и совпадение таймингов
(максимальная ошибка < 1 мс). Синтез и микширование описаны в `tools/audio/README.md`.
