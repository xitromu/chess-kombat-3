(function(root) {
  'use strict';
  // Эффекты сокрушения короля после мата: десять разных сценариев.
  // Рисует DOM-анимацию фигур на доске и слой-картинку, а искры отдаёт Fx.mate.
  const CONFIG = Object.freeze({
    'victory-1': Object.freeze({ hit: 0.30, scatter: 0.44, size: 3.5, duration: 1450 }),
    'victory-2': Object.freeze({ hit: 0.42, scatter: 0.54, size: 3.7, duration: 1550 }),
    'victory-3': Object.freeze({ hit: 0.30, scatter: 0.42, size: 4.4, duration: 1450 }),
    'victory-4': Object.freeze({ hit: 0.38, scatter: 0.50, size: 3.9, duration: 1500 }),
    'victory-5': Object.freeze({ hit: 0.26, scatter: 0.40, size: 3.6, duration: 1450 }),
    'victory-6': Object.freeze({ hit: 0.34, scatter: 0.54, size: 3.8, duration: 1600 }),
    'victory-7': Object.freeze({ hit: 0.36, scatter: 0.52, size: 4.2, duration: 1550 }),
    'victory-8': Object.freeze({ hit: 0.30, scatter: 0.58, size: 4.0, duration: 1650 }),
    'victory-9': Object.freeze({ hit: 0.34, scatter: 0.50, size: 4.0, duration: 1500 }),
    'victory-10': Object.freeze({ hit: 0.36, scatter: 0.56, size: 4.2, duration: 1600 })
  });

  function finite(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  class VictoryFx {
    constructor(options) {
      const opts = options || {};
      this.doc = opts.document || root.document || null;
      this.window = opts.window || root;
      this.fx = opts.fx || null;
      this.random = typeof opts.random === 'function' ? opts.random : Math.random;
      this.layer = null;
      this.timer = 0;
      this.board = null;
      this.cells = [];
      this.playing = '';
    }

    reducedMotion() {
      try {
        return typeof this.window.matchMedia === 'function' && !!this.window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      } catch (error) { return false; }
    }

    // Возвращает длительность показа в мс или 0, если эффект не запущен.
    play(id, options) {
      this.clear();
      const cfg = CONFIG[id];
      if (!cfg || this.reducedMotion()) return 0;
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function') return 0;
      const opts = options || {};
      const board = opts.boardEl || doc.getElementById('board');
      if (!board || typeof board.querySelectorAll !== 'function') return 0;
      const foe = Array.from(board.querySelectorAll('.square.foe-piece'));
      if (!foe.length) return 0;
      const king = foe.find(cell => cell.dataset && String(cell.dataset.piece || '').toLowerCase() === 'k') || foe[0];
      const boardRect = board.getBoundingClientRect();
      const kingRect = king.getBoundingClientRect();
      if (!boardRect.width || !kingRect.width) return 0;
      const cellSize = kingRect.width || boardRect.width / 8;
      const kx = kingRect.left + kingRect.width / 2;
      const ky = kingRect.top + kingRect.height / 2;
      const layer = doc.createElement('div');
      layer.className = 'mate-layer';
      layer.dataset.mate = id;

      const burst = doc.createElement('span');
      burst.className = 'mate-burst';
      const burstSize = Math.round(cellSize * 2.8);
      burst.style.left = kx + 'px';
      burst.style.top = ky + 'px';
      burst.style.width = burstSize + 'px';
      burst.style.height = burstSize + 'px';
      burst.style.marginLeft = (-burstSize / 2) + 'px';
      burst.style.marginTop = (-burstSize / 2) + 'px';
      burst.style.setProperty('--mate-hit', cfg.hit + 's');
      layer.append(burst);

      const art = root.ChessKombat && root.ChessKombat.BaseModel ? root.ChessKombat.BaseModel.artSrc(id) : '';
      if (art) {
        const sprite = doc.createElement('img');
        sprite.className = 'mate-sprite';
        sprite.alt = '';
        sprite.draggable = false;
        sprite.src = art;
        const vw = Math.max(1, Number(this.window.innerWidth) || (doc.documentElement && doc.documentElement.clientWidth) || boardRect.width);
        const vh = Math.max(1, Number(this.window.innerHeight) || (doc.documentElement && doc.documentElement.clientHeight) || boardRect.height);
        const size = Math.min(Math.round(cellSize * cfg.size), Math.max(48, Math.min(vw, vh) - 16));
        const half = size / 2 + 8;
        const sx = Math.min(Math.max(kx, half), Math.max(half, vw - half));
        const sy = Math.min(Math.max(ky, half), Math.max(half, vh - half));
        sprite.style.left = sx + 'px';
        sprite.style.top = sy + 'px';
        sprite.style.width = size + 'px';
        sprite.style.height = size + 'px';
        sprite.style.marginLeft = (-size / 2) + 'px';
        sprite.style.marginTop = (-size / 2) + 'px';
        layer.append(sprite);
      }
      // Слой на весь экран: эффект у края доски не обрезается её рамкой.
      (doc.body || board).append(layer);
      this.layer = layer;
      this.board = board;
      this.playing = id;

      const strongBoard = id === 'victory-6' || id === 'victory-10';
      this.addCell(board, strongBoard ? ['mate-board-hit', 'mate-board-strong'] : ['mate-board-hit'], ['--mate-hit'], cfg.hit + 's');
      this.addCell(king, ['mate-king-cell']);
      for (const piece of this.piecesOf(king)) {
        this.addCell(piece, ['mate-king-crush'], ['--mate-hit'], cfg.hit + 's');
      }

      const targets = [];
      let index = 0;
      for (const cell of foe) {
        const rect = cell.getBoundingClientRect();
        const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, size: rect.width };
        if (cell !== king) {
          const dx0 = center.x - (kingRect.left + kingRect.width / 2);
          const dy0 = center.y - (kingRect.top + kingRect.height / 2);
          let angle = Math.atan2(dy0, dx0);
          if (Math.hypot(dx0, dy0) < cellSize * 0.3) angle = -Math.PI / 2 + (index - 2) * 0.4;
          angle += (this.random() - 0.5) * 0.45;
          const dist = cellSize * (2.6 + (index % 4) * 0.35 + this.random() * 0.6);
          const dx = Math.cos(angle) * dist;
          const dy = Math.sin(angle) * dist - cellSize * 0.55;
          const rot = (dx >= 0 ? 1 : -1) * (280 + Math.round(this.random() * 260));
          const delay = cfg.scatter + ((index * 37) % 7) / 100;
          const dx1 = Math.round(dx * 0.16);
          const dy1 = Math.round(dy * 0.12 - cellSize * 0.25);
          const rot1 = Math.round(rot * 0.18);
          this.addCell(cell, ['mate-fly']);
          for (const piece of this.piecesOf(cell)) {
            const props = {
              '--mate-dx': Math.round(dx) + 'px', '--mate-dy': Math.round(dy) + 'px',
              '--mate-dx1': dx1 + 'px', '--mate-dy1': dy1 + 'px',
              '--mate-rot': rot + 'deg', '--mate-rot1': rot1 + 'deg',
              '--mate-delay': delay + 's'
            };
            this.addCell(piece, ['mate-scatter'], Object.keys(props), props);
          }
          targets.push(center);
        }
        index += 1;
      }

      if (this.fx && typeof this.fx.mate === 'function') {
        const color = typeof opts.color === 'string' ? opts.color : '#ebc777';
        this.fx.mate(id, {
          x: kingRect.left + kingRect.width / 2, y: kingRect.top + kingRect.height / 2,
          size: cellSize, color: color, delay: cfg.hit, scatter: cfg.scatter, targets: targets
        });
      }
      const setTimer = (this.window && typeof this.window.setTimeout === 'function') ? this.window.setTimeout.bind(this.window) : root.setTimeout;
      this.timer = setTimer(() => { this.timer = 0; this.clear(); }, cfg.duration);
      return cfg.duration;
    }

    piecesOf(cell) {
      if (!cell || typeof cell.querySelector !== 'function') return [];
      const fantastic = !!(cell.classList && cell.classList.contains('is-fantastic'));
      const node = cell.querySelector(fantastic ? '.piece-svg' : '.standard-piece') || cell.querySelector('.standard-piece, .piece-svg');
      return node ? [node] : [];
    }

    addCell(el, classes, props, value) {
      if (!el) return;
      for (const name of classes) if (el.classList) el.classList.add(name);
      if (Array.isArray(props)) {
        const source = value && typeof value === 'object' ? value : null;
        for (const prop of props) {
          if (!el.style) continue;
          if (source) el.style.setProperty(prop, source[prop]);
          else if (typeof value === 'string') el.style.setProperty(prop, value);
        }
      }
      this.cells.push({ el: el, classes: classes, props: Array.isArray(props) ? props : [] });
    }

    // Снять наложенные классы, слой и таймер. Безопасно вызывать повторно.
    clear() {
      if (this.timer) {
        const cancel = (this.window && typeof this.window.clearTimeout === 'function') ? this.window.clearTimeout.bind(this.window) : root.clearTimeout;
        cancel(this.timer);
        this.timer = 0;
      }
      for (const entry of this.cells) {
        const el = entry.el;
        if (!el) continue;
        for (const name of entry.classes) if (el.classList) el.classList.remove(name);
        if (el.style) for (const prop of entry.props) el.style.removeProperty(prop);
      }
      this.cells = [];
      if (this.layer && this.layer.parentNode) this.layer.parentNode.removeChild(this.layer);
      this.layer = null;
      this.playing = '';
    }
  }

  VictoryFx.CONFIG = CONFIG;
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.VictoryFx = VictoryFx;
  if (typeof module !== 'undefined') module.exports = { VictoryFx, CONFIG };
})(globalThis);
