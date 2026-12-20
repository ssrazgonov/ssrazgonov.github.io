# Артефакты аудио-тестов

- `smoke.json` — результат финального лёгкого браузерного smoke-прогона
  (`node retro-madness/tools/audio/smoke.mjs`): форма API, pre-unlock/unlock, меню/заезд,
  пауза/резюм, переход петли, SFX, гул двигателя, два 6-секундных офлайн-фрагмента
  (пик/RMS/клиппинг/спектр), `smokePassed: true`.

Остальные файлы (`report.json`, `summary.json`, `*.wav`, `spectrogram_*.png`,
`independent_*.json`, `browser-console.log`) создаёт только опциональный тяжёлый тест
`tests/audio/browser.test.mjs` при `AUDIO_FULL_TEST=1`. В этом окружении полный прогон
не завершился (headless Chrome зависал на серии тяжёлых офлайн-рендеров), поэтому
этих файлов здесь нет. Подробности и команды — в `tests/audio/README.md` и
`tools/audio/README.md`.
