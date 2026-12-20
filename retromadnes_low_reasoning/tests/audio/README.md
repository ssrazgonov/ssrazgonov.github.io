# Тесты звуковой подсистемы Retro Madness

Из корня рабочей папки (`default-workspace`):

```powershell
$node = 'C:\Users\ssraz\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'

# 1. MIDI-парсер, сборщик SMF, обратное чтение и сверка с source/music/songs.js (~0.3 с) — 13/13 OK
& $node --test retro-madness/tests/audio/midi.test.mjs

# 2. Быстрый браузерный smoke финальной сборки (~20–30 с, headless Chrome) — SMOKE OK
& $node retro-madness/tools/audio/smoke.mjs

# 3. Всё безопасное по умолчанию (browser.test.mjs пропускается, т.к. он тяжёлый):
#    13 pass, 1 skipped. Важно: в Node 24 на Windows аргумент-папка не работает — нужен glob.
& $node --test "retro-madness/tests/audio/*.test.mjs"

# 4. ОПЦИОНАЛЬНО: полный тяжёлый браузерный тест (~1.5–3 мин; в этом окружении НЕ завершился)
$env:AUDIO_FULL_TEST = '1'
& $node --test retro-madness/tests/audio/browser.test.mjs
```

## Что где

- `midi.test.mjs` — 13 тестов: структура SMF (format 1, 480 PPQ, имена дорожек, каналы, program change,
  барабаны на канале 9), 3799/4927 нот, тайминги (<1 мс), running status, tempo map, FIFO-пары,
  ошибки парсера, детерминированность сборки, обнаружение расхождений.
- `tools/audio/smoke.mjs` — лёгкий браузерный smoke: форма API, pre-unlock, unlock, меню/заезд,
  пауза/резюм, `seek(146)` → переход петли, 4 SFX, гул двигателя, 2 офлайн-фрагмента по 6 с
  (пики/клиппинг/RMS/спектр), ошибки консоли. Пишет `artifacts/smoke.json`.
- `browser.test.mjs` — **опциональный тяжёлый тест** (по умолчанию пропускается): API, полный realtime,
  тяжёлая офлайн-диагностика (`tools/audio/diagnostics.mjs`: миксы, соло-шины, петля, все 18 SFX,
  худший случай, штатные громкости 0.7/0.8), WAV-артефакты, независимый разбор WAV питоновским
  `tools/audio/analyze_render.py` и спектрограммы.
  **Статус в этом окружении:** до конца не доведён — headless Chrome зависал/не укладывался в таймаут
  на серии тяжёлых офлайн-рендеров (3.5+ мин). Поэтому тест сделан opt-in (`AUDIO_FULL_TEST=1`),
  а его артефакты в поставку не входят. Обязательные проверки — `midi.test.mjs`, `smoke.mjs`,
  демо-страница и живая проверка в игре.

Сервер `http://127.0.0.1:8081` smoke и полный тест поднимают сами, если он не запущен (нужен `python` в PATH).
Переменные окружения: `CHROME_PATH`, `AUDIO_TEST_PORT`, `PYTHON`.

## Артефакты

- `artifacts/smoke.json` — есть: результаты финального smoke-прогона (realtime-замеры, офлайн-фрагменты
  Poet/RedSector, пики/RMS/спектр, `smokePassed: true`).
- `report.json`, `summary.json`, `*.wav`, `spectrogram_*.png`, `independent_*.json`, `browser-console.log` —
  создаются только опциональным полным тестом `browser.test.mjs` (`AUDIO_FULL_TEST=1`); в текущей
  поставке отсутствуют, т.к. полный прогон в этом окружении не завершился.
