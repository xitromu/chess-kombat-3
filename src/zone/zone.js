(function(root) {
  'use strict';
  // Экран «Тренировочный загон» — docs/briefs/4e.md §4, docs/TZ.md §2.1 (шаг 5), §8.4, §8.5.
  // Данные даёт часть A (puzzles.js): обращения к ним ленивые, поэтому экран работает и без них.
  // Правила награды — только в src/zone/model.js; профиль меняется единственным Store.update.
  // Доска — src/ui/board.js, как в бою, но на отдельной шине событий: ходы задач не уходят в игру.

  const PUZZLES = 'Puzzles';
  const REVERT_MS = 460;      // «фигура возвращается»
  const REPLY_MS = 380;       // авто-ответ соперника в матче из двух ходов
  const DEMO_MS = 420;        // показ продолжения в «лучшем ходе»
  const GAP_MS = 260;
  // Девять тем доски из настроек (3C) — те же значения, что у бойовой #board в src/css/game.css.
  const THEMES = ['confetti', 'ice', 'forest', 'sea', 'sand', 'night', 'space', 'pixel', 'gold'];

  const TEXT = {
    noData: 'Задач пока нет.',
    badTask: 'Задача сломана.',
    yourMove: 'Твой ход!',
    wrong: 'Не этот ход.',
    notMate: 'Это не мат.',
    busy: 'Подожди немного.',
    solved: 'Решено!',
    hint: 'Смотри клетку.',
    skipped: 'Пропущено.',
    jarFull: 'Банка полна',
    jarNote: 'без монеток',
    daily: 'Задание дня',
    repeat: 'Повтор задачи',
    weak: 'Слабое место',
    attempt: 'Попытка',
    reply: 'Ход соперника.',
    empty: 'Раздел пуст.'
  };
  const TYPE_INFO = {
    mate1: { icon: 'i-mate1', label: 'Мат в 1', words: 'мат в 1' },
    mate2: { icon: 'i-mate2', label: 'Мат в 2', words: 'мат в 2' },
    best: { icon: 'i-spark', label: 'Лучший ход', words: 'лучший ход' }
  };

  function dependency(name, path) {
    const ns = root.ChessKombat;
    if (ns && ns[name]) return ns[name];
    if (typeof require === 'function') {
      const loaded = require(path);
      if (loaded && loaded[name]) return loaded[name];
      if (loaded) return loaded;
    }
    throw new Error('Не подключён модуль ' + name + '.');
  }

  // puzzles.js интегрируется отдельно и может отсутствовать — экран не падает, а просит подождать.
  function soft(name, path) {
    try { return dependency(name, path); } catch (error) { return null; }
  }

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function list(value) {
    return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item) : [];
  }

  function dayOf(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
  }

  // SAN из данных и SAN движка могут различаться «+/−» и рокировкой: сверяем uci, а не строку.
  function normalize(value) {
    return String(value || '').trim().replace(/[+#]$/, '').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
  }

  class Zone {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store;
      this.events = opts.events;
      this.audio = opts.audio;
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.promotion = opts.promotion || null;   // { open(move, onPick) } — общий диалог превращения
      this.now = typeof opts.now === 'function' ? opts.now : () => new Date();
      this.doc = opts.dom || (root.document || null);
      this.Chess = opts.Chess || null;
      this.timers = new Set();
      this.active = false;
      this.section = 0;
      this.puzzle = null;
      this.state = null;
      this.lock = false;
      this.attempts = 1;
      this.hintUsed = false;
      this.seekFails = 0;
      this.stage = 'idle';
      this.awarded = false;
      this.cache = { source: null, entries: [] };

      const doc = this.doc;
      const find = id => (doc && typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);
      this.el = {
        hall: find('zone-hall'), cards: find('zone-cards'), tasks: find('zone-tasks'),
        taskHead: find('zone-task-head'), taskName: find('zone-task-name'),
        jar: find('zone-jar'), stars: find('zone-stars'), note: find('zone-note'),
        daily: find('zone-daily'), weakNote: find('zone-weak'),
        taskNote: find('zone-task-note'),
        solver: find('zone-solver'), board: find('zone-board'), title: find('zone-task-title'),
        chip: find('zone-attempts'), message: find('zone-message'), actions: find('zone-actions'),
        hint: find('zone-hint'), skip: find('zone-skip'), exit: find('zone-exit'),
        result: find('zone-solved'), reward: find('zone-reward'),
        more: find('zone-more'), toSection: find('zone-to-section'), back: find('zone-back')
      };
      if (doc && typeof doc.addEventListener === 'function') {
        if (this.el.cards) this.el.cards.addEventListener('click', event => this.onCard(event));
        if (this.el.tasks) this.el.tasks.addEventListener('click', event => this.onTask(event));
        if (this.el.daily) this.el.daily.addEventListener('click', () => this.openDaily());
        if (this.el.hint) this.el.hint.addEventListener('click', () => this.showHint());
        if (this.el.skip) this.el.skip.addEventListener('click', () => this.skip());
        if (this.el.exit) this.el.exit.addEventListener('click', () => this.close());
        if (this.el.more) this.el.more.addEventListener('click', () => this.solveNext());
        if (this.el.toSection) this.el.toSection.addEventListener('click', () => this.toSection());
        if (this.el.back) this.el.back.addEventListener('click', () => this.close());
      }
      this.wireBoard();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
        this.events.on('profileChanged', () => { if (this.active && this.stage === 'idle') this.render(); });
      }
    }

    // --- зависимости и данные ---

    model() { return this._model || (this._model = soft('ZoneModel', './model.js')); }
    data() { return soft(PUZZLES, '../../puzzles.js'); }
    chessClass() { return this.Chess || (this._chess = this._chess || soft('Chess', '../chess/chess.js')); }

    entries() {
      const source = this.data();
      if (!source) return [];
      if (this.cache.source === source) return this.cache.entries;
      const rows = Array.isArray(source.entries) ? source.entries : [];
      this.cache = { source, entries: rows.filter(row => isPlain(row) && typeof row.id === 'string' && row.id) };
      return this.cache.entries;
    }

    count() {
      const source = this.data();
      const number = Number(source && source.count);
      if (Number.isFinite(number) && number > 0) return Math.trunc(number);
      return this.entries().length;
    }

    byId(id) {
      const source = this.data();
      if (source && typeof source.byId === 'function') {
        try {
          const found = source.byId(id);
          if (isPlain(found)) return found;
        } catch (error) { /* данные могут отдать null — ищем сами */ }
      }
      return this.entries().find(row => row.id === id) || null;
    }

    bySection(section) {
      const source = this.data();
      if (source && typeof source.bySection === 'function') {
        try {
          const found = source.bySection(section);
          if (Array.isArray(found)) return found.filter(row => isPlain(row) && row.id);
        } catch (error) { /* считаем вручную */ }
      }
      return this.entries().filter(row => Number(row.section) === Number(section));
    }

    // Подписи разделов — реальный API openings.js (§1 брифа), разделы puzzles.js только как запасной вариант.
    sectionName(section) {
      const source = this.data();
      if (source && Array.isArray(source.sections)) {
        const found = source.sections.find(row => isPlain(row) && Number(row.section) === Number(section));
        if (found && typeof found.name === 'string' && found.name) return found.name;
      }
      const openings = soft('Openings', '../../openings.js');
      const lines = openings && Array.isArray(openings.lines) ? openings.lines : [];
      const line = lines.find(row => isPlain(row) && Number(row.id) === Number(section));
      if (line && typeof line.name === 'string' && line.name) return line.name;
      return 'Раздел ' + section;
    }

    dailyPuzzle() {
      const model = this.model();
      if (!model) return null;
      const day = this.today();
      const total = this.count();
      return this.entries().find(row => model.isDaily(day, row, total)) || null;
    }

    today() { return dayOf(this.now()); }

    // Тема доски — из настроек ребёнка, как в бою (src/main.js renderProfile).
    applyTheme() {
      const el = this.el.board;
      if (!el) return;
      const profile = this.store && this.store.profile ? this.store.profile : {};
      const raw = String((profile.settings && profile.settings.boardTheme) || '').replace(/^theme-/, '');
      const BoardStyle = root.ChessKombat && root.ChessKombat.BoardStyle;
      if (BoardStyle && typeof BoardStyle.applyTo === 'function') {
        BoardStyle.applyTo(el, profile.settings && profile.settings.boardTheme);
        return;
      }
      el.dataset.theme = THEMES.indexOf(raw) >= 0 ? raw : 'confetti';
    }

    sound(name) {
      if (this.audio && typeof this.audio.play === 'function') {
        try { this.audio.play(name); } catch (error) { /* звук не критичен */ }
      }
    }

    note(text) {
      if (this.el.note) this.el.note.textContent = text || '';
    }

    message(text) {
      if (this.el.message) this.el.message.textContent = text || '';
    }

    after(ms, action) {
      const handle = root.setTimeout(() => {
        this.timers.delete(handle);
        try { action(); } catch (error) { /* таймер не должен ронять экран */ }
      }, ms);
      this.timers.add(handle);
      return handle;
    }

    clearTimers() {
      for (const handle of this.timers) root.clearTimeout(handle);
      this.timers.clear();
    }

    // --- доска на отдельной шине ---

    wireBoard() {
      if (!this.el.board || !this.doc) return;
      const Events = soft('Events', '../events.js');
      const Board = soft('Board', '../ui/board.js');
      const Chess = this.chessClass();
      if (!Events || !Board || !Chess) return;
      this.bus = new Events();
      this.board = new Board(this.el.board, this.bus, Chess);
      this.bus.on('message', text => this.onBoardMessage(text));
      this.bus.on('playRequested', move => this.onPlay(move));
    }

    // Сообщения боевой доски переведены на язык задач (те же три слова максимум).
    onBoardMessage(text) {
      const known = {
        'Бой завершён.': TEXT.solved, 'Сейчас думает босс.': TEXT.busy, 'Вернись к ходу.': TEXT.busy,
        'Это фигура босса.': TEXT.wrong, 'Выбери свою фигуру.': TEXT.wrong,
        'Защити короля.': TEXT.wrong, 'Нет свободного хода.': TEXT.wrong, 'Фигура уже выбрана.': TEXT.yourMove
      };
      this.message(known[text] || TEXT.wrong);
      this.sound('blocked');
    }

    onScreen(info) {
      const name = info && info.name;
      this.active = name === 'zone';
      if (!this.active) { this.clearTimers(); this.lock = false; return; }
      // Вход из Базы: решатель закрыт, витрина нарисована заново — следов прошлой задачи нет.
      this.close();
    }

    // --- витрина: десять разделов, банка, выучка ---

    render() {
      const model = this.model();
      if (!this.el.cards) return;
      if (!model || !this.data() || !this.entries().length) {
        this.el.cards.replaceChildren();
        if (this.el.tasks) this.el.tasks.replaceChildren();
        if (this.el.taskHead) this.el.taskHead.hidden = true;
        this.note(TEXT.noData);
        this.renderCounters(model);
        return;
      }
      this.note('');
      this.renderCounters(model);
      this.renderCards(model);
      if (this.section) this.renderTasks(model); else if (this.el.taskHead) this.el.taskHead.hidden = true;
    }

    renderCounters(model) {
      const profile = this.store && this.store.profile ? this.store.profile : {};
      const total = this.count();
      const prog = model ? model.progress(profile) : { stars: 0, solved: 0 };
      if (this.el.stars) {
        this.el.stars.innerHTML = this.icon('i-star') + '<span class="zone-label">Выучка</span><b>' + prog.solved + '/' + total + '</b>';
        this.el.stars.setAttribute('aria-label', 'Выучка: решено ' + prog.solved + ' из ' + total);
        this.el.stars.setAttribute('title', 'Выучка — сколько задач ты уже решил');
      }
      if (this.el.jar) {
        const filled = model ? model.candies(profile, this.today()) : 0;
        const cap = model ? model.dailyCap() : 10;
        const slots = [];
        for (let i = 0; i < cap; i += 1) slots.push('<i class="jar-slot' + (i < filled ? ' is-full' : '') + '"></i>');
        this.el.jar.innerHTML = this.icon('i-jar') + '<span class="zone-label">Банка дня</span><span class="jar-slots">' + slots.join('') + '</span>';
        this.el.jar.setAttribute('aria-label', 'Банка дня: ' + filled + ' из ' + cap);
        this.el.jar.setAttribute('title', 'Банка дня — сладости за решённые сегодня задачи, до 10 штук');
        this.el.jar.classList.toggle('is-full', filled >= cap);
      }
      const weak = model ? model.weak(profile) : null;
      if (this.el.weakNote) {
        this.el.weakNote.hidden = !weak;
        this.el.weakNote.innerHTML = weak ? this.icon('i-weak') + '<span>' + TEXT.weak + '</span><b>' +
          this.escape(this.sectionName(weak)) + '</b>' : '';
        if (weak) {
          this.el.weakNote.setAttribute('aria-label', TEXT.weak + ': ' + this.sectionName(weak));
          this.el.weakNote.setAttribute('title', 'Слабое место — раздел, где чаще всего не получается. Начни с него!');
        }
      }
      if (this.el.daily) {
        const daily = this.dailyPuzzle();
        this.el.daily.hidden = !daily;
        if (daily) this.el.daily.dataset.puzzle = daily.id;
      }
    }

    renderCards(model) {
      const profile = this.store && this.store.profile ? this.store.profile : {};
      const zone = isPlain(profile.zone) ? profile.zone : {};
      const weak = model.weak(profile);
      const rows = [];
      for (let section = 1; section <= 10; section += 1) {
        const tasks = this.bySection(section);
        let solved = 0;
        let stars = 0;
        for (const task of tasks) {
          const record = zone[task.id];
          if (isPlain(record) && record.solved === true) {
            solved += 1;
            if (record.star === true) stars += 1;
          }
        }
        const name = this.sectionName(section);
        const open = this.section === section;
        rows.push('<button class="zone-card' + (weak === section ? ' is-weak' : '') + (open ? ' is-open' : '') +
          '" type="button" data-section="' + section + '" aria-pressed="' + (open ? 'true' : 'false') + '"' +
          ' aria-label="Раздел ' + section + ', ' + this.escape(name) + ', решено ' + solved + ' из ' + tasks.length +
          ', звёзд ' + stars + (weak === section ? ', ' + TEXT.weak : '') + '">' +
          '<span class="zone-card-head"><b class="zone-card-name">' + this.escape(name) + '</b>' +
          (weak === section ? '<span class="zone-flag">' + this.icon('i-weak') + '<span>' + TEXT.weak + '</span></span>' : '') +
          '</span>' +
          '<span class="zone-card-foot"><span class="zone-done">' + solved + '/' + tasks.length + '</span>' +
          '<span class="zone-stars">' + this.icon('i-star') + stars + '</span></span>' +
          '</button>');
      }
      this.el.cards.innerHTML = rows.join('');
    }

    renderTasks(model) {
      if (!this.el.tasks) return;
      const section = this.section;
      if (!section) {
        this.el.tasks.replaceChildren();
        if (this.el.taskHead) this.el.taskHead.hidden = true;
        return;
      }
      const tasks = this.bySection(section);
      const profile = this.store && this.store.profile ? this.store.profile : {};
      const zone = isPlain(profile.zone) ? profile.zone : {};
      const day = this.today();
      const total = this.count();
      if (this.el.taskName) this.el.taskName.textContent = this.sectionName(section);
      if (this.el.taskNote) this.el.taskNote.textContent = tasks.length ? '' : TEXT.empty;
      if (this.el.taskHead) this.el.taskHead.hidden = false;
      const rows = [];
      for (const task of tasks) {
        const record = isPlain(zone[task.id]) ? zone[task.id] : {};
        const info = TYPE_INFO[task.type] || TYPE_INFO.best;
        const solved = record.solved === true;
        const daily = model.isDaily(day, task, total);
        const aria = 'Задача ' + (Number(task.n) || 0) + ', ' + info.words + (solved ? ', решена' : '') +
          (daily ? ', ' + TEXT.daily : '');
        rows.push('<button class="zone-task' + (solved ? ' is-solved' : '') + (daily ? ' is-daily' : '') +
          '" type="button" data-puzzle="' + this.escape(task.id) + '" aria-label="' + this.escape(aria) + '">' +
          '<span class="zone-task-n">' + (Number(task.n) || 0) + '</span>' +
          '<span class="zone-task-type">' + this.icon(info.icon) + '</span>' +
          (solved ? '<span class="zone-task-star">' + this.icon('i-star') + '</span>' : '') +
          (daily ? '<span class="zone-task-daily">' + TEXT.daily + '</span>' : '') +
          '</button>');
      }
      this.el.tasks.innerHTML = rows.join('');
      if (this.el.taskNote) this.el.taskNote.textContent = tasks.length ? '' : TEXT.empty;
    }

    escape(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    onCard(event) {
      const card = event.target.closest ? event.target.closest('[data-section]') : null;
      if (!card || !card.dataset.section) return;
      const model = this.model();
      if (!model) return;
      const section = Number(card.dataset.section);
      this.section = this.section === section ? 0 : section;
      this.renderCards(model);
      if (this.section) this.renderTasks(model);
      else if (this.el.taskHead) this.el.taskHead.hidden = true;
    }

    onTask(event) {
      const tile = event.target.closest ? event.target.closest('[data-puzzle]') : null;
      if (!tile || !tile.dataset.puzzle) return;
      this.open(tile.dataset.puzzle);
    }

    openDaily() {
      const daily = this.dailyPuzzle();
      if (!daily) { this.note(TEXT.noData); return; }
      this.open(daily.id);
    }

    // --- решатель ---

    open(id) {
      const model = this.model();
      const Chess = this.chessClass();
      const puzzle = this.byId(id);
      if (!model || !Chess || !this.board || !puzzle) { this.note(TEXT.noData); return; }
      let chess = null;
      try { chess = new Chess(puzzle.fen); } catch (error) { chess = null; }
      if (!chess || (chess.turn !== 'w' && chess.turn !== 'b')) { this.note(TEXT.badTask); return; }
      this.clearTimers();
      this.puzzle = puzzle;
      this.section = Number(puzzle.section) || this.section;
      this.attempts = 1;
      this.hintUsed = false;
      this.seekFails = 0;
      this.awarded = false;
      this.lock = false;
      this.stage = 'play';
      this.state = {
        chess, playerColor: chess.turn, san: [], positions: [chess.fen()], viewPly: 0,
        phase: 'playing', busy: false, stuck: false, hint: null
      };
      if (this.el.hall) this.el.hall.hidden = true;
      if (this.el.solver) this.el.solver.hidden = false;
      if (this.el.result) this.el.result.hidden = true;
      if (this.el.actions) this.el.actions.hidden = false;
      if (this.el.hint) { this.el.hint.disabled = false; this.el.hint.classList.remove('blocked'); }
      this.applyTheme();
      this.message(TEXT.yourMove);
      this.renderSolver();
    }

    close() {
      this.clearTimers();
      this.puzzle = null;
      this.state = null;
      this.stage = 'idle';
      this.lock = false;
      if (this.el.solver) this.el.solver.hidden = true;
      if (this.el.hall) this.el.hall.hidden = false;
      const model = this.model();
      if (model) this.render();
    }

    skip() {
      if (!this.puzzle) return;
      // «Пропустить» ничего не даёт: профиль не трогаем, звезда не ставится.
      this.sound('undo');
      this.message(TEXT.skipped);
      this.close();
    }

    answerList() {
      const puzzle = this.puzzle;
      if (!isPlain(puzzle)) return [];
      const answers = list(puzzle.answers);
      if (answers.length) return answers;
      return list(puzzle.line).slice(0, 1);
    }

    // Ответы задачи в этом положении: uci + нормализованный SAN (данные могут расходиться в знаках).
    answerKeys() {
      const keys = new Set();
      if (!this.state) return keys;
      for (const san of this.answerList()) {
        keys.add('san:' + normalize(san));
        const rec = this.resolve(san);
        if (rec) keys.add('uci:' + rec.uci);
      }
      return keys;
    }

    resolve(san) {
      const Chess = this.chessClass();
      if (!Chess || !this.state || typeof san !== 'string' || !san) return null;
      try { return new Chess(this.state.chess.fen()).move(san); } catch (error) { return null; }
    }

    isAnswer(rec, keys) {
      if (!rec) return false;
      return keys.has('uci:' + rec.uci) || keys.has('san:' + normalize(rec.san));
    }

    isMate() {
      const st = this.state;
      if (!st) return false;
      const outcome = st.chess.outcome();
      return !!outcome && outcome.type === 'mate';
    }

    commit(rec) {
      const st = this.state;
      st.san.push(rec.san);
      st.positions.push(st.chess.fen());
      st.viewPly = st.san.length;
      st.hint = null;
      if (rec.captured) this.sound('capture');
      else if (st.chess.inCheck()) this.sound('check');
      else this.sound('move');
      this.renderSolver();
    }

    // Неверный ход: попытка плюс одна, фигура возвращается, звучит отказ.
    reject(rec, text, then) {
      this.attempts += 1;
      this.lock = true;
      this.sound('blocked');
      this.message(text || TEXT.wrong);
      this.renderSolver();
      this.after(REVERT_MS, () => {
        const st = this.state;
        if (!st) return;
        st.chess.undo();
        st.viewPly = st.san.length;
        this.lock = false;
        this.renderSolver();
        if (typeof then === 'function') this.after(GAP_MS, then);
      });
    }

    onPlay(move) {
      const st = this.state;
      if (!st || this.stage === 'idle' || this.stage === 'done') return;
      if (this.lock) { this.sound('blocked'); this.message(TEXT.busy); return; }
      const Chess = this.chessClass();
      if (!Chess) return;
      const options = st.chess.moves().filter(row => row.from === move.from && row.to === move.to);
      if (!options.length) { this.sound('blocked'); this.message(TEXT.wrong); return; }
      if (options.some(row => row.promotion) && !move.promotion) {
        if (this.promotion && typeof this.promotion.open === 'function') {
          this.promotion.open({ from: move.from, to: move.to }, (from, to, promotion) => {
            this.onPlay({ from, to, promotion });
          });
          return;
        }
        move = { from: move.from, to: move.to, promotion: 'q' };
      }
      const keys = this.answerKeys();
      const match = options.find(row => row.promotion === move.promotion) || options[0];
      const rec = st.chess.move({ from: move.from, to: move.to, promotion: match.promotion });
      if (!rec) { this.sound('blocked'); this.message(TEXT.wrong); return; }
      const type = this.puzzle.type;
      if (type === 'mate2' && this.stage === 'seek') {
        if (this.isMate()) { this.commit(rec); this.finish(); return; }
        this.seekFails += 1;
        if (this.seekFails >= 2) { this.reject(rec, TEXT.notMate, () => this.reveal()); return; }
        this.reject(rec, TEXT.notMate);
        return;
      }
      if (type === 'best') {
        if (!this.isAnswer(rec, keys)) { this.reject(rec, TEXT.wrong); return; }
        this.commit(rec);
        this.showContinuation();
        return;
      }
      // mate1 и первый ход mate2
      if (type === 'mate1') {
        if (this.isMate() || this.isAnswer(rec, keys)) { this.commit(rec); this.finish(); return; }
        this.reject(rec, TEXT.wrong);
        return;
      }
      if (!this.isAnswer(rec, keys)) { this.reject(rec, TEXT.wrong); return; }
      this.commit(rec);
      this.stage = 'reply';
      this.lock = true;
      this.message(TEXT.reply);
      this.after(REPLY_MS, () => this.opponentReply());
    }

    // Соперник играет line[1] сам; если данных нет — сразу отдаём ход ребёнку.
    opponentReply() {
      const st = this.state;
      this.lock = false;
      if (!st) return;
      const reply = list(this.puzzle.line)[1];
      const rec = reply ? this.playSilent(reply) : null;
      this.stage = 'seek';
      if (this.isMate()) { this.finish(); return; }
      this.message(TEXT.yourMove);
      this.renderSolver();
      if (rec) this.sound('move');
    }

    playSilent(input) {
      const st = this.state;
      if (!st) return null;
      let rec = null;
      try { rec = st.chess.move(input); } catch (error) { rec = null; }
      if (!rec) return null;
      st.san.push(rec.san);
      st.positions.push(st.chess.fen());
      st.viewPly = st.san.length;
      return rec;
    }

    // Демонстрация продолжения «лучшего хода»: 1–2 хода книги; награда — после показа.
    showContinuation() {
      const st = this.state;
      if (!st) return;
      const line = list(this.puzzle.line).slice(1, 3);
      this.stage = 'demo';
      this.lock = true;
      const playNext = index => {
        if (!this.state) return;
        if (index >= line.length) { this.lock = false; this.finish(); return; }
        const rec = this.playSilent(line[index]);
        this.renderSolver();
        if (rec) this.sound(rec.captured ? 'capture' : 'move');
        this.after(DEMO_MS, () => playNext(index + 1));
      };
      if (!line.length) { this.lock = false; this.finish(); return; }
      this.message(TEXT.reply);
      this.after(DEMO_MS, () => playNext(0));
    }

    // После двух ошибок на поиске мата показываем решение из книги.
    reveal() {
      const st = this.state;
      if (!st) return;
      const move = list(this.puzzle.line)[2];
      this.lock = true;
      this.after(GAP_MS, () => {
        if (!this.state) return;
        const rec = this.playSilent(move);
        if (rec) this.sound('check');
        this.renderSolver();
        this.after(REVERT_MS, () => { this.lock = false; this.finish(); });
      });
    }

    showHint() {
      const st = this.state;
      if (!st || this.lock || this.stage === 'done' || this.stage === 'demo') return;
      if (this.el.hint && this.el.hint.disabled) return;
      const wanted = this.stage === 'seek' ? list(this.puzzle.line).slice(2, 3) : this.answerList();
      for (const san of wanted) {
        const rec = this.resolve(san);
        if (rec) { st.hint = rec.uci; break; }
      }
      // Подсказка снимает «идеально» — правила учитывают это в награде.
      this.hintUsed = true;
      if (this.el.hint) { this.el.hint.disabled = true; this.el.hint.classList.add('blocked'); }
      this.message(TEXT.hint);
      this.sound('advice');
      this.renderSolver();
    }

    // Единственная запись профиля на решение: правила + Store.update.
    finish() {
      if (this.awarded) return;
      const model = this.model();
      const puzzle = this.puzzle;
      if (!model || !puzzle || !this.store) return;
      this.awarded = true;
      this.stage = 'done';
      this.lock = false;
      if (this.state) {
        this.state.phase = 'finished';
        this.state.hint = null;
      }
      const res = model.solve(this.store.profile, this.today(), puzzle, {
        attempts: this.attempts, hintUsed: this.hintUsed, total: this.count()
      });
      this.store.update(res.profile);
      this.sound(res.coins > 0 ? 'purchase' : 'win');
      this.showResult(res);
      this.renderSolver();
    }

    showResult(res) {
      if (!this.el.reward) return;
      const parts = [];
      if (res.coins > 0) {
        parts.push('<span class="zone-prize" aria-label="Награда: ' + res.coins + ' монет">' +
          this.icon('i-coin') + '<b>+' + res.coins + '</b></span>');
      }
      if (res.doubled) parts.push('<span class="zone-tag is-daily">' + this.icon('i-star') +
        '<span>' + TEXT.daily + '</span><b>×2</b></span>');
      if (res.maintained) parts.push('<span class="zone-tag">' + TEXT.repeat + '</span>');
      if (res.capped) parts.push('<span class="zone-tag is-capped"><span>' + TEXT.jarFull + '</span>' +
        '<span>' + TEXT.jarNote + '</span></span>');
      if (!res.capped && res.coins === 0 && !res.maintained) {
        parts.push('<span class="zone-tag">' + this.icon('i-star') + '<span>Без монеток</span></span>');
      }
      this.el.reward.innerHTML = parts.join('');
      // Подсказка «Твой ход!» после решения уже не нужна — панель сама говорит результат.
      this.message('');
      if (this.el.result) this.el.result.hidden = false;
      if (this.el.actions) this.el.actions.hidden = true;
      const title = this.el.result && typeof this.el.result.querySelector === 'function'
        ? this.el.result.querySelector('h2') : null;
      // На узком экране панель результата ниже доски — показываем её без ручного скролла.
      if (this.el.result && typeof this.el.result.scrollIntoView === 'function') {
        try { this.el.result.scrollIntoView({ block: 'nearest' }); } catch (error) { /* без прокрутки живём */ }
      }
      // Фокус на «Решено!» — экран доступен с клавиатуры и с читалки.
      if (title && typeof title.focus === 'function') { try { title.focus({ preventScroll: true }); } catch (error) { /* без фокуса живём */ } }
    }

    renderSolver() {
      const st = this.state;
      const puzzle = this.puzzle;
      if (!st || !puzzle) return;
      const info = TYPE_INFO[puzzle.type] || TYPE_INFO.best;
      if (this.el.title) {
        this.el.title.innerHTML = this.icon(info.icon) + '<span>' + info.label + '</span>';
      }
      if (this.el.chip) this.el.chip.textContent = TEXT.attempt + ' ' + this.attempts;
      if (this.board) this.board.render(st);
    }

    // «Ещё задача»: следующая нерешённая в том же разделе, иначе по кругу.
    nextTask() {
      const profile = this.store && this.store.profile ? this.store.profile : {};
      const zone = isPlain(profile.zone) ? profile.zone : {};
      const section = this.section || Number(this.puzzle && this.puzzle.section) || 0;
      const pool = section ? this.bySection(section) : this.entries();
      const fresh = pool.filter(row => !(isPlain(zone[row.id]) && zone[row.id].solved === true));
      if (fresh.length) return fresh[0];
      if (pool.length) return pool[0];
      return this.entries()[0] || null;
    }

    solveNext() {
      const next = this.nextTask();
      if (!next) { this.note(TEXT.noData); return; }
      this.open(next.id);
    }

    // «В раздел» — сетка задач текущего раздела, «Назад» — витрина десяти разделов.
    toSection() {
      const section = Number(this.puzzle && this.puzzle.section) || this.section;
      this.close();
      if (section) {
        this.section = section;
        const model = this.model();
        if (model) {
          this.renderCards(model);
          this.renderTasks(model);
        }
      }
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Zone = Zone;
  if (typeof module !== 'undefined') module.exports = Zone;
})(globalThis);
