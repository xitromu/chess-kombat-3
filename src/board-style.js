(function(root) {
  'use strict';
  // Палитры поля и наборы фигур (настройки → «Доска и фигуры»).
  // Спокойные схемы по мотивам Lichess/Chess.com: зелёная, дерево, синяя, турнирная, морская, графит, олива.
  // Модуль чистый: цвета, выбор и применение CSS-переменных к любой доске; без DOM-обязательств.

  const THEMES = Object.freeze([
    Object.freeze({ id: 'confetti', name: 'Мятная', light: '#ffe9b0', dark: '#3f9c8f' }),
    Object.freeze({ id: 'green', name: 'Зелёная', light: '#eeeed2', dark: '#769656' }),
    Object.freeze({ id: 'wood', name: 'Дерево', light: '#f0d9b5', dark: '#b58863' }),
    Object.freeze({ id: 'blue', name: 'Синяя', light: '#dee3e6', dark: '#8ca2ad' }),
    Object.freeze({ id: 'tournament', name: 'Турнирная', light: '#e9edf2', dark: '#7d95ab' }),
    Object.freeze({ id: 'icysea', name: 'Морская', light: '#dfeef5', dark: '#7aa9c7' }),
    Object.freeze({ id: 'graphite', name: 'Графит', light: '#e8e8e8', dark: '#8f969e' }),
    Object.freeze({ id: 'olive', name: 'Олива', light: '#e8e4c9', dark: '#8a9a5b' })
  ]);

  const PIECE_STYLES = Object.freeze([
    Object.freeze({ id: 'classic', name: 'Классика' }),
    Object.freeze({ id: 'soft', name: 'Мягкие' }),
    Object.freeze({ id: 'strict', name: 'Строгие' })
  ]);

  let active = null;

  function shopModule() {
    const ns = root.ChessKombat;
    if (ns && ns.Shop) return ns.Shop;
    if (typeof require === 'function') {
      try {
        const loaded = require('../shop.js');
        if (loaded) return loaded;
      } catch (error) { /* магазин ещё не подключён — работают только свободные палитры */ }
    }
    return null;
  }

  function freeTheme(key) {
    for (const theme of THEMES) if (theme.id === key) return theme;
    return null;
  }

  function resolveTheme(value) {
    const raw = value === undefined || value === null ? '' : String(value).trim();
    const key = raw.replace(/^theme-/, '');
    const free = freeTheme(key);
    if (free) return { key: free.id, value: free.id, name: free.name, light: free.light, dark: free.dark, free: true };
    const Shop = shopModule();
    const colors = Shop && Shop.THEME_COLORS && typeof Shop.THEME_COLORS === 'object' ? Shop.THEME_COLORS : null;
    if (colors && colors[key] && typeof colors[key] === 'object' && colors[key].light && colors[key].dark) {
      const item = Shop && typeof Shop.byId === 'function' ? Shop.byId('theme-' + key) : null;
      return {
        key: key,
        value: item ? item.id : 'theme-' + key,
        name: item && item.name ? item.name : key,
        light: String(colors[key].light),
        dark: String(colors[key].dark),
        free: false
      };
    }
    const fallback = THEMES[0];
    return { key: fallback.id, value: fallback.id, name: fallback.name, light: fallback.light, dark: fallback.dark, free: true };
  }

  function pieceStyle(value) {
    const id = value === undefined || value === null ? '' : String(value).trim();
    for (const style of PIECE_STYLES) if (style.id === id) return style.id;
    return 'classic';
  }

  function pieceStyleName(value) {
    const id = pieceStyle(value);
    const style = PIECE_STYLES.find(item => item.id === id);
    return style ? style.name : 'Классика';
  }

  // Применить палитру к элементу доски (боевая, загон, просмотр, предпросмотр).
  function applyTo(element, value) {
    const resolved = resolveTheme(value);
    if (!element) return resolved;
    if (element.dataset) element.dataset.theme = resolved.key;
    if (element.style && typeof element.style.setProperty === 'function') {
      element.style.setProperty('--sq-light', resolved.light);
      element.style.setProperty('--sq-dark', resolved.dark);
    }
    return resolved;
  }

  // Активная палитра для просмотровых досок (промотка, разбор, атлас, знакомство).
  function setActiveTheme(value) {
    active = resolveTheme(value);
    return active;
  }

  function activeColors() {
    return active || resolveTheme('confetti');
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.BoardStyle = Object.freeze({
    THEMES: THEMES,
    PIECE_STYLES: PIECE_STYLES,
    resolveTheme: resolveTheme,
    pieceStyle: pieceStyle,
    pieceStyleName: pieceStyleName,
    applyTo: applyTo,
    setActiveTheme: setActiveTheme,
    activeColors: activeColors
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ChessKombat.BoardStyle;
})(globalThis);
