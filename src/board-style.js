(function(root) {
  'use strict';
  // Палитры и текстуры поля + наборы фигур (настройки → «Доска и фигуры»).
  // Цветные схемы по мотивам Lichess/Chess.com, плюс материалы: дерево, мрамор, камень, кожа.
  // Модуль чистый: данные, выбор и применение CSS-переменных к любой доске.

  const WOOD_LIGHT = 'repeating-linear-gradient(94deg, rgba(120,72,36,.14) 0 2px, transparent 2px 9px), repeating-linear-gradient(2deg, rgba(255,255,255,.12) 0 2px, transparent 2px 13px), linear-gradient(135deg,#f1d9ae,#e3c084)';
  const WOOD_DARK = 'repeating-linear-gradient(92deg, rgba(45,22,8,.20) 0 2px, transparent 2px 8px), repeating-linear-gradient(-2deg, rgba(255,214,150,.10) 0 2px, transparent 2px 12px), linear-gradient(135deg,#b98252,#915731)';
  const MARBLE_LIGHT = 'repeating-linear-gradient(115deg, rgba(130,140,150,.16) 0 1px, transparent 1px 17px), radial-gradient(ellipse at 25% 30%, rgba(255,255,255,.85), transparent 55%), linear-gradient(135deg,#f7f5ee,#e5e1d7)';
  const MARBLE_DARK = 'repeating-linear-gradient(110deg, rgba(255,255,255,.16) 0 1px, transparent 1px 19px), radial-gradient(ellipse at 70% 65%, rgba(180,220,205,.22), transparent 55%), linear-gradient(135deg,#4b7168,#34544d)';
  const STONE_LIGHT = 'repeating-linear-gradient(45deg, rgba(255,255,255,.14) 0 2px, transparent 2px 7px), repeating-linear-gradient(-45deg, rgba(40,48,50,.10) 0 1px, transparent 1px 6px), linear-gradient(135deg,#e4e2da,#cdcac1)';
  const STONE_DARK = 'repeating-linear-gradient(45deg, rgba(255,255,255,.08) 0 2px, transparent 2px 7px), repeating-linear-gradient(-45deg, rgba(15,20,22,.22) 0 1px, transparent 1px 6px), linear-gradient(135deg,#8b9290,#676f6e)';
  const LEATHER_LIGHT = 'repeating-linear-gradient(35deg, rgba(120,80,50,.06) 0 2px, transparent 2px 6px), repeating-linear-gradient(-35deg, rgba(255,255,255,.14) 0 1px, transparent 1px 5px), linear-gradient(135deg,#f3e6d2,#e4d2b4)';
  const LEATHER_DARK = 'repeating-linear-gradient(35deg, rgba(40,12,8,.14) 0 2px, transparent 2px 6px), repeating-linear-gradient(-35deg, rgba(255,200,170,.08) 0 1px, transparent 1px 5px), linear-gradient(135deg,#9b5647,#7a3d31)';

  const THEMES = Object.freeze([
    Object.freeze({ id: 'confetti', name: 'Мятная', light: '#ffe9b0', dark: '#3f9c8f' }),
    Object.freeze({ id: 'green', name: 'Зелёная', light: '#eeeed2', dark: '#769656' }),
    Object.freeze({ id: 'wood', name: 'Дерево', light: '#edd2a4', dark: '#b17a4b', lightBg: WOOD_LIGHT, darkBg: WOOD_DARK, texture: true }),
    Object.freeze({ id: 'blue', name: 'Синяя', light: '#dee3e6', dark: '#8ca2ad' }),
    Object.freeze({ id: 'tournament', name: 'Турнирная', light: '#e9edf2', dark: '#7d95ab' }),
    Object.freeze({ id: 'icysea', name: 'Морская', light: '#dfeef5', dark: '#7aa9c7' }),
    Object.freeze({ id: 'graphite', name: 'Графит', light: '#e8e8e8', dark: '#8f969e' }),
    Object.freeze({ id: 'olive', name: 'Олива', light: '#e8e4c9', dark: '#8a9a5b' }),
    Object.freeze({ id: 'marble', name: 'Мрамор', light: '#f1efe8', dark: '#3e625a', lightBg: MARBLE_LIGHT, darkBg: MARBLE_DARK, texture: true }),
    Object.freeze({ id: 'stone', name: 'Камень', light: '#d9d7d0', dark: '#7e8584', lightBg: STONE_LIGHT, darkBg: STONE_DARK, texture: true }),
    Object.freeze({ id: 'leather', name: 'Кожа', light: '#efe0c8', dark: '#8b4a3c', lightBg: LEATHER_LIGHT, darkBg: LEATHER_DARK, texture: true })
  ]);

  const PIECE_STYLES = Object.freeze([
    Object.freeze({ id: 'classic', name: 'Классика' }),
    Object.freeze({ id: 'soft', name: 'Мягкие' }),
    Object.freeze({ id: 'wood', name: 'Деревянные' }),
    Object.freeze({ id: 'stone', name: 'Каменные' }),
    Object.freeze({ id: 'volume', name: '3D-игрушки' })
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
    if (free) {
      return {
        key: free.id, value: free.id, name: free.name,
        light: free.light, dark: free.dark,
        lightBg: free.lightBg || free.light, darkBg: free.darkBg || free.dark,
        texture: free.texture === true, free: true
      };
    }
    const Shop = shopModule();
    const colors = Shop && Shop.THEME_COLORS && typeof Shop.THEME_COLORS === 'object' ? Shop.THEME_COLORS : null;
    if (colors && colors[key] && typeof colors[key] === 'object' && colors[key].light && colors[key].dark) {
      const item = Shop && typeof Shop.byId === 'function' ? Shop.byId('theme-' + key) : null;
      const light = String(colors[key].light);
      const dark = String(colors[key].dark);
      return {
        key: key,
        value: item ? item.id : 'theme-' + key,
        name: item && item.name ? item.name : key,
        light, dark, lightBg: light, darkBg: dark, texture: false,
        free: false
      };
    }
    const fallback = THEMES[0];
    return {
      key: fallback.id, value: fallback.id, name: fallback.name,
      light: fallback.light, dark: fallback.dark,
      lightBg: fallback.light, darkBg: fallback.dark, texture: false, free: true
    };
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

  // Применить палитру/текстуру к элементу доски (боевая, загон, просмотр, предпросмотр).
  function applyTo(element, value) {
    const resolved = resolveTheme(value);
    if (!element) return resolved;
    if (element.dataset) element.dataset.theme = resolved.key;
    if (element.style && typeof element.style.setProperty === 'function') {
      element.style.setProperty('--sq-light', resolved.light);
      element.style.setProperty('--sq-dark', resolved.dark);
      element.style.setProperty('--sq-light-bg', resolved.lightBg);
      element.style.setProperty('--sq-dark-bg', resolved.darkBg);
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
