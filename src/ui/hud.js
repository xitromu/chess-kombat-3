(function(root) {
  'use strict';
  const MATERIAL_TYPES = ['q', 'r', 'b', 'n', 'p'];
  const MATERIAL_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const PIECE_SHAPES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
  const PIECE_WORDS = {
    q: ['ферзь', 'ферзя', 'ферзей'],
    r: ['ладья', 'ладьи', 'ладей'],
    b: ['слон', 'слона', 'слонов'],
    n: ['конь', 'коня', 'коней'],
    p: ['пешка', 'пешки', 'пешек']
  };
  function pieceWord(type, count) {
    const forms = PIECE_WORDS[type] || ['фигура', 'фигуры', 'фигур'];
    const n = Math.abs(Math.trunc(Number(count) || 0));
    const mod100 = n % 100;
    const mod10 = n % 10;
    const form = mod100 >= 11 && mod100 <= 19 ? 2 : mod10 === 1 ? 0 : mod10 >= 2 && mod10 <= 4 ? 1 : 2;
    return n === 1 ? forms[0] : n + ' ' + forms[form];
  }

  function countsFromFen(fen) {
    const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    const board = String(fen || '').split(' ')[0];
    let pieces = 0;
    for (const char of board) {
      const lower = char.toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(MATERIAL_VALUES, lower)) continue;
      const color = char === char.toUpperCase() ? 'w' : 'b';
      counts[color][lower] += 1;
      pieces += 1;
    }
    return { counts: counts, pieces: pieces };
  }

  function materialSum(counts) {
    return MATERIAL_TYPES.reduce((sum, type) => sum + counts[type] * MATERIAL_VALUES[type], 0);
  }

  function surplusOf(own, other) {
    const list = [];
    for (const type of MATERIAL_TYPES) {
      const diff = (own[type] || 0) - (other[type] || 0);
      if (diff > 0) list.push({ type: type, count: diff });
    }
    return list;
  }

  function piecesHtml(list, color) {
    const tone = color === 'w' ? 'white' : 'black';
    return list.map(item => '<span class="material-piece" title="' + pieceWord(item.type, item.count) + '">' +
      '<svg class="material-icon is-' + tone + '" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
      '<use href="#c-' + (PIECE_SHAPES[item.type] || item.type) + '"/></svg>' +
      (item.count > 1 ? '<span class="material-count">×' + item.count + '</span>' : '') + '</span>').join('');
  }

  function piecesWords(list) {
    return list.length ? list.map(item => pieceWord(item.type, item.count)).join(', ') : '';
  }

  class HUD {
    constructor(events, canUndo, reasonTexts, limits, undoCost) {
      this.events = events; this.canUndo = canUndo; this.reasonTexts = reasonTexts; this.limits = limits;
      this.undoCost = typeof undoCost === 'function' ? undoCost : null;
      this.el = id => document.getElementById(id);
      for (const [id, name] of [['advice', 'adviceRequested'], ['undo', 'undoRequested'], ['resign', 'resignRequested'], ['draw', 'drawRequested']]) this.el(id).addEventListener('click', () => events.emit(name));
      for (const [id, ply] of [['first', () => 0], ['prev', () => this.state.viewPly - 1], ['next', () => this.state.viewPly + 1], ['last', () => this.state.san.length]]) this.el(id).addEventListener('click', () => { if (this.state) events.emit('viewRequested', ply()); });
      events.on('stateChanged', state => this.render(state));
      events.on('message', text => { this.el('message').textContent = text; this.renderMoves(); });
      events.on('engineStatus', text => { this.el('engine-status').textContent = text; this.renderMoves(); });
      events.on('dialogue', () => this.renderMoves());
      events.on('screenChanged', () => this.renderMoves());
      root.addEventListener('resize', () => this.renderMoves());
      this.el('advice-count').textContent = limits.advices;
      this.el('undo-count').textContent = limits.undos;
      const price = this.el('undo-cost');
      if (price) price.textContent = '';
    }
    render(state) {
      this.state = state;
      const s = state;
      const playing = s.phase === 'playing';
      const myTurn = s.chess.turn === s.playerColor;
      const reviewing = s.viewPly !== s.san.length;
      this.el('active-foe').textContent = s.boss.name;
      this.el('player-color').textContent = s.playerColor === 'w' ? 'Белые фигуры' : 'Чёрные фигуры';
      this.el('confused').textContent = s.confused ? s.confusedRemaining ? 'Растерялся: ' + s.confusedRemaining : 'Без любимого дебюта' : 'Ярус ' + s.tier;
      const ended = s.phase === 'finished' ? 'Бой завершён' : s.phase === 'abandoned' ? 'Бой брошен' : '';
      this.el('turn').textContent = reviewing ? 'Просмотр · ход ' + s.viewPly : ended || (!playing ? 'Бой завершён' : s.stuck ? 'Бой прерван' : s.busy ? 'Думаем…' : myTurn ? 'Твой ход' : 'Ход босса');
      // 2D: лимит советов на партию приходит из state (слоты, накормленный герой, бонус вызова).
      const adviceLimit = Number.isFinite(Number(s.adviceLimit)) ? Number(s.adviceLimit) : this.limits.advices;
      this.el('advice-count').textContent = Math.max(0, adviceLimit - s.usedAdvices);
      const undoLeft = Math.max(0, this.limits.undos - s.usedUndos);
      this.el('undo-count').textContent = undoLeft;
      const undoPrice = undoLeft > 0 && this.undoCost ? Math.max(0, Math.trunc(Number(this.undoCost(s.tier, s.usedUndos)) || 0)) : 0;
      const costNode = this.el('undo-cost');
      if (costNode) costNode.textContent = undoPrice > 0 ? undoPrice + ' мон.' : '';
      const undoButton = this.el('undo');
      if (undoButton) {
        const label = undoPrice > 0 ? 'Вернуть ход за ' + undoPrice + ' монеток, осталось ' + undoLeft : 'Возвраты закончились';
        undoButton.setAttribute('aria-label', label);
        undoButton.title = label;
      }
      this.el('advice').classList.toggle('blocked', !playing || s.busy || !myTurn || reviewing || s.usedAdvices >= adviceLimit);
      this.el('undo').classList.toggle('blocked', !this.canUndo());
      this.el('draw').classList.toggle('blocked', !playing || s.busy || !myTurn || reviewing);
      this.el('resign').classList.toggle('blocked', !playing);
      this.el('history-status').textContent = reviewing ? 'Просмотр: ' + s.viewPly : s.usedUndo ? 'Партия с возвратом' : 'Ходов: ' + s.san.length;
      this.el('first').disabled = this.el('prev').disabled = s.viewPly === 0;
      this.el('next').disabled = this.el('last').disabled = s.viewPly === s.san.length;
      this.el('result').hidden = !s.result;
      if (s.result) {
        this.el('result-title').textContent = { win: 'Ты победил!', loss: 'Ещё один бой?', draw: 'Ничья!' }[s.result.result];
        this.el('result-reason').textContent = this.reasonTexts[s.result.reason] || (s.result.result === 'win' ? 'Мат! Ты победил!' : 'Мат. Ещё раз?');
      }
      this.renderMaterial(s);
      this.renderMoves();
    }
    renderMaterial(state) {
      const balance = this.el('material-balance');
      const diffEl = this.el('material-diff');
      if (!balance || !diffEl) return;
      const facts = Array.isArray(state.facts) ? state.facts : [];
      const ply = Number(state.viewPly) || 0;
      let material = state.material0 || { w: 0, b: 0 };
      if (ply > 0) {
        const fact = facts[Math.min(ply, facts.length) - 1];
        if (fact && fact.material) material = fact.material;
      }
      const positions = Array.isArray(state.positions) ? state.positions : [];
      const fen = positions.length ? positions[Math.min(ply, positions.length - 1)] : '';
      const parsed = countsFromFen(fen);
      const hasCounts = parsed.pieces > 0;
      const player = state.playerColor === 'b' ? 'b' : 'w';
      const foeColor = player === 'w' ? 'b' : 'w';
      let w = Math.max(0, Number(material.w) || 0);
      let b = Math.max(0, Number(material.b) || 0);
      let mineSurplus = [];
      let foeSurplus = [];
      if (hasCounts) {
        w = materialSum(parsed.counts.w);
        b = materialSum(parsed.counts.b);
        mineSurplus = surplusOf(parsed.counts[player], parsed.counts[foeColor]);
        foeSurplus = surplusOf(parsed.counts[foeColor], parsed.counts[player]);
      }
      const mine = player === 'w' ? w : b;
      const foe = player === 'w' ? b : w;
      const diff = mine - foe;
      const mineBox = this.el('material-mine-pieces');
      const foeBox = this.el('material-foe-pieces');
      if (mineBox) mineBox.innerHTML = hasCounts ? piecesHtml(mineSurplus, player) : '';
      if (foeBox) foeBox.innerHTML = hasCounts ? piecesHtml(foeSurplus, foeColor) : '';
      diffEl.textContent = diff === 0 ? 'Ровно' : (diff > 0 ? '+' + diff : '−' + Math.abs(diff));
      diffEl.className = 'position-diff ' + (diff > 0 ? 'is-ahead' : diff < 0 ? 'is-behind' : 'is-even');
      let label;
      if (hasCounts && (mineSurplus.length || foeSurplus.length)) {
        const diffText = diff === 0 ? 'поровну' : diff > 0 ? 'ты впереди на ' + diff : 'босс впереди на ' + Math.abs(diff);
        label = 'Разница в фигурах. У тебя: ' + (piecesWords(mineSurplus) || 'лишних фигур нет') +
          '. У босса: ' + (piecesWords(foeSurplus) || 'лишних фигур нет') +
          '. Перевес: ' + diffText + '.';
      } else {
        const diffText = diff === 0 ? 'поровну' : diff > 0 ? 'ты впереди на ' + diff : 'босс впереди на ' + Math.abs(diff);
        label = 'Разница в фигурах: ' + diffText + '.';
      }
      balance.setAttribute('aria-label', label);
      balance.title = label;
    }
    renderMoves() {
      const s = this.state;
      if (!s) return;
      const moves = this.el('moves');
      const besideBoard = root.matchMedia('(min-width:701px) and (min-aspect-ratio:1/1)').matches;
      const rows = besideBoard ? Math.max(1, Math.floor(moves.clientHeight / 46)) : 5;
      const total = Math.ceil(s.san.length / 2);
      const current = Math.max(0, Math.ceil(s.viewPly / 2) - 1);
      const start = Math.min(Math.max(0, total - rows), Math.max(0, current - rows + 1));
      const end = Math.min(total, start + rows);
      const fragment = document.createDocumentFragment();
      for (let i = start * 2; i < end * 2; i += 2) {
        const row = document.createElement('div'); row.className = 'move-row';
        const number = document.createElement('span'); number.textContent = Math.floor(i / 2) + 1 + '.'; row.append(number);
        for (let j = i; j < Math.min(i + 2, s.san.length); j++) {
          const button = document.createElement('button'); button.textContent = s.san[j];
          button.setAttribute('aria-label', 'Позиция после ' + s.san[j]);
          button.classList.toggle('current', s.viewPly === j + 1);
          button.addEventListener('click', () => this.events.emit('viewRequested', j + 1)); row.append(button);
        }
        fragment.append(row);
      }
      moves.replaceChildren(fragment);
      this.el('history-status').textContent = (s.viewPly !== s.san.length ? 'Просмотр: ' + s.viewPly : s.usedUndo ? 'Партия с возвратом' : 'Ходов: ' + s.san.length) +
        (total > rows ? ' · ' + (start + 1) + '–' + end : '');
    }
  }
  root.ChessKombat.HUD = HUD;
})(globalThis);
