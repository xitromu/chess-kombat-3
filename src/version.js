(function(root) {
  'use strict';
  // Единая версия игры для интерфейса (экран «Настройки», верхняя строка).
  const VERSION = '1.8.1';
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Version = VERSION;
  if (typeof module !== 'undefined' && module.exports) module.exports = VERSION;
})(globalThis);
