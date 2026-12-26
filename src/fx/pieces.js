(function(root) {
  'use strict';
  // Работа 3D: «фантастические фигуры» — 10 скинов армии босса (docs/briefs/3d.md, docs/TZ.md §10).
  // Только косметика: 6 общих силуэтов (p-*) + палитра вида + накладка-«морда» (face-*) из SVG-спрайта
  // src/shell.html. Цвет вида передаётся через style.color клетки (заливка силуэта — currentColor).
  // Свои фигуры (без класса foe-piece) не трогаем; aria-label клетки ставит src/ui/board.js и мы его не меняем.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SPECIES_COUNT = 10;

  // Палитра видов 1…10 — те же цвета, что были у жетонов боссов.
  const PALETTE = Object.freeze({
    1: '#8a5cf6', 2: '#27b376', 3: '#ff5a47', 4: '#2f8ff0', 5: '#ffc23c',
    6: '#ff7eb0', 7: '#7a8c99', 8: '#b98cff', 9: '#2fb7a5', 10: '#e39a12'
  });

  // Глифы Юникода (src/ui/board.js) → символ силуэта; обе стороны (чёрные и белые) — один силуэт.
  const SHAPES = Object.freeze({
    '♟': 'p-pawn', '♙': 'p-pawn',
    '♞': 'p-knight', '♘': 'p-knight',
    '♝': 'p-bishop', '♗': 'p-bishop',
    '♜': 'p-rook', '♖': 'p-rook',
    '♛': 'p-queen', '♕': 'p-queen',
    '♚': 'p-king', '♔': 'p-king'
  });

  const SYMBOLS = Object.freeze([
    'c-pawn', 'c-knight', 'c-bishop', 'c-rook', 'c-queen', 'c-king',
    'm-pawn', 'm-knight', 'm-bishop', 'm-rook', 'm-queen', 'm-king',
    'w-pawn', 'w-knight', 'w-bishop', 'w-rook', 'w-queen', 'w-king',
    's-pawn', 's-knight', 's-bishop', 's-rook', 's-queen', 's-king',
    'v-pawn', 'v-knight', 'v-bishop', 'v-rook', 'v-queen', 'v-king',
    'p-pawn', 'p-knight', 'p-bishop', 'p-rook', 'p-queen', 'p-king',
    'face-1', 'face-2', 'face-3', 'face-4', 'face-5', 'face-6', 'face-7', 'face-8', 'face-9', 'face-10'
  ]);

  // Наборы фигур для настроек: классика (c-*), мягкие (m-*), деревянные (w-*),
  // каменные (s-*), 3D-игрушки (v-*).
  const STYLE_PREFIX = Object.freeze({ classic: 'c', soft: 'm', wood: 'w', stone: 's', volume: 'v' });
  const STYLES = Object.freeze(['classic', 'soft', 'wood', 'stone', 'volume']);
  let currentStyle = 'classic';

  function styleOf(value) {
    const id = value === undefined || value === null ? '' : String(value).trim();
    return Object.prototype.hasOwnProperty.call(STYLE_PREFIX, id) ? id : 'classic';
  }

  // Смена стиля фигур для новых отрисовок. Возвращает true, если стиль изменился.
  function setStyle(value) {
    const next = styleOf(value);
    const changed = next !== currentStyle;
    currentStyle = next;
    return changed;
  }

  function getStyle() { return currentStyle; }

  // Глиф → 'p-pawn' … 'p-king' (или null, если это не шахматный символ).
  function pieceKey(glyph) {
    if (typeof glyph !== 'string') return null;
    return SHAPES[glyph.trim()] || null;
  }

  // Вид 1…10; всё нечисловое и вне диапазона — вид 1 (Спагеттихвост), чтобы клетка не осталась без морды.
  function speciesIdOf(value) {
    const id = Math.trunc(Number(value));
    return id >= 1 && id <= SPECIES_COUNT ? id : 1;
  }

  function faceKey(speciesId) {
    return 'face-' + speciesIdOf(speciesId);
  }

  function colorOf(speciesId) {
    return PALETTE[speciesIdOf(speciesId)];
  }

  function standardHtml(glyph, color, style) {
    const shape = pieceKey(glyph);
    if (!shape) return '';
    const id = styleOf(style === undefined ? currentStyle : style);
    const type = shape.slice(2);
    const styleClass = id === 'classic' ? '' : ' style-' + id;
    return '<svg class="standard-piece ' + (color === 'w' ? 'is-white' : 'is-black') + styleClass + '" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<use href="#' + STYLE_PREFIX[id] + '-' + type + '"/></svg>';
  }

  function faceTransform(shape) {
    if (shape === 'p-knight') return 'translate(14 25) scale(.42)';
    if (shape === 'p-bishop') return 'translate(14 25) scale(.42)';
    if (shape === 'p-rook') return 'translate(10 16) scale(.58)';
    return 'translate(11 22) scale(.54)';
  }

  function pieceHtml(glyph, speciesId) {
    const shape = pieceKey(glyph);
    if (!shape) return '';
    return '<svg class="piece-svg" viewBox="0 0 48 48" aria-hidden="true">' +
      '<use href="#' + shape + '" class="piece-shape"/><use href="#' + faceKey(speciesId) + '" transform="' + faceTransform(shape) + '"/></svg>';
  }

  // Ссылки на созданные узлы — чтобы не искать их querySelector'ом и уметь снять декорацию.
  const decorated = typeof WeakMap === 'function' ? new WeakMap() : null;

  function glyphIn(cell) {
    const stored = cell.dataset ? cell.dataset.glyph : '';
    if (pieceKey(stored)) return stored.trim();
    const nodes = cell.childNodes || [];
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (node && node.nodeType === 3 && pieceKey(String(node.nodeValue))) return String(node.nodeValue).trim();
    }
    return null;
  }

  // Клетка фигуры босса → SVG (силуэт по глифу + морда вида) и цвет вида в style.color.
  // Текстовый глиф убираем из клетки (координаты-подписи .coord остаются); глиф храним в data-glyph.
  function decorateCell(cell, speciesId) {
    if (!cell) return false;
    const id = speciesIdOf(speciesId);
    const color = PALETTE[id];
    const speciesFace = '#' + faceKey(id);
    const entry = decorated ? decorated.get(cell) : null;
    if (entry && entry.svg && entry.svg.parentNode === cell) {
      const glyph = glyphIn(cell);
      const shape = pieceKey(glyph);
      if (shape) {
        entry.shapeUse.setAttribute('href', '#' + shape);
        entry.faceUse.setAttribute('transform', faceTransform(shape));
      }
      entry.faceUse.setAttribute('href', speciesFace);
      if (cell.classList) cell.classList.add('is-fantastic');
      if (cell.style) cell.style.color = color;
      return true;
    }
    const glyph = glyphIn(cell);
    const shape = glyph ? pieceKey(glyph) : null;
    if (!shape) return false;
    const doc = cell.ownerDocument || root.document;
    if (!doc || typeof doc.createElementNS !== 'function') return false;
    // Убираем только текстовый узел-глиф; вложенные подписи координат не трогаем.
    const nodes = Array.prototype.slice.call(cell.childNodes || []);
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (node && node.nodeType === 3 && pieceKey(String(node.nodeValue))) cell.removeChild(node);
    }
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'piece-svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const shapeUse = doc.createElementNS(SVG_NS, 'use');
    shapeUse.setAttribute('href', '#' + shape);
    shapeUse.setAttribute('class', 'piece-shape');
    const faceUse = doc.createElementNS(SVG_NS, 'use');
    faceUse.setAttribute('href', speciesFace);
    faceUse.setAttribute('transform', faceTransform(shape));
    svg.appendChild(shapeUse);
    svg.appendChild(faceUse);
    cell.appendChild(svg);
    cell.dataset.glyph = glyph;
    if (cell.classList) cell.classList.add('is-fantastic');
    if (cell.style) cell.style.color = color;
    if (decorated) decorated.set(cell, { svg: svg, shapeUse: shapeUse, faceUse: faceUse });
    return true;
  }

  // Снять декорацию: вернуть текстовый глиф на место (перед подписями координат), класс и цвет убрать.
  function undecorateCell(cell) {
    if (!cell) return false;
    const entry = decorated ? decorated.get(cell) : null;
    let changed = false;
    if (entry && entry.svg && entry.svg.parentNode === cell) {
      cell.removeChild(entry.svg);
      changed = true;
    }
    if (decorated) decorated.delete(cell);
    if (cell.classList && cell.classList.contains('is-fantastic')) {
      cell.classList.remove('is-fantastic');
      changed = true;
    }
    if (cell.style && cell.style.color) cell.style.color = '';
    const glyph = cell.dataset ? cell.dataset.glyph : '';
    if (pieceKey(glyph)) {
      const doc = cell.ownerDocument || root.document;
      const text = doc && typeof doc.createTextNode === 'function' ? doc.createTextNode(glyph.trim()) : null;
      if (text) {
        if (cell.firstChild) cell.insertBefore(text, cell.firstChild);
        else cell.appendChild(text);
        changed = true;
      }
    }
    if (cell.dataset && Object.prototype.hasOwnProperty.call(cell.dataset, 'glyph')) delete cell.dataset.glyph;
    return changed;
  }

  // Пройтись по клеткам доски: при классе fantastic декорировать .foe-piece, иначе вернуть глифы.
  // Свои фигуры (.white-piece/.black-piece без foe-piece) остаются обычными глифами.
  function applyBoard(boardEl, speciesId) {
    if (!boardEl) return 0;
    const fantastic = !!(boardEl.classList && boardEl.classList.contains('fantastic'));
    const id = speciesIdOf(speciesId);
    const cells = boardEl.querySelectorAll ? boardEl.querySelectorAll('.square') : [];
    let count = 0;
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index];
      const foe = !!(cell.classList && cell.classList.contains('foe-piece'));
      if (fantastic && foe) {
        if (decorateCell(cell, id)) count += 1;
      } else {
        undecorateCell(cell);
      }
    }
    return count;
  }

  const Pieces = Object.freeze({
    PALETTE: PALETTE,
    SHAPES: SHAPES,
    SYMBOLS: SYMBOLS,
    SPECIES_COUNT: SPECIES_COUNT,
    STYLE_PREFIX: STYLE_PREFIX,
    STYLES: STYLES,
    pieceKey: pieceKey,
    faceKey: faceKey,
    colorOf: colorOf,
    speciesIdOf: speciesIdOf,
    styleOf: styleOf,
    setStyle: setStyle,
    getStyle: getStyle,
    standardHtml: standardHtml,
    pieceHtml: pieceHtml,
    decorateCell: decorateCell,
    undecorateCell: undecorateCell,
    applyBoard: applyBoard
  });
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Pieces = Pieces;
  if (typeof module !== 'undefined' && module.exports) module.exports = Pieces;
})(globalThis);
