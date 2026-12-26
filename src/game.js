(function(root) {
  'use strict';
  const REASONS = {
    stalemate: 'Пат.',
    material: 'Ничья: мало фигур.',
    repetition: 'Ничья: повтор.',
    seventyfive: 'Ничья: 75 ходов.',
    agreement: 'Ничья: вы договорились.',
    resign: 'Попробуем ещё раз?'
  };
  const LIMITS = Object.freeze({ advices: 5, undos: 3 });
  const NO_GAME = 'Сначала начни бой.';
  const STUCK_TEXT = 'Босс не ответил.';
  const BUSY_TEXT = 'Босс ещё думает.';
  const REVIEW_TEXT = 'Вернись к ходу.';
  const UNDO_BLOCKS = {
    none: NO_GAME,
    finished: 'Возврат не работает.',
    stuck: STUCK_TEXT,
    busy: BUSY_TEXT,
    limit: 'Возвраты закончились.',
    history: 'Возвращать пока нечего.'
  };
  const ADVICE_BLOCKS = {
    none: NO_GAME,
    finished: 'Совет не работает.',
    stuck: STUCK_TEXT,
    busy: BUSY_TEXT,
    review: REVIEW_TEXT
  };
  const DRAW_BLOCKS = {
    none: NO_GAME,
    finished: 'Ничью предлагать поздно.',
    stuck: STUCK_TEXT,
    busy: BUSY_TEXT,
    review: REVIEW_TEXT
  };
  const FALLBACK_REPLY = 'Босс не подумал.';
  const FALLBACK_ADVICE = 'Совет не потрачен.';
  const CONFUSED_TEXT = 'Босс растерялся!';
  const DEVIATION_TEXT = 'Свернул с пути.';
  const DRAW_REFUSE_TEXT = 'Босс хочет играть.';
  // Работа 2H: раньше 10-го полухода босс на ничью не соглашается, иначе первая ничья ×4
  // даётся на первом же ходу. Запись в docs/DECISIONS.md делает интегратор.
  const DRAW_MIN_PLIES = 10;
  const DRAW_LOSS_CP = 300;
  const DRAW_DEPTH = 12;
  const BOOK_ADVICE_PREFIX = 'Книга героя: ';
  const MAX_FAVORITE_PLIES = 4;
  const MINI_IDS = Object.freeze(['capture2', 'castle', 'check', 'promote']);
  const MINI_TOTAL = 3;
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const PIECE_WORDS = { p: 'Пешка', n: 'Конь', b: 'Слон', r: 'Ладья', q: 'Ферзь', k: 'Король' };
  const HEROES = 5;
  function normalizeDifficulty(value) {
    if (!value || typeof value !== 'object' || !value.enabled) return null;
    const int = (raw, min, max, fallback) => {
      const number = Number(raw);
      if (!Number.isFinite(number)) return fallback;
      return Math.min(max, Math.max(min, Math.trunc(number)));
    };
    return { enabled: true, skill: int(value.skill, 0, 20, 10), depth: int(value.depth, 1, 20, 8), miss: int(value.miss, 0, 30, 5) };
  }
  function squareText(index) { return 'abcdefgh'[index % 8] + (Math.floor(index / 8) + 1); }
  function plainMove(move) {
    if (!move) return '';
    const san = String(move.san || '');
    if (/^O-O-O/.test(san)) return 'Длинная рокировка';
    if (/^O-O/.test(san)) return 'Короткая рокировка';
    const piece = PIECE_WORDS[String(move.piece || '').toLowerCase()] || 'Фигура';
    let text = piece + ' ' + squareText(move.from) + ' → ' + squareText(move.to);
    if (move.promotion) text += ' → ' + (PIECE_WORDS[String(move.promotion).toLowerCase()] || 'ферзь');
    if (move.captured) text += ', берёт фигуру';
    return text;
  }
  const errorText = error => (error && error.message) || 'Движок не ответил.';
  const aborted = error => !!error && error.name === 'AbortError';
  function analysisModule() {
    const ns = root.ChessKombat;
    if (ns && ns.Analysis) return ns.Analysis;
    if (typeof require === 'function') {
      try { return require('./analysis.js'); } catch (error) { return null; }
    }
    return null;
  }
  const adviceLimitText = () => 'Советы закончились.';
  const toCount = (value, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.trunc(number) : fallback;
  };
  function materialOf(chess) {
    const material = { w: 0, b: 0 };
    const board = chess && Array.isArray(chess.board) ? chess.board : [];
    for (const piece of board) {
      if (!piece) continue;
      const color = piece === piece.toUpperCase() ? 'w' : 'b';
      material[color] += PIECE_VALUES[piece.toLowerCase()] || 0;
    }
    return material;
  }

  function factOf(chess, move) {
    return {
      color: move.piece === move.piece.toUpperCase() ? 'w' : 'b',
      san: move.san,
      captured: move.captured || null,
      promotion: move.promotion || null,
      check: chess.inCheck(),
      material: materialOf(chess)
    };
  }
  // Детерминированный выбор трёх мини-целей из четырёх по seed (FNV-1a + лавинный шаг).
  function hashText(text) {
    let value = 2166136261;
    for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    value ^= value >>> 16;
    value = Math.imul(value, 0x85ebca6b);
    value ^= value >>> 13;
    value = Math.imul(value, 0xc2b2ae35);
    value ^= value >>> 16;
    return value >>> 0;
  }
  function pickMiniGoals(seed) {
    const base = String(toCount(seed, 1));
    return MINI_IDS.slice()
      .sort((a, b) => hashText(base + ':' + a) - hashText(base + ':' + b) || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, MINI_TOTAL);
  }
  class Game {
    constructor({ Chess, Openings, engine, events, HeroBook }) {
      Object.assign(this, { Chess, Openings, engine, events });
      const ns = root.ChessKombat || {};
      this.HeroBook = HeroBook || ns.HeroBook || null;
      this.state = null;
      this.generation = 0;
    }
    update() { this.events.emit('stateChanged', this.state); }
    message(text) { this.events.emit('message', text); }
    blocked(action) { this.events.emit('blocked', { action: action }); }
    start(boss, tier, fen, opts) {
      const options = opts || {};
      const heroId = Math.min(HEROES, Math.max(1, toCount(options.heroId, 1)));
      const adviceLimit = Math.max(0, toCount(options.adviceLimit, LIMITS.advices));
      const seed = toCount(options.seed, 1);
      const difficulty = normalizeDifficulty(options.difficulty);
      this.generation++;
      this.engine.stop();
      const chess = new this.Chess(fen);
      this.state = {
        chess, boss, tier, playerColor: boss.color === 'w' ? 'b' : 'w',
        heroId, adviceLimit, seed, difficulty, san: [], positions: [chess.fen()], facts: [],
        material0: materialOf(chess), miniIds: pickMiniGoals(seed), mini: [],
        confused: false, confusedRemaining: 0, usedAdvices: 0, usedUndos: 0, usedUndo: false,
        phase: 'playing', result: null, busy: false, stuck: false, viewPly: 0, hint: null,
        engineSource: '', lastMove: null, keepText: null,
        favoritePlies: 0, inBook: true, deviated: false, adviceSource: '', deviationAnnounced: false,
        bookExited: false, exchangeAnnounced: false, exchangePending: null
      };
      this.refresh();
      this.events.emit('faceoff', { boss, tier });
      this.events.emit('gameStart', this.state);
      this.message('РАУНД ' + tier + ' — БОЙ!');
      this.update();
      if (this.finishIfOver()) return;
      if (chess.turn !== this.state.playerColor) this.reply();
    }
    // Закрытый пересчёт производных полей из san и facts: каприз, книга героя, мини-цели.
    // silent === true — восстановление сохранённой партии: поля считаем, события и сообщения не шлём.
    refresh(announce, silent) {
      const quiet = silent === true;
      const s = this.state;
      if (!s) return;
      const previousConfused = s.confused;
      const confusion = this.Openings.confusion(s);
      s.confused = confusion.confused;
      s.confusedRemaining = confusion.remaining;
      const track = this.HeroBook
        ? this.HeroBook.track(s.san, s.heroId, s.playerColor)
        : { count: 0, inBook: true, deviated: false, candidates: [] };
      s.favoritePlies = Math.min(MAX_FAVORITE_PLIES, Math.max(0, toCount(track.count, 0)));
      s.inBook = track.inBook;
      s.deviated = track.deviated;
      const done = this.miniDone();
      const before = Array.isArray(s.mini) ? s.mini : [];
      s.mini = s.miniIds.map(id => ({ id: id, done: done.has(id) }));
      if (s.phase === 'playing' && !quiet) {
        const parts = [];
        if (s.confused && !previousConfused) {
          this.events.emit('confused', confusion);
          parts.push(CONFUSED_TEXT);
        }
        if (s.deviated && !s.deviationAnnounced) {
          s.deviationAnnounced = true;
          parts.push(DEVIATION_TEXT);
        }
        if (parts.length) {
          // Работа 2H: каприз и отклонение в одном такте показываются по очереди — сначала каприз,
          // отклонение ждёт ответа босса (s.keepText). В одной строке больше трёх слов быть не должно.
          this.message(parts[0]);
          if (parts.length > 1) s.keepText = parts.slice(1).join(' ');
        }
        if (!s.deviated) s.deviationAnnounced = false;
      }
      if (!quiet) {
        for (let index = 0; index < s.mini.length; index += 1) {
          const goal = s.mini[index];
          const was = before[index] && before[index].id === goal.id ? before[index].done : false;
          if (goal.done && !was) this.events.emit('miniGoal', { id: goal.id, index: index, total: s.mini.length });
        }
      }
    }
    // Какие из мини-целей выполнены по фактам партии.
    miniDone() {
      const s = this.state;
      const done = new Set();
      const player = s.playerColor;
      const facts = Array.isArray(s.facts) ? s.facts : [];
      const base = s.material0 || { w: 0, b: 0 };
      let captures = 0;
      for (let index = 0; index < facts.length; index += 1) {
        const fact = facts[index];
        if (!fact || fact.color !== player) continue;
        if (fact.captured) {
          const before = index > 0 && facts[index - 1] ? facts[index - 1].material[player] : base[player];
          const settled = index + 1 < facts.length || s.phase === 'finished';
          const after = index + 1 < facts.length && facts[index + 1] ? facts[index + 1].material[player] : fact.material[player];
          if (settled && after >= before) captures += 1;
        }
        if (typeof fact.san === 'string' && /^O-O/.test(fact.san)) done.add('castle');
        if (fact.check) done.add('check');
        if (fact.promotion) done.add('promote');
      }
      if (captures >= 2) done.add('capture2');
      return done;
    }
    // Книжный ход героя в текущей позиции: { san, uci } либо null. Легальность проверяется
    // на отдельной копии позиции — состояние партии не меняется.
    bookMove() {
      const s = this.state;
      if (!this.HeroBook || !s || s.phase !== 'playing') return null;
      const fen = s.chess.fen();
      const probe = new this.Chess(fen);
      const isLegal = san => {
        const move = probe.move(san);
        if (!move) return false;
        probe.undo();
        return true;
      };
      let san = null;
      try { san = this.HeroBook.next(s.san, s.heroId, s.playerColor, isLegal); } catch (error) { san = null; }
      if (!san) return null;
      const move = new this.Chess(fen).move(san);
      return move ? { san: move.san, uci: move.uci, plain: plainMove(move) } : null;
    }
    finishIfOver() {
      const s = this.state;
      const outcome = s.chess.outcome();
      if (!outcome) return false;
      this.finish(outcome.type === 'draw' ? 'draw' : outcome.winner === s.playerColor ? 'win' : 'loss', outcome.reason);
      return true;
    }
    finish(result, reason) {
      const s = this.state;
      s.phase = 'finished'; s.busy = false; s.result = { result, reason };
      this.refresh();
      this.events.emit(result === 'draw' ? 'draw' : 'mate', s.result);
      this.message(REASONS[reason] || (result === 'win' ? 'Мат! Ты победил!' : 'Мат. Ещё раз?'));
      this.update();
    }
    record(move) {
      const s = this.state;
      s.san.push(move.san);
      s.positions.push(s.chess.fen());
      s.facts.push(factOf(s.chess, move));
      // Равный размен (ТЗ §9.2, работа 4A): одно событие на серию взятий; тихий ход сбрасывает серию.
      if (move.captured) {
        const Analysis = analysisModule();
        if (Analysis && typeof Analysis.equalExchange === 'function' && !s.exchangeAnnounced) {
          const exchange = Analysis.equalExchange(s.facts, s.playerColor, 3);
          if (exchange && exchange.equal) {
            s.exchangeAnnounced = true;
            s.exchangePending = exchange;
          }
        }
      } else {
        s.exchangeAnnounced = false;
      }
      s.viewPly = s.san.length; s.hint = null; s.adviceSource = ''; s.lastMove = move;
      this.refresh(true);
      if (s.exchangePending) {
        const exchange = s.exchangePending;
        s.exchangePending = null;
        this.events.emit('equalExchange', {
          ply: s.san.length, delta: exchange.delta, captures: exchange.captures,
          fromPly: exchange.fromPly, toPly: exchange.toPly
        });
      }
      if (move.captured) this.events.emit(move.piece === move.piece.toUpperCase() ? (s.playerColor === 'w' ? 'myCapture' : 'theirCapture') : (s.playerColor === 'b' ? 'myCapture' : 'theirCapture'), move);
      if (/^O-O/.test(move.san)) this.events.emit('castling', move);
      if (s.chess.inCheck()) this.events.emit('check', move);
      this.update();
    }
    turnBlock() {
      const s = this.state;
      if (!s) return 'none';
      if (s.phase !== 'playing') return 'finished';
      if (s.stuck) return 'stuck';
      if (s.busy || s.chess.turn !== s.playerColor) return 'busy';
      if (s.viewPly !== s.san.length) return 'review';
      return null;
    }
    play(from, to, promotion) {
      const block = this.turnBlock();
      if (block === 'none') { this.blocked('play'); this.message(NO_GAME); return false; }
      if (block === 'finished') { this.blocked('play'); this.message('Бой завершён.'); return false; }
      if (block === 'stuck') { this.blocked('play'); this.message(STUCK_TEXT); return false; }
      if (block === 'busy') { this.blocked('play'); this.message('Сейчас думает босс.'); return false; }
      if (block === 'review') { this.blocked('play'); this.message(REVIEW_TEXT); return false; }
      const s = this.state;
      const moves = s.chess.moves().filter(move => move.from === from && move.to === to);
      if (moves.length && moves[0].promotion && !promotion) {
        this.events.emit('promotionRequested', { from, to }); return false;
      }
      const move = s.chess.move({ from, to, promotion });
      if (!move) {
        const piece = s.chess.board[from];
        this.blocked('play');
        this.message(!piece ? 'Выбери свою фигуру.' : ((piece === piece.toUpperCase() ? 'w' : 'b') !== s.playerColor) ? 'Это фигура босса.' : s.chess.inCheck() ? 'Защити короля.' : 'Так не ходят.');
        return false;
      }
      this.record(move);
      if (!this.finishIfOver()) this.reply();
      return true;
    }
    // Случайный промах босса не должен просто так отдавать фигуру: из легальных ходов
    // оставляем те, после которых соперник не забирает материал даром (без размена).
    safeMissMoves(chess, legal) {
      if (!chess || !Array.isArray(legal) || legal.length < 2) return legal;
      const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
      const fen = chess.fen();
      const safe = [];
      for (const uci of legal) {
        let probe = null;
        try {
          probe = new this.Chess(fen);
          if (!probe.move(uci)) continue;
        } catch (error) { continue; }
        let worstLoss = 0;
        let replies = [];
        try { replies = probe.moves(); } catch (error) { replies = []; }
        for (const reply of replies) {
          const hit = probe.move(reply.uci);
          if (!hit) continue;
          if (hit.captured) {
            const gain = VALUES[hit.captured] || 0;
            let recapture = 0;
            let answers = [];
            try { answers = probe.moves(); } catch (error) { answers = []; }
            for (const answer of answers) {
              const back = probe.move(answer.uci);
              if (back && back.captured) recapture = Math.max(recapture, VALUES[back.captured] || 0);
              if (back) probe.undo();
            }
            const loss = gain - recapture;
            if (loss > worstLoss) worstLoss = loss;
          }
          probe.undo();
        }
        if (worstLoss <= 1) safe.push(uci);
      }
      return safe.length ? safe : legal;
    }

    async reply() {
      const s = this.state;
      const generation = this.generation;
      if (!s || s.phase !== 'playing' || s.busy || s.chess.turn === s.playerColor) return;
      s.busy = true; this.update();
      try {
        const book = this.Openings.bookMove(s, s.seed + s.san.length);
        let move = null;
        if (book) {
          await new Promise(resolve => setTimeout(resolve, 180));
          if (generation !== this.generation) return;
          move = s.chess.move(book);
          if (move) s.engineSource = 'book';
        }
        if (!move) {
          if (!s.bookExited) {
            s.bookExited = true;
            this.events.emit('outOfBook', { ply: s.san.length });
          }
          const legalMoves = s.chess.moves().map(move => move.uci);
          const result = await this.engine.go(s.chess.fen(), {
            tier: s.tier, seed: s.seed + s.san.length,
            difficulty: s.difficulty,
            missMultiplier: this.Openings.confusion(s).missMultiplier,
            legalMoves: legalMoves,
            missPicker: legal => this.safeMissMoves(s.chess, legal)
          });
          if (generation !== this.generation) return;
          move = s.chess.move(result.move); s.engineSource = result.source;
          if (!move) throw new Error('Нет хода босса.');
        }
        s.busy = false;
        this.record(move);
        const keep = s.keepText; s.keepText = null;
        if (!this.finishIfOver()) {
          // Одна строка — не длиннее трёх слов (работа 2H). По важности: шах, отложенная реплика,
          // «босс не подумал» (её дублирует строка состояния движка), иначе «Твой ход!».
          if (s.chess.inCheck()) this.message('Шах! Защити короля.');
          else if (keep) this.message(keep);
          else if (s.engineSource === 'fallback') this.message(FALLBACK_REPLY);
          else this.message('Твой ход!');
        }
      } catch (error) {
        if (generation !== this.generation || aborted(error)) return;
        this.recoverReply(error);
      }
    }
    recoverReply(error) {
      const s = this.state;
      s.busy = false; s.keepText = null;
      const undone = s.chess.turn !== s.playerColor && s.chess.history.length ? s.chess.undo() : null;
      if (undone) {
        s.san.pop(); s.positions.pop(); s.facts.pop();
        s.viewPly = s.san.length; s.hint = null; s.adviceSource = ''; s.lastMove = s.chess.history.at(-1) || null;
        s.exchangeAnnounced = false; s.exchangePending = null;
        this.refresh();
      } else {
        s.stuck = true;
        this.refresh();
      }
      this.events.emit('engineStatus', errorText(error));
      this.message(undone ? 'Твой ход вернулся.' : STUCK_TEXT);
      this.update();
    }
    // null — совет можно дать; иначе причина отказа.
    adviceBlock() {
      const s = this.state;
      if (!s) return 'none';
      const block = this.turnBlock();
      if (block) return block;
      // Лимит касается только советов друга: книга героя подсказывает бесплатно и без лимита.
      if (s.usedAdvices >= s.adviceLimit && !this.bookMove()) return 'limit';
      return null;
    }
    setAdviceLimit(n) {
      const s = this.state;
      if (!s) return;
      const value = Number(n);
      if (!Number.isFinite(value)) return;
      s.adviceLimit = Math.max(0, Math.trunc(value));
      this.update();
    }
    async advice() {
      const s = this.state;
      const block = this.adviceBlock();
      if (block) {
        this.blocked('advice');
        this.message(block === 'limit' ? adviceLimitText(s.adviceLimit) : ADVICE_BLOCKS[block]);
        return;
      }
      const generation = this.generation;
      const book = this.bookMove();
      if (book) {
        s.hint = book.uci; s.adviceSource = 'book';
        this.events.emit('adviceUsed', { source: 'book', move: book.uci });
        this.message(BOOK_ADVICE_PREFIX + book.san + (book.plain ? ' — ' + book.plain : ''));
        this.update();
        return;
      }
      if (s.usedAdvices >= s.adviceLimit) {
        this.blocked('advice');
        this.message(adviceLimitText(s.adviceLimit));
        return;
      }
      s.busy = true; this.update();
      try {
        const result = await this.engine.go(s.chess.fen(), { tier: s.tier, advice: true, seed: s.seed, legalMoves: s.chess.moves().map(move => move.uci) });
        if (generation !== this.generation) return;
        if (!result.move) throw new Error('Нет совета.');
        if (result.source !== 'stockfish') {
          s.busy = false;
          this.message(FALLBACK_ADVICE);
          this.update();
          return;
        }
        s.usedAdvices++; s.hint = result.move; s.busy = false; s.adviceSource = 'friend';
        this.events.emit('adviceUsed', Object.assign({}, result, { source: 'friend' }));
        this.message('Совет: ' + result.move.slice(0, 2) + ' → ' + result.move.slice(2, 4));
        this.update();
      } catch (error) {
        if (generation !== this.generation || aborted(error)) return;
        s.busy = false; this.message(errorText(error)); this.update();
      }
    }
    undoBlock() {
      const s = this.state;
      if (!s) return 'none';
      if (s.phase !== 'playing') return 'finished';
      if (s.stuck) return 'stuck';
      if (s.busy) return 'busy';
      if (s.usedUndos >= LIMITS.undos) return 'limit';
      if (s.chess.history.length < 2) return 'history';
      const last = s.chess.history.at(-1);
      const before = s.chess.history.at(-2);
      const color = move => move.piece === move.piece.toUpperCase() ? 'w' : 'b';
      return color(last) !== s.playerColor && color(before) === s.playerColor ? null : 'history';
    }
    canUndo() { return this.undoBlock() === null; }
    undo() {
      const block = this.undoBlock();
      if (block) { this.blocked('undo'); this.message(UNDO_BLOCKS[block]); return; }
      const s = this.state;
      this.generation++; this.engine.stop();
      s.chess.undo(); s.chess.undo();
      s.san.splice(-2); s.positions.splice(-2); s.facts.splice(-2);
      s.seed++; s.usedUndos++; s.usedUndo = true;
      s.hint = null; s.adviceSource = ''; s.lastMove = s.chess.history.at(-1) || null;
      s.viewPly = s.san.length; s.keepText = null;
      s.exchangeAnnounced = false; s.exchangePending = null;
      this.refresh();
      this.events.emit('undoUsed', { seed: s.seed, usedUndos: s.usedUndos });
      this.message('Ход возвращён.'); this.update();
    }
    view(ply) {
      if (!this.state || !Number.isInteger(ply)) return;
      this.state.viewPly = Math.max(0, Math.min(this.state.san.length, ply)); this.update();
    }
    resign() {
      if (!this.state) { this.message(NO_GAME); return; }
      if (this.state.phase !== 'playing') { this.message('Бой окончен.'); return; }
      this.generation++; this.engine.stop(); this.finish('loss', 'resign');
    }
    abandon() {
      const s = this.state;
      if (!s || s.phase !== 'playing') return false;
      this.generation++;
      this.engine.stop();
      s.phase = 'abandoned';
      s.busy = false;
      s.result = null;
      s.hint = null;
      s.keepText = null;
      this.update();
      return true;
    }

    // --- сохранение незавершённой партии для продолжения (выход из боя / перезагрузка) ---

    snapshot() {
      const s = this.state;
      if (!s || s.phase !== 'playing') return null;
      return {
        v: 1,
        bossId: s.boss && Number.isFinite(Number(s.boss.id)) ? Number(s.boss.id) : 0,
        tier: s.tier,
        fen: Array.isArray(s.positions) && s.positions[0] ? s.positions[0] : '',
        heroId: s.heroId,
        adviceLimit: s.adviceLimit,
        seed: s.seed,
        difficulty: s.difficulty ? { enabled: true, skill: s.difficulty.skill, depth: s.difficulty.depth, miss: s.difficulty.miss } : null,
        san: Array.isArray(s.san) ? s.san.slice() : [],
        usedAdvices: s.usedAdvices,
        usedUndos: s.usedUndos,
        usedUndo: !!s.usedUndo,
        favoritePlies: s.favoritePlies,
        inBook: !!s.inBook,
        deviated: !!s.deviated,
        deviationAnnounced: !!s.deviationAnnounced,
        bookExited: !!s.bookExited,
        exchangeAnnounced: !!s.exchangeAnnounced,
        hint: typeof s.hint === 'string' ? s.hint : null,
        adviceSource: typeof s.adviceSource === 'string' ? s.adviceSource : '',
        engineSource: typeof s.engineSource === 'string' ? s.engineSource : '',
        savedAt: Date.now()
      };
    }

    // Восстановить незавершённую партию из снимка. Возвращает state или null, если снимок не подходит.
    restore(snapshot, boss) {
      if (!snapshot || typeof snapshot !== 'object' || snapshot.v !== 1) return null;
      if (!boss || typeof boss !== 'object' || !Number.isFinite(Number(boss.id))) return null;
      const rawSan = Array.isArray(snapshot.san) ? snapshot.san : [];
      if (rawSan.length > 600) return null;
      const fen = typeof snapshot.fen === 'string' && snapshot.fen ? snapshot.fen : '';
      let chess = null;
      try { chess = fen ? new this.Chess(fen) : new this.Chess(); } catch (error) { return null; }
      const material0 = materialOf(chess);
      const positions = [chess.fen()];
      const facts = [];
      const sans = [];
      for (const raw of rawSan) {
        if (typeof raw !== 'string' || !raw) return null;
        let move = null;
        try { move = chess.move(raw); } catch (error) { return null; }
        if (!move) return null;
        sans.push(move.san);
        positions.push(chess.fen());
        facts.push(factOf(chess, move));
      }
      // Завершённую партию продолжать нельзя — её место в итоге и журнале.
      if (chess.outcome()) return null;
      const seed = Math.max(1, toCount(snapshot.seed, 1));
      const heroId = Math.min(HEROES, Math.max(1, toCount(snapshot.heroId, 1)));
      const limitRaw = Number(snapshot.adviceLimit);
      const adviceLimit = Number.isFinite(limitRaw) ? Math.max(0, Math.trunc(limitRaw)) : LIMITS.advices;
      const tier = Math.min(5, Math.max(1, toCount(snapshot.tier, boss.tier || 1)));
      this.generation++;
      this.engine.stop();
      this.state = {
        chess, boss, tier,
        playerColor: boss.color === 'w' ? 'b' : 'w',
        heroId, adviceLimit, seed, difficulty: normalizeDifficulty(snapshot.difficulty),
        san: sans, positions, facts,
        material0, miniIds: pickMiniGoals(seed), mini: [],
        confused: false, confusedRemaining: 0,
        usedAdvices: Math.max(0, toCount(snapshot.usedAdvices, 0)),
        usedUndos: Math.max(0, toCount(snapshot.usedUndos, 0)),
        usedUndo: snapshot.usedUndo === true,
        phase: 'playing', result: null, busy: false, stuck: false, viewPly: sans.length,
        hint: typeof snapshot.hint === 'string' ? snapshot.hint : null,
        engineSource: typeof snapshot.engineSource === 'string' ? snapshot.engineSource : '',
        lastMove: chess.history.at(-1) || null,
        keepText: null,
        favoritePlies: Math.max(0, toCount(snapshot.favoritePlies, 0)),
        inBook: snapshot.inBook !== false,
        deviated: snapshot.deviated === true,
        adviceSource: typeof snapshot.adviceSource === 'string' ? snapshot.adviceSource : '',
        deviationAnnounced: snapshot.deviationAnnounced === true,
        bookExited: snapshot.bookExited === true,
        exchangeAnnounced: snapshot.exchangeAnnounced === true,
        exchangePending: null,
        resumed: true
      };
      this.refresh(false, true);
      this.events.emit('gameStart', this.state);
      this.update();
      if (chess.turn !== this.state.playerColor) this.reply();
      return this.state;
    }
    async offerDraw() {
      const block = this.turnBlock();
      if (block) { this.blocked('draw'); this.message(DRAW_BLOCKS[block]); return; }
      const s = this.state;
      // Работа 2H: раньше 10-го полухода босс ничью не даёт — иначе первая ничья ×4 на каждом
      // слоте берётся на первом же ходу. Движок при этом не опрашиваем.
      if (s.san.length < DRAW_MIN_PLIES) { this.message(DRAW_REFUSE_TEXT); return; }
      const generation = this.generation;
      s.busy = true; this.update();
      try {
        const result = await this.engine.go(s.chess.fen(), {
          analysis: true, depth: DRAW_DEPTH, seed: s.seed,
          legalMoves: s.chess.moves().map(move => move.uci)
        });
        if (generation !== this.generation) return;
        s.busy = false;
        if (result.source !== 'stockfish' || result.depth < DRAW_DEPTH ||
            !Number.isFinite(result.depth) || !Number.isFinite(result.cp) && !Number.isFinite(result.mate)) {
          this.message('Попробуй ещё раз.');
        } else {
          // Сейчас ходит игрок, поэтому положительная оценка означает проигрыш босса.
          const bossLosing = result.mate != null
            ? Number.isFinite(result.mate) && result.mate > 0
            : result.cp >= DRAW_LOSS_CP;
          if (bossLosing) this.finish('draw', 'agreement');
          else this.message(DRAW_REFUSE_TEXT);
        }
        this.update();
      } catch (error) {
        if (generation !== this.generation || aborted(error)) return;
        s.busy = false; this.message(errorText(error)); this.update();
      }
    }
    summary() {
      const s = this.state;
      if (!s || s.phase !== 'finished' || !s.result) return null;
      const off = { name: '', eco: '', ply: 0, side: 'off' };
      const journal = this.HeroBook
        ? this.HeroBook.journal(s.san, s.heroId, s.playerColor)
        : { openingWhite: off, openingBlack: off };
      return {
        heroId: s.heroId,
        bossId: s.boss.id,
        tier: s.tier,
        playerColor: s.playerColor,
        result: s.result.result,
        reason: s.result.reason,
        usedAdvices: s.usedAdvices,
        usedUndos: s.usedUndos,
        confusedBoss: s.confused,
        favoritePlies: s.favoritePlies,
        mini: s.mini.filter(goal => goal.done).length,
        openingWhite: journal.openingWhite,
        openingBlack: journal.openingBlack,
        san: s.san.slice(),
        seed: s.seed
      };
    }
  }
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Game = Game;
  root.ChessKombat.DrawReasons = REASONS;
  root.ChessKombat.LIMITS = LIMITS;
  root.ChessKombat.STUCK_TEXT = STUCK_TEXT;
  if (typeof module !== 'undefined') module.exports = { Game, REASONS, LIMITS };
})(globalThis);
