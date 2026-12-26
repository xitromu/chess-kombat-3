(function(root) {
  'use strict';
  // Общий компактный рендер шахматной доски — работа 4F-1 (docs/briefs/4f.md §2, §5).
  // Нужен двум экранам сразу («Атлас» и «Промотка»), поэтому вынесен отдельно от src/ui/board.js:
  // боевая доска отвечает за ввод игрока, здесь — только просмотр позиции.
  // Модуль чистый: никаких слушателей, таймеров и состояния, только строки HTML и массивы позиций.

  const Pieces = typeof module !== 'undefined' && module.exports ? require('./fx/pieces.js') : root.ChessKombat.Pieces;
  const GLYPHS = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
  const PIECE_NAMES = { p: 'Пешка', n: 'Конь', b: 'Слон', r: 'Ладья', q: 'Ферзь', k: 'Король' };
  const FILES = 'abcdefgh';
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function escapeHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function squareName(index) {
    return FILES[index % 8] + (Math.floor(index / 8) + 1);
  }

  function squareIndex(text) {
    const value = String(text || '');
    const file = FILES.indexOf(value[0]);
    const rank = Number(value[1]);
    if (file < 0 || !Number.isFinite(rank) || rank < 1 || rank > 8) return -1;
    return (rank - 1) * 8 + file;
  }

  function toColor(value) { return value === 'b' ? 'b' : 'w'; }

  // Клетка короля проигравшей стороны, если позиция — мат (для красной подсветки и «упавшего» короля).
  function chessClass() {
    const ns = root.ChessKombat;
    if (ns && typeof ns.Chess === 'function') return ns.Chess;
    if (typeof require === 'function') {
      try {
        const loaded = require('./chess/chess.js');
        if (loaded && typeof loaded.Chess === 'function') return loaded.Chess;
      } catch (error) { /* без движка просто не подсвечиваем */ }
    }
    return null;
  }

  function mateKingSquare(fen) {
    if (typeof fen !== 'string' || !fen) return -1;
    const Chess = chessClass();
    if (!Chess) return -1;
    try {
      const chess = new Chess(fen);
      const outcome = chess.outcome();
      if (!outcome || outcome.type !== 'mate') return -1;
      const loser = outcome.winner === 'w' ? 'b' : 'w';
      const target = loser === 'w' ? 'K' : 'k';
      return Array.isArray(chess.board) ? chess.board.indexOf(target) : -1;
    } catch (error) { return -1; }
  }

  // Стартовая доска как массив 64 (индекс = ранг × 8 + файл, 0 — a1).
  function startBoard() {
    const board = new Array(64).fill(null);
    const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
    for (let file = 0; file < 8; file += 1) {
      board[file] = back[file].toUpperCase();
      board[8 + file] = 'P';
      board[48 + file] = 'p';
      board[56 + file] = back[file];
    }
    return board;
  }

  // Разбор FEN нужен, когда Chess не подключён: позиция всё равно показывается.
  function parseFen(fen) {
    const fields = String(fen || '').trim().split(/\s+/);
    const rows = (fields[0] || '').split('/');
    const board = new Array(64).fill(null);
    if (rows.length !== 8) return { board: startBoard(), turn: 'w' };
    for (let rank = 0; rank < 8; rank += 1) {
      let file = 0;
      for (const symbol of rows[rank]) {
        if (file > 7) break;
        const digit = Number(symbol);
        if (Number.isFinite(digit) && symbol !== '') { file += digit; continue; }
        board[(7 - rank) * 8 + file] = symbol;
        file += 1;
      }
    }
    return { board: board, turn: fields[1] === 'b' ? 'b' : 'w' };
  }

  function snapshot(chess, move) {
    if (!chess) return { fen: START_FEN, board: startBoard(), turn: 'w', from: -1, to: -1 };
    return {
      fen: typeof chess.fen === 'function' ? chess.fen() : START_FEN,
      board: Array.isArray(chess.board) ? chess.board.slice() : startBoard(),
      turn: chess.turn === 'b' ? 'b' : 'w',
      from: move && Number.isFinite(Number(move.from)) ? Number(move.from) : -1,
      to: move && Number.isFinite(Number(move.to)) ? Number(move.to) : -1
    };
  }

  // Позиции по списку SAN: [стартовая, после 1-го полухода, ...].
  // broken — номер полухода, на котором линия разошлась с правилами (нелегальный SAN), либо -1.
  // noEngine — Chess не подключён: есть только стартовая позиция.
  function positions(Chess, sanList) {
    const moves = (Array.isArray(sanList) ? sanList : []).filter(san => typeof san === 'string' && san);
    let chess = null;
    try { chess = typeof Chess === 'function' ? new Chess() : null; } catch (error) { chess = null; }
    const list = [snapshot(chess, null)];
    if (!chess) return { list: list, broken: moves.length ? 0 : -1, noEngine: true };
    for (let index = 0; index < moves.length; index += 1) {
      let record = null;
      try { record = chess.move(moves[index]); } catch (error) { record = null; }
      if (!record) return { list: list, broken: index, noEngine: false };
      list.push(snapshot(chess, record));
    }
    return { list: list, broken: -1, noEngine: false };
  }

  // Клетки в порядке чтения: ряд 0 — верх доски. При orientation 'b' доска перевёрнута.
  function cells(opts) {
    const board = Array.isArray(opts.board) ? opts.board : parseFen(opts.fen).board;
    const orientation = toColor(opts.orientation);
    const last = opts.last || null;
    const mateSq = opts.mateSquare !== undefined ? Number(opts.mateSquare) : (typeof opts.fen === 'string' ? mateKingSquare(opts.fen) : -1);
    const parts = [];
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const rank = orientation === 'w' ? 7 - row : row;
        const file = orientation === 'w' ? col : 7 - col;
        const square = rank * 8 + file;
        const piece = board[square];
        const classes = ['rb-cell', (rank + file) % 2 === 0 ? 'is-dark' : 'is-light'];
        if (last && (last.from === square || last.to === square)) classes.push('is-last');
        if (opts.hint && (opts.hint.from === square || opts.hint.to === square)) classes.push('is-hint');
        if (piece && square === mateSq) classes.push('mate-king');
        let inner = '';
        if (piece) {
          const white = piece === piece.toUpperCase();
          inner = Pieces.standardHtml(GLYPHS[piece.toLowerCase()] || '', white ? 'w' : 'b');
        }
        // Координаты — только у края, как в бою; ребёнку они не мешают, родителю помогают.
        let marks = '';
        if (opts.coords) {
          if (row === 7) marks += '<u class="rb-coord">' + FILES[file] + '</u>';
          if (col === 0) marks += '<u class="rb-coord is-rank">' + (rank + 1) + '</u>';
        }
        parts.push('<i class="' + classes.join(' ') + '" data-sq="' + square + '" aria-hidden="true">' + inner + marks + '</i>');
      }
    }
    return parts.join('');
  }

  // Дощечка целиком: строка, которую можно вставить в любой экран.
  function html(opts) {
    const options = opts || {};
    const size = options.size === 'sm' ? 'sm' : 'md';
    const label = options.label || 'Шахматная доска';
    const BoardStyle = root.ChessKombat && root.ChessKombat.BoardStyle;
    const active = BoardStyle && typeof BoardStyle.activeColors === 'function' ? BoardStyle.activeColors() : null;
    const theme = active
      ? ' data-theme="' + escapeHtml(active.key) + '" style="--sq-light:' + escapeHtml(active.light) + ';--sq-dark:' + escapeHtml(active.dark) +
        ';--sq-light-bg:' + escapeHtml(active.lightBg || active.light) + ';--sq-dark-bg:' + escapeHtml(active.darkBg || active.dark) + '"'
      : '';
    return '<div class="rb-board rb-' + escapeHtml(size) + '"' + theme + ' role="img" aria-label="' + escapeHtml(label) + '">' +
      cells(options) + '</div>';
  }

  function render(element, opts) {
    if (!element) return '';
    const markup = html(opts);
    if ('innerHTML' in element) element.innerHTML = markup;
    return markup;
  }

  // Подпись хода: «1.e4» / «1…e5» — ровно как в шахматной литературе.
  function moveLabel(san, ply) {
    const text = String(san || '');
    if (!text) return '';
    return ply % 2 === 0 ? (Math.floor(ply / 2) + 1) + '.' + text : (Math.floor(ply / 2) + 1) + '…' + text;
  }

  // Ход словами для ребёнка: «Конь на f3», «Пешка берёт d5», «Короткая рокировка».
  function plainMove(san) {
    const text = String(san || '').replace(/[+#!?]+$/g, '');
    if (!text) return '';
    if (/^O-O-O$/.test(text)) return 'Длинная рокировка';
    if (/^O-O$/.test(text)) return 'Короткая рокировка';
    const captured = text.indexOf('x') !== -1;
    let piece = 'Пешка';
    let rest = text;
    const first = text[0];
    if ('NBRQK'.indexOf(first) !== -1) {
      piece = PIECE_NAMES[{ N: 'n', B: 'b', R: 'r', Q: 'q', K: 'k' }[first]];
      rest = text.slice(1);
    }
    const squares = rest.match(/[a-h][1-8]/g) || [];
    const to = squares.length ? squares[squares.length - 1] : '';
    if (!to) return '';
    let out = piece + (captured ? ' берёт ' : ' на ') + to;
    const promotion = /=([QRBN])/.exec(text);
    if (promotion) {
      const words = { Q: 'ферзя', R: 'ладью', B: 'слона', N: 'коня' };
      out += ', превращается в ' + (words[promotion[1]] || 'ферзя');
    }
    return out;
  }

  // Строка линии до нужного полухода: «1.e4 e5 2.Nf3».
  function lineText(sanList, ply) {
    const moves = Array.isArray(sanList) ? sanList : [];
    const limit = Math.max(0, Math.min(moves.length, Number(ply) || 0));
    let out = '';
    for (let index = 0; index < limit; index += 1) {
      const label = moveLabel(moves[index], index);
      if (!label) continue;
      out += (index % 2 === 0 ? (out ? ' ' : '') : ' ') + label;
    }
    return out;
  }

  // Список ходов парами: [{num, white:{san, ply}, black:{san, ply}}].
  function movePairs(sanList, ply) {
    const moves = Array.isArray(sanList) ? sanList : [];
    const limit = Math.max(0, Math.min(moves.length, Number(ply) || 0));
    const rows = [];
    for (let index = 0; index < limit; index += 2) {
      rows.push({
        num: index / 2 + 1,
        white: { san: moves[index] || '', ply: index, shown: index < limit },
        black: { san: moves[index + 1] || '', ply: index + 1, shown: index + 1 < limit }
      });
    }
    return rows;
  }

  function describe(position, opts) {
    const options = opts || {};
    const board = Array.isArray(position && position.board) ? position.board : startBoard();
    const pieces = [];
    for (let square = 0; square < 64; square += 1) {
      const piece = board[square];
      if (!piece) continue;
      const white = piece === piece.toUpperCase();
      pieces.push(squareName(square) + ' ' + (PIECE_NAMES[piece.toLowerCase()] || '') + (white ? ' белая' : ' чёрная'));
    }
    const turn = (position && position.turn) === 'b' ? 'ходят чёрные' : 'ходят белые';
    return ((options.move ? options.move + ', ' : '') + turn + '; ' + pieces.length + ' фигур');
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.ReplayBoard = {
    GLYPHS: GLYPHS,
    mateKingSquare: mateKingSquare,
    START_FEN: START_FEN,
    escapeHtml: escapeHtml,
    squareName: squareName,
    squareIndex: squareIndex,
    parseFen: parseFen,
    startBoard: startBoard,
    positions: positions,
    cells: cells,
    html: html,
    render: render,
    moveLabel: moveLabel,
    plainMove: plainMove,
    lineText: lineText,
    movePairs: movePairs,
    describe: describe
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ChessKombat.ReplayBoard;
})(typeof globalThis !== 'undefined' ? globalThis : this);
