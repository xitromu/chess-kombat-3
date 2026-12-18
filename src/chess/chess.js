/* Orthodox chess rules. No DOM, engine, or external dependencies. */
(function (root) {
  'use strict';

  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FILES = 'abcdefgh';
  const PROMOTIONS = ['q', 'r', 'b', 'n'];
  const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1]];
  const KNIGHTS = [];
  const KINGS = [];
  const RAYS = [];
  const opposite = color => color === 'w' ? 'b' : 'w';
  const colorOf = piece => piece === piece.toUpperCase() ? 'w' : 'b';
  const squareName = square => FILES[square % 8] + (1 + Math.floor(square / 8));
  const squareIndex = name => /^[a-h][1-8]$/.test(name)
    ? FILES.indexOf(name[0]) + 8 * (Number(name[1]) - 1) : -1;

  for (let square = 0; square < 64; square++) {
    const file = square % 8;
    const rank = Math.floor(square / 8);
    KNIGHTS[square] = [];
    KINGS[square] = [];
    RAYS[square] = DIRECTIONS.map(([df, dr]) => {
      const ray = [];
      for (let f = file + df, r = rank + dr;
        f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) {
        ray.push(r * 8 + f);
      }
      if (ray.length) KINGS[square].push(ray[0]);
      return ray;
    });
    for (const [df, dr] of [[1, 2], [2, 1], [-1, 2], [-2, 1],
      [1, -2], [2, -1], [-1, -2], [-2, -1]]) {
      const f = file + df;
      const r = rank + dr;
      if (f >= 0 && f < 8 && r >= 0 && r < 8) KNIGHTS[square].push(r * 8 + f);
    }
  }

  class Chess {
    constructor(fen = START) {
      this.board = Array(64).fill(null);
      this.turn = 'w';
      this.history = [];
      this._stack = [];
      this._kings = { w: -1, b: -1 };
      this._castling = 0;
      this._ep = -1;
      this._halfmove = 0;
      this._fullmove = 1;
      this._load(fen);
      this._repetitions = new Map([[this._positionKey(), 1]]);
    }

    _load(fen) {
      const invalid = message => { throw new Error('Invalid FEN: ' + message); };
      if (typeof fen !== 'string') invalid('expected a string');
      const fields = fen.trim().split(/\s+/);
      if (fields.length !== 6) invalid('expected six fields');
      const ranks = fields[0].split('/');
      if (ranks.length !== 8) invalid('expected eight ranks');
      const counts = { w: 0, b: 0, wp: 0, bp: 0 };
      for (let row = 0; row < 8; row++) {
        let file = 0;
        let previousDigit = false;
        for (const token of ranks[row]) {
          if (/^[1-8]$/.test(token)) {
            if (previousDigit) invalid('consecutive empty-square counts');
            file += Number(token);
            previousDigit = true;
          } else {
            if (!/^[pnbrqkPNBRQK]$/.test(token) || file >= 8) invalid('piece placement');
            const square = (7 - row) * 8 + file++;
            const color = colorOf(token);
            this.board[square] = token;
            counts[color]++;
            if (token.toLowerCase() === 'p') {
              if (row === 0 || row === 7) invalid('pawn on first or eighth rank');
              counts[color + 'p']++;
            }
            if (token.toLowerCase() === 'k') {
              if (this._kings[color] !== -1) invalid('multiple kings');
              this._kings[color] = square;
            }
            previousDigit = false;
          }
          if (file > 8) invalid('rank overflow');
        }
        if (file !== 8) invalid('rank does not contain eight squares');
      }
      if (this._kings.w < 0 || this._kings.b < 0) invalid('missing king');
      if (counts.w > 16 || counts.b > 16 || counts.wp > 8 || counts.bp > 8) {
        invalid('too many pieces or pawns');
      }
      if (!/^[wb]$/.test(fields[1])) invalid('active color');
      this.turn = fields[1];
      if (!/^(?:-|K?Q?k?q?)$/.test(fields[2]) || !fields[2]) invalid('castling rights');
      const rights = [['K', 1, 4, 'K', 7, 'R'], ['Q', 2, 4, 'K', 0, 'R'],
        ['k', 4, 60, 'k', 63, 'r'], ['q', 8, 60, 'k', 56, 'r']];
      for (const [flag, bit, kingSquare, king, rookSquare, rook] of rights) {
        if (fields[2].includes(flag)) {
          if (this.board[kingSquare] !== king || this.board[rookSquare] !== rook) {
            invalid('castling right without its king and rook');
          }
          this._castling |= bit;
        }
      }
      if (!/^(?:0|[1-9]\d*)$/.test(fields[4]) || !/^[1-9]\d*$/.test(fields[5])) {
        invalid('move counters');
      }
      this._halfmove = Number(fields[4]);
      this._fullmove = Number(fields[5]);
      if (!Number.isSafeInteger(this._halfmove) || !Number.isSafeInteger(this._fullmove)) {
        invalid('move counter outside safe integer range');
      }
      if (fields[3] !== '-') {
        if (!/^[a-h][36]$/.test(fields[3])) invalid('en passant square');
        this._ep = squareIndex(fields[3]);
        const expectedRank = this.turn === 'w' ? 5 : 2;
        const step = this.turn === 'w' ? 8 : -8;
        if (Math.floor(this._ep / 8) !== expectedRank || this.board[this._ep] !== null ||
          this.board[this._ep - step] !== (this.turn === 'w' ? 'p' : 'P') ||
          this.board[this._ep + step] !== null || this._halfmove !== 0) {
          invalid('inconsistent en passant target');
        }
      }
      if (KINGS[this._kings.w].includes(this._kings.b)) invalid('adjacent kings');
      // The player who just moved cannot have left their own king in check.
      if (this.inCheck(opposite(this.turn))) invalid('non-moving king is in check');
    }

    fen() {
      const ranks = [];
      for (let rank = 7; rank >= 0; rank--) {
        let text = '';
        let empty = 0;
        for (let file = 0; file < 8; file++) {
          const piece = this.board[rank * 8 + file];
          if (piece === null) empty++;
          else {
            if (empty) text += empty;
            empty = 0;
            text += piece;
          }
        }
        if (empty) text += empty;
        ranks.push(text);
      }
      let rights = '';
      for (const [bit, flag] of [[1, 'K'], [2, 'Q'], [4, 'k'], [8, 'q']]) {
        if (this._castling & bit) rights += flag;
      }
      return ranks.join('/') + ' ' + this.turn + ' ' + (rights || '-') + ' ' +
        (this._ep < 0 ? '-' : squareName(this._ep)) + ' ' + this._halfmove + ' ' + this._fullmove;
    }

    _attacked(square, by) {
      const pawn = by === 'w' ? 'P' : 'p';
      const pawnRank = Math.floor(square / 8) + (by === 'w' ? -1 : 1);
      const file = square % 8;
      if (pawnRank >= 0 && pawnRank < 8) {
        if (file > 0 && this.board[pawnRank * 8 + file - 1] === pawn) return true;
        if (file < 7 && this.board[pawnRank * 8 + file + 1] === pawn) return true;
      }
      const knight = by === 'w' ? 'N' : 'n';
      for (const from of KNIGHTS[square]) if (this.board[from] === knight) return true;
      const king = by === 'w' ? 'K' : 'k';
      for (const from of KINGS[square]) if (this.board[from] === king) return true;
      for (let direction = 0; direction < 8; direction++) {
        for (const from of RAYS[square][direction]) {
          const piece = this.board[from];
          if (piece === null) continue;
          if (colorOf(piece) === by) {
            const type = piece.toLowerCase();
            if (type === 'q' || type === (direction < 4 ? 'r' : 'b')) return true;
          }
          break;
        }
      }
      return false;
    }

    inCheck(color = this.turn) {
      if (color !== 'w' && color !== 'b') throw new Error('Invalid color');
      return this._attacked(this._kings[color], opposite(color));
    }

    _pseudoMoves() {
      const result = [];
      const color = this.turn;
      const enemy = opposite(color);
      const add = (from, to, extra) => {
        const move = { from, to };
        if (extra) Object.assign(move, extra);
        result.push(move);
      };
      const pawnMove = (from, to, extra) => {
        if (to < 8 || to >= 56) {
          for (const promotion of PROMOTIONS) add(from, to, Object.assign({}, extra, { promotion }));
        } else add(from, to, extra);
      };
      const canLand = to => this.board[to] === null ||
        (colorOf(this.board[to]) === enemy && this.board[to].toLowerCase() !== 'k');
      for (let from = 0; from < 64; from++) {
        const piece = this.board[from];
        if (piece === null || colorOf(piece) !== color) continue;
        const type = piece.toLowerCase();
        if (type === 'p') {
          const step = color === 'w' ? 8 : -8;
          const to = from + step;
          if (to >= 0 && to < 64 && this.board[to] === null) {
            pawnMove(from, to);
            if (Math.floor(from / 8) === (color === 'w' ? 1 : 6) && this.board[to + step] === null) {
              add(from, to + step);
            }
          }
          for (const df of [-1, 1]) {
            if (from % 8 + df < 0 || from % 8 + df > 7) continue;
            const target = to + df;
            if (target < 0 || target >= 64) continue;
            if (this.board[target] !== null && canLand(target)) pawnMove(from, target);
            else if (target === this._ep && this.board[target] === null &&
              this.board[target - step] === (color === 'w' ? 'p' : 'P')) {
              pawnMove(from, target, { ep: true });
            }
          }
        } else if (type === 'n' || type === 'k') {
          for (const to of (type === 'n' ? KNIGHTS[from] : KINGS[from])) {
            if (canLand(to)) add(from, to);
          }
          if (type === 'k') {
            const home = color === 'w' ? 4 : 60;
            const kingBit = color === 'w' ? 1 : 4;
            const queenBit = color === 'w' ? 2 : 8;
            const rook = color === 'w' ? 'R' : 'r';
            if (from === home && !this._attacked(home, enemy)) {
              if ((this._castling & kingBit) && this.board[home + 3] === rook &&
                this.board[home + 1] === null && this.board[home + 2] === null &&
                !this._attacked(home + 1, enemy) && !this._attacked(home + 2, enemy)) {
                add(from, home + 2, { castle: 'k' });
              }
              if ((this._castling & queenBit) && this.board[home - 4] === rook &&
                this.board[home - 1] === null && this.board[home - 2] === null &&
                this.board[home - 3] === null && !this._attacked(home - 1, enemy) &&
                !this._attacked(home - 2, enemy)) {
                add(from, home - 2, { castle: 'q' });
              }
            }
          }
        } else {
          const first = type === 'b' ? 4 : 0;
          const last = type === 'r' ? 4 : 8;
          for (let direction = first; direction < last; direction++) {
            for (const to of RAYS[from][direction]) {
              if (canLand(to)) add(from, to);
              if (this.board[to] !== null) break;
            }
          }
        }
      }
      return result;
    }

    _push(move) {
      const piece = this.board[move.from];
      const color = this.turn;
      const capturedSquare = move.ep ? move.to + (color === 'w' ? -8 : 8) : move.to;
      const state = {
        move, piece, captured: this.board[capturedSquare], capturedSquare,
        turn: color, castling: this._castling, ep: this._ep,
        halfmove: this._halfmove, fullmove: this._fullmove, king: this._kings[color]
      };
      this.board[move.from] = null;
      this.board[capturedSquare] = null;
      this.board[move.to] = move.promotion
        ? (color === 'w' ? move.promotion.toUpperCase() : move.promotion) : piece;
      if (move.castle) {
        state.rookFrom = move.castle === 'k' ? move.from + 3 : move.from - 4;
        state.rookTo = move.castle === 'k' ? move.from + 1 : move.from - 1;
        state.rook = this.board[state.rookFrom];
        this.board[state.rookFrom] = null;
        this.board[state.rookTo] = state.rook;
      }
      if (piece.toLowerCase() === 'k') {
        this._kings[color] = move.to;
        this._castling &= color === 'w' ? 12 : 3;
      }
      // Rights never return after a rook moves away or is captured on its home square.
      for (const [square, bit] of [[0, 2], [7, 1], [56, 8], [63, 4]]) {
        if (move.from === square || move.to === square) this._castling &= ~bit;
      }
      this._ep = piece.toLowerCase() === 'p' && Math.abs(move.to - move.from) === 16
        ? (move.from + move.to) / 2 : -1;
      this._halfmove = piece.toLowerCase() === 'p' || state.captured !== null ? 0 : this._halfmove + 1;
      if (color === 'b') this._fullmove++;
      this.turn = opposite(color);
      return state;
    }

    _pop(state) {
      const move = state.move;
      this.board[move.to] = null;
      this.board[move.from] = state.piece;
      this.board[state.capturedSquare] = state.captured;
      if (move.castle) {
        this.board[state.rookTo] = null;
        this.board[state.rookFrom] = state.rook;
      }
      this.turn = state.turn;
      this._castling = state.castling;
      this._ep = state.ep;
      this._halfmove = state.halfmove;
      this._fullmove = state.fullmove;
      this._kings[state.turn] = state.king;
    }

    _legalMoves(stopAfterOne = false) {
      const color = this.turn;
      const legal = [];
      for (const move of this._pseudoMoves()) {
        const state = this._push(move);
        const valid = !this.inCheck(color);
        this._pop(state);
        if (valid) {
          legal.push(move);
          if (stopAfterOne) break;
        }
      }
      return legal;
    }

    _publicMove(move) {
      const result = { from: move.from, to: move.to };
      if (move.promotion) result.promotion = move.promotion;
      result.uci = squareName(move.from) + squareName(move.to) + (move.promotion || '');
      return result;
    }

    moves() {
      return this._legalMoves().map(move => this._publicMove(move));
    }

    _san(move, legal) {
      const piece = this.board[move.from];
      const type = piece.toUpperCase();
      const capture = move.ep || this.board[move.to] !== null;
      let san;
      if (move.castle) san = move.castle === 'k' ? 'O-O' : 'O-O-O';
      else {
        san = type === 'P' ? '' : type;
        if (type !== 'P') {
          const alternatives = legal.filter(other => other.from !== move.from &&
            other.to === move.to && this.board[other.from] === piece);
          if (alternatives.length) {
            const sameFile = alternatives.some(other => other.from % 8 === move.from % 8);
            const sameRank = alternatives.some(other => Math.floor(other.from / 8) === Math.floor(move.from / 8));
            if (!sameFile) san += FILES[move.from % 8];
            else if (!sameRank) san += 1 + Math.floor(move.from / 8);
            else san += squareName(move.from);
          }
        } else if (capture) san += FILES[move.from % 8];
        if (capture) san += 'x';
        san += squareName(move.to);
        if (move.promotion) san += '=' + move.promotion.toUpperCase();
      }
      const state = this._push(move);
      if (this.inCheck()) san += this._legalMoves(true).length ? '+' : '#';
      this._pop(state);
      return san;
    }

    move(input) {
      const legal = this._legalMoves();
      let selected = null;
      let san = null;
      if (typeof input === 'string') {
        const text = input.trim();
        if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(text)) {
          selected = legal.find(move => this._publicMove(move).uci === text) || null;
        } else {
          const normalized = text.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
          for (const candidate of legal) {
            const candidateSan = this._san(candidate, legal);
            if (candidateSan === normalized || (!/[+#]$/.test(normalized) &&
              candidateSan.replace(/[+#]$/, '') === normalized)) {
              selected = candidate;
              san = candidateSan;
              break;
            }
          }
        }
      } else if (input !== null && typeof input === 'object') {
        const index = value => typeof value === 'string' ? squareIndex(value) : value;
        const from = index(input.from);
        const to = index(input.to);
        const promotion = input.promotion;
        if (Number.isInteger(from) && from >= 0 && from < 64 && Number.isInteger(to) && to >= 0 && to < 64 &&
          (promotion === undefined || PROMOTIONS.includes(promotion))) {
          selected = legal.find(move => move.from === from && move.to === to &&
            move.promotion === promotion) || null;
        }
      }
      if (!selected) return null;
      if (san === null) san = this._san(selected, legal);
      const fenBefore = this.fen();
      const state = this._push(selected);
      const publicMove = this._publicMove(selected);
      const record = {
        san, uci: publicMove.uci, from: selected.from, to: selected.to,
        piece: state.piece, captured: state.captured, promotion: selected.promotion || null,
        fenBefore, fenAfter: this.fen()
      };
      state.key = this._positionKey();
      this._repetitions.set(state.key, (this._repetitions.get(state.key) || 0) + 1);
      this._stack.push(state);
      this.history.push(record);
      return record;
    }

    undo() {
      if (!this._stack.length) return null;
      const state = this._stack.pop();
      const count = this._repetitions.get(state.key);
      if (count === 1) this._repetitions.delete(state.key);
      else this._repetitions.set(state.key, count - 1);
      this._pop(state);
      return this.history.pop();
    }

    _positionKey() {
      // A FEN target only changes repetition identity if an EP capture is legal,
      // not merely pseudo-legal (e.g. an EP pawn pinned to its king).
      const fields = this.fen().split(' ');
      const effectiveEp = this._ep >= 0 && this._legalMoves().some(move => move.ep)
        ? fields[3] : '-';
      return fields.slice(0, 3).join(' ') + ' ' + effectiveEp;
    }

    _insufficientMaterial() {
      const minor = [];
      for (let square = 0; square < 64; square++) {
        const piece = this.board[square];
        if (piece === null || piece.toLowerCase() === 'k') continue;
        const type = piece.toLowerCase();
        if (type !== 'b' && type !== 'n') return false;
        minor.push({ type, shade: (square % 8 + Math.floor(square / 8)) % 2 });
      }
      if (minor.length < 2) return true;
      // Two knights against a bare king are NOT a dead position: mate is possible.
      return minor.every(piece => piece.type === 'b' && piece.shade === minor[0].shade);
    }

    outcome() {
      if (!this._legalMoves(true).length) {
        if (this.inCheck()) return { type: 'mate', reason: 'mate', winner: opposite(this.turn) };
        return { type: 'draw', reason: 'stalemate', winner: null };
      }
      let reason = null;
      if (this._insufficientMaterial()) reason = 'material';
      else if ((this._repetitions.get(this._positionKey()) || 0) >= 3) reason = 'repetition';
      else if (this._halfmove >= 150) reason = 'seventyfive';
      return reason ? { type: 'draw', reason, winner: null } : null;
    }

    perft(depth) {
      if (!Number.isInteger(depth) || depth < 0) throw new Error('Invalid perft depth');
      if (depth === 0) return 1;
      const legal = this._legalMoves();
      if (depth === 1) return legal.length;
      let nodes = 0;
      for (const move of legal) {
        const state = this._push(move);
        nodes += this.perft(depth - 1);
        this._pop(state);
      }
      return nodes;
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Chess = Chess;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Chess };
})(typeof globalThis !== 'undefined' ? globalThis : this);
