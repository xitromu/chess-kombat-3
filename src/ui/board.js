(function(root) {
  'use strict';
  const GLYPHS = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
  const NAMES = { p: 'Пешка', n: 'Конь', b: 'Слон', r: 'Ладья', q: 'Ферзь', k: 'Король' };
  const squareName = square => 'abcdefgh'[square % 8] + (Math.floor(square / 8) + 1);
  const squareOf = name => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;
  class Board {
    constructor(element, events, Chess) {
      Object.assign(this, { element, events, Chess });
      this.selected = null;
      this.state = null;
      this.highlights = [];
      this.positionKey = '';
      element.addEventListener('click', event => {
        const button = event.target.closest('[data-square]');
        if (button) events.emit('squareTap', { square: Number(button.dataset.square) });
      });
      events.on('squareTap', ({ square }) => this.tap(square));
      if (typeof element.addEventListener === 'function') this.installPieceHints();
    }
    // Мышиная подсказка: стандартный вид фигуры и её имя, когда фантастический силуэт не читается.
    installPieceHints() {
      const element = this.element;
      const hide = () => { const t = this.pieceHint; if (t) t.hidden = true; };
      element.addEventListener('mouseover', event => {
        if (!document.body || event.pointerType === 'touch') return;
        const button = event.target.closest ? event.target.closest('[data-square]') : null;
        const piece = button && button.dataset.piece;
        if (!piece) { hide(); return; }
        // replaceChildren() при перерисовке доски стирает подсказку — заводим её заново.
        let tip = this.pieceHint;
        if (!tip || !tip.isConnected) {
          tip = document.createElement('span');
          tip.className = 'piece-hint'; tip.setAttribute('aria-hidden', 'true');
          element.appendChild(tip);
          this.pieceHint = tip;
        }
        const white = piece === piece.toUpperCase();
        tip.textContent = GLYPHS[piece.toLowerCase()] + ' ' + NAMES[piece.toLowerCase()] + (white ? ' · белая' : ' · чёрная');
        tip.hidden = false;
        const boardRect = element.getBoundingClientRect();
        const r = button.getBoundingClientRect();
        tip.style.left = Math.max(4, Math.min(boardRect.width - tip.offsetWidth - 4, r.left - boardRect.left + (r.width - tip.offsetWidth) / 2)) + 'px';
        tip.style.top = (r.top - boardRect.top > 36 ? r.top - boardRect.top - tip.offsetHeight - 6 : r.bottom - boardRect.top + 6) + 'px';
      });
      element.addEventListener('mouseleave', hide);
      element.addEventListener('focusout', hide);
    }
    tap(square) {
      const s = this.state;
      if (!s) return;
      if (s.phase !== 'playing') { this.events.emit('message', 'Бой завершён.'); return; }
      if (s.stuck) { this.events.emit('message', root.ChessKombat.STUCK_TEXT); return; }
      if (s.busy || s.chess.turn !== s.playerColor) { this.events.emit('message', 'Сейчас думает босс.'); return; }
      if (s.viewPly !== s.san.length) { this.events.emit('message', 'Вернись к ходу.'); return; }
      const piece = s.chess.board[square];
      const own = piece && (piece === piece.toUpperCase() ? 'w' : 'b') === s.playerColor;
      if (this.selected != null && square !== this.selected && !own) {
        this.events.emit('playRequested', { from: this.selected, to: square });
        return;
      }
      if (!own) { this.events.emit('message', piece ? 'Это фигура босса.' : 'Выбери свою фигуру.'); return; }
      const samePiece = square === this.selected;
      if (!samePiece) this.selected = square;
      this.highlights = s.chess.moves().filter(move => move.from === this.selected).map(move => move.to);
      if (!this.highlights.length) this.events.emit('message', s.chess.inCheck() ? 'Защити короля.' : 'Нет свободного хода.');
      else if (samePiece) this.events.emit('message', 'Фигура уже выбрана.');
      this.render(s);
    }
    highlight(squares) { this.highlights = squares; if (this.state) this.render(this.state); }
    render(state) {
      this.state = state;
      const fen = state.positions[state.viewPly];
      if (this.positionKey !== fen) { this.positionKey = fen; this.selected = null; this.highlights = []; }
      const chess = new this.Chess(fen);
      const fragment = document.createDocumentFragment();
      const fromHint = state.hint && state.viewPly === state.san.length ? squareOf(state.hint.slice(0, 2)) : -1;
      const toHint = state.hint && state.viewPly === state.san.length ? squareOf(state.hint.slice(2, 4)) : -1;
      const lastMove = state.viewPly > 0 ? state.chess.history[state.viewPly - 1] : null;
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const rank = state.playerColor === 'w' ? 7 - row : row;
          const file = state.playerColor === 'w' ? col : 7 - col;
          const square = rank * 8 + file;
          const piece = chess.board[square];
          const button = document.createElement('button');
          button.className = 'square' + ((rank + file) % 2 === 0 ? ' dark' : '');
          button.dataset.square = square;
          if (piece) button.dataset.piece = piece;
          button.setAttribute('aria-label', squareName(square) + (piece ? ' ' + NAMES[piece.toLowerCase()] + (piece === piece.toUpperCase() ? ' белая' : ' чёрная') : ' пусто'));
          if (piece) {
            button.textContent = GLYPHS[piece.toLowerCase()];
            const white = piece === piece.toUpperCase();
            button.classList.add(white ? 'white-piece' : 'black-piece');
            // Работа 2S: «фантастические фигуры» красят фигуры босса (см. src/css/game.css).
            if ((white ? 'w' : 'b') !== state.playerColor) button.classList.add('foe-piece');
          }
          if (square === this.selected) button.classList.add('selected');
          if (this.highlights.includes(square)) button.classList.add('legal');
          if (lastMove && (lastMove.from === square || lastMove.to === square)) button.classList.add('last-move');
          if (piece && lastMove && lastMove.to === square && state.viewPly === state.san.length) {
            const fr = Math.floor(lastMove.from / 8); const fc = lastMove.from % 8;
            button.classList.add('slide-in');
            button.style.setProperty('--slide-x', (file - fc) * 100 + '%');
            button.style.setProperty('--slide-y', (rank - fr) * -100 + '%');
          }
          if (square === fromHint || square === toHint) button.classList.add('hinted');
          if (row === 7) { const label = document.createElement('span'); label.className = 'coord'; label.textContent = 'abcdefgh'[file]; label.setAttribute('aria-hidden', 'true'); button.append(label); }
          if (col === 0) { const label = document.createElement('span'); label.className = 'coord rank'; label.textContent = rank + 1; label.setAttribute('aria-hidden', 'true'); button.append(label); }
          fragment.append(button);
        }
      }
      const focused = document.activeElement && document.activeElement.dataset.square;
      this.element.replaceChildren(fragment);
      if (focused != null) this.element.querySelector('[data-square="' + focused + '"]')?.focus({ preventScroll: true });
    }
  }
  root.ChessKombat.Board = Board;
})(globalThis);
