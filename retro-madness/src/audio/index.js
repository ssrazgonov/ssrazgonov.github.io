// Retro Madness — публичный API звуковой подсистемы.
//
// Контракт (docs/CONTRACT.md, раздел 4):
//   export async function createAudio({ basePath = './assets/music/' } = {})
//     → { unlock, playMusic, stopMusic, pauseMusic, resumeMusic,
//         setMusicVolume, setSfxVolume, sfx, setEngine, getState }
//
// Создание audio-контекста откладывается до unlock() (жест пользователя).
// Загрузка и разбор Poet.mid / RedSector.mid выполняются сразу при вызове createAudio.
//
// Для демо-страницы audio-test.html и автотестов к возвращаемому объекту добавлено
// НЕПЕРЕЧИСЛЯЕМОЕ свойство __debug (Object.keys его не видит): доступ к анализаторам,
// позиции планировщика и офлайн-рендеру. Игровой код должен пользоваться только
// методами контракта.

import { createAudioEngine } from './engine.js';

export async function createAudio({ basePath = './assets/music/' } = {}) {
  const { api, debug } = await createAudioEngine({ basePath });
  // Неперечисляемые внутренние помощники (не входят в контракт и в Object.keys):
  //  • __debug — диагностика/офлайн-рендер для audio-test.html и тестов;
  //  • stopEngine — необязательный хук, который main.js вызывает через ?. при
  //    сворачивании вкладки (глушит гул двигателя).
  Object.defineProperty(api, '__debug', {
    value: debug,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  Object.defineProperty(api, 'stopEngine', {
    value: () => api.setEngine(false, 0),
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return api;
}
