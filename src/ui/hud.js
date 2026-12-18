(function(root) {
  'use strict';
  class HUD {
    constructor(events, canUndo, reasonTexts, limits) {
      this.events = events; this.canUndo = canUndo; this.reasonTexts = reasonTexts; this.limits = limits;
      this.el = id => document.getElementById(id);
      for (const [id, name] of [['advice', 'adviceRequested'], ['undo', 'undoRequested'], ['resign', 'resignRequested'], ['draw', 'drawRequested']]) this.el(id).addEventListener('click', () => events.emit(name));
      for (const [id, ply] of [['first', () => 0], ['prev', () => this.state.viewPly - 1], ['next', () => this.state.viewPly + 1], ['last', () => this.state.san.length]]) this.el(id).addEventListener('click', () => { if (this.state) events.emit('viewRequested', ply()); });
      events.on('stateChanged', state => this.render(state));
      events.on('message', text => { this.el('message').textContent = text; });
      events.on('engineStatus', text => { this.el('engine-status').textContent = text; });
      this.el('advice-count').textContent = limits.advices;
      this.el('undo-count').textContent = limits.undos;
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
      this.el('turn').textContent = reviewing ? 'Просмотр · ход ' + s.viewPly : !playing ? 'Бой завершён' : s.stuck ? 'Бой прерван' : s.busy ? 'Думаем…' : myTurn ? 'Твой ход' : 'Ход босса';
      // 2D: лимит советов на партию приходит из state (слоты, накормленный герой, бонус вызова).
      const adviceLimit = Number.isFinite(Number(s.adviceLimit)) ? Number(s.adviceLimit) : this.limits.advices;
      this.el('advice-count').textContent = Math.max(0, adviceLimit - s.usedAdvices);
      this.el('undo-count').textContent = this.limits.undos - s.usedUndos;
      this.el('advice').classList.toggle('blocked', !playing || s.busy || !myTurn || reviewing || s.usedAdvices >= adviceLimit);
      this.el('undo').classList.toggle('blocked', !this.canUndo());
      this.el('draw').classList.toggle('blocked', !playing || s.busy || !myTurn || reviewing);
      this.el('resign').classList.toggle('blocked', !playing);
      this.el('history-status').textContent = reviewing ? 'Просмотр: ' + s.viewPly : s.usedUndo ? 'Партия с возвратом' : 'Ходов: ' + s.san.length;
      const moves = this.el('moves');
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < s.san.length; i += 2) {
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
      this.el('first').disabled = this.el('prev').disabled = s.viewPly === 0;
      this.el('next').disabled = this.el('last').disabled = s.viewPly === s.san.length;
      this.el('result').hidden = !s.result;
      if (s.result) {
        this.el('result-title').textContent = { win: 'Ты победил!', loss: 'Ещё один бой?', draw: 'Ничья!' }[s.result.result];
        this.el('result-reason').textContent = this.reasonTexts[s.result.reason] || (s.result.result === 'win' ? 'Мат! Ты победил!' : 'Мат. Ещё раз?');
      }
    }
  }
  root.ChessKombat.HUD = HUD;
})(globalThis);
