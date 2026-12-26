(function(root) {
  'use strict';
  // Экран «Промотка» — работа 4F-1 (docs/briefs/4f.md §5, docs/TZ.md §2, §12 B-2).
  // Прокручивает партию по record.san: доска того же вида, что в «Атласе» (src/replay-board.js),
  // шаг назад/вперёд/авто, подсветка последнего хода, список ходов, счётчик полуходов.
  // Реплики событий рисуются из переданного массива linesByPly — источник подключает интегратор,
  // здесь только рендер и переходы. Просмотр не меняет profile, награды и партию.

  const AUTO_MS = 900;
  const PLY_MAX = 600;

  const TEXT = {
    title: 'Промотка',
    back: 'Назад',
    prev: 'Предыдущий ход',
    next: 'Следующий ход',
    auto: 'Само',
    stop: 'Стоп',
    first: 'Начало партии',
    last: 'Конец партии',
    ply: 'Полуход',
    of: 'из',
    noData: 'Ходов нет.',
    moves: 'Ходы',
    empty: 'Пустая партия',
    lock: 'Удерживай замок'
  };

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function toColor(value) { return value === 'b' ? 'b' : 'w'; }

  function toInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  // record.san — строка «e4 e5 …» (src/progress.js) или массив SAN.
  function sanList(record) {
    const source = isPlain(record) ? record.san : record;
    if (Array.isArray(source)) return source.filter(san => typeof san === 'string' && san).slice(0, PLY_MAX);
    return String(source || '').trim().split(/\s+/).filter(san => san && /[a-hO]/.test(san)).slice(0, PLY_MAX);
  }

  function boardModule(self) {
    const C = (self && self.C) || root.ChessKombat || {};
    if (C.ReplayBoard) return C.ReplayBoard;
    if (typeof require === 'function') {
      try { return require('./replay-board.js'); } catch (error) { return null; }
    }
    return null;
  }

  // Реплики на полуходе: [{ply, who, text}] — выбираем совпадающие, порядок как в массиве.
  function linesAt(linesByPly, ply) {
    const list = Array.isArray(linesByPly) ? linesByPly : [];
    const number = Number(ply);
    return list.filter(line => isPlain(line) && Number(line.ply) === number &&
      typeof line.text === 'string' && line.text).map(line => ({
      ply: number, who: typeof line.who === 'string' ? line.who : '', text: line.text,
      ...(typeof line.short === 'string' && line.short ? { short: line.short } : {})
    }));
  }

  function counterText(ply, total) {
    return TEXT.ply + ' ' + toInt(ply, 0, PLY_MAX, 0) + ' ' + TEXT.of + ' ' + toInt(total, 0, PLY_MAX, 0);
  }

  // Человеческий заголовок вместо внутреннего id партии: «Промотка: Босс — победа».
  function titleOf(record, C) {
    if (!isPlain(record)) return TEXT.title;
    if (typeof record.title === 'string' && record.title.trim()) return record.title.trim();
    const parts = [];
    const Bosses = C && C.Bosses;
    const boss = record.bossId && Bosses && typeof Bosses.byId === 'function' ? Bosses.byId(Number(record.bossId)) : null;
    if (boss && typeof boss.name === 'string' && boss.name) parts.push(boss.name);
    const words = { win: 'победа', draw: 'ничья', loss: 'поражение' };
    if (record.result && words[record.result]) parts.push(words[record.result]);
    return parts.length ? TEXT.title + ': ' + parts.join(' — ') : TEXT.title;
  }

  class Replay {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc || root.document || null;
      this.C = opts.C || root.ChessKombat || {};
      this.events = opts.events || null;
      this.getProfile = typeof opts.getProfile === 'function' ? opts.getProfile
        : () => (opts.store && opts.store.profile) || {};
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.timers = opts.timers || root;
      this.autoMs = toInt(opts.autoMs, 120, 5000, AUTO_MS);
      this.onBack = typeof opts.back === 'function' ? opts.back : null;
      this.active = false;
      this.record = null;
      this.lines = [];
      this.san = [];
      this.built = null;      // { list, broken, noEngine }
      this.ply = 0;
      this.auto = false;
      this.timer = null;

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = {
        board: find('replay-board'), moves: find('replay-moves'), plies: find('replay-plies'),
        lines: find('replay-lines'), note: find('replay-note'), title: find('replay-title'), plain: find('replay-plain'),
        prev: find('replay-prev'), next: find('replay-next'), auto: find('replay-auto'),
        first: find('replay-first'), last: find('replay-last'), back: find('replay-back'),
        denied: find('replay-denied')
      };
      this.wire();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
      }
    }

    wire() {
      const doc = this.doc;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      const click = (node, fn) => { if (node && typeof node.addEventListener === 'function') node.addEventListener('click', fn); };
      click(this.el.prev, () => this.step(-1));
      click(this.el.next, () => this.step(1));
      click(this.el.auto, () => this.toggleAuto());
      click(this.el.first, () => this.goTo(0));
      click(this.el.last, () => this.goTo(this.san.length));
      click(this.el.back, () => this.back());
      if (this.el.moves) this.el.moves.addEventListener('click', event => this.onMoveTap(event));
    }

    onScreen(info) {
      this.active = (info && info.name) === 'replay';
      if (!this.active) this.stopAuto();
      else this.render();
    }

    show() { this.active = true; this.render(); return this; }

    hide() {
      this.active = false;
      this.stopAuto();
      return this;
    }

    close() {
      this.hide();
      this.stopAuto();
      return this;
    }

    back() {
      this.close();
      if (this.onBack) { try { this.onBack(); } catch (error) { /* возврат делает приложение */ } }
      if (this.events) this.events.emit('replayBack', {});
    }

    // --- данные партии ---

    // Взрослый слой: без замка показываем подсказку и ничего не строим.
    allowed() {
      const lock = this.opts.lock || (this.C && this.C.Lock ? this.C.Lock : null);
      if (!lock || typeof lock.isUnlocked !== 'function') return true;
      const ok = !!lock.isUnlocked();
      if (this.el.denied) {
        this.el.denied.hidden = ok;
        if (!ok && 'textContent' in this.el.denied) this.el.denied.textContent = TEXT.lock;
      }
      if (this.el.board) this.el.board.innerHTML = '';
      if (this.el.moves) this.el.moves.innerHTML = '';
      return ok;
    }

    setRecord(record, options) {
      const opts = options || {};
      this.record = isPlain(record) ? record : null;
      this.lines = Array.isArray(opts.linesByPly) ? opts.linesByPly
        : (this.record && Array.isArray(this.record.linesByPly) ? this.record.linesByPly : []);
      this.san = sanList(this.record);
      const Board = boardModule(this);
      this.built = Board ? Board.positions(this.C.Chess, this.san) : null;
      this.ply = toInt(opts.ply, 0, this.san.length, this.san.length);
      this.stopAuto();
      if (this.active) this.render();
      return this;
    }

    open(record, options) {
      this.active = true;
      this.setRecord(record, options);
      this.render();
      return this;
    }

    current() {
      if (!this.built || !this.built.list.length) return null;
      const index = Math.min(this.ply, this.built.list.length - 1);
      return this.built.list[index];
    }

    total() { return this.san.length; }

    // --- переходы ---

    goTo(ply) {
      const value = toInt(ply, 0, Math.max(0, this.san.length), this.ply);
      this.ply = value;
      if (this.active) this.render();
      if (this.events) this.events.emit('replayPly', { ply: value, id: this.record ? this.record.id : '' });
      return value;
    }

    step(delta) {
      return this.goTo(this.ply + (Number(delta) || 0));
    }

    stopAuto() {
      this.auto = false;
      if (this.timer !== null && this.timers && typeof this.timers.clearTimeout === 'function') {
        this.timers.clearTimeout(this.timer);
      }
      this.timer = null;
    }

    tick() {
      if (!this.auto) return;
      if (this.ply >= this.san.length) { this.pause(); return; }
      this.goTo(this.ply + 1);
      this.timer = this.timers.setTimeout(() => this.tick(), this.autoMs);
    }

    play() {
      if (!this.san.length) return false;
      if (this.ply >= this.san.length) this.ply = 0;
      this.auto = true;
      this.render();
      this.timer = this.timers.setTimeout(() => this.tick(), this.autoMs);
      return true;
    }

    pause() {
      const was = this.auto;
      this.stopAuto();
      if (was && this.active) this.render();
      return false;
    }

    toggleAuto() { return this.auto ? this.pause() : this.play(); }

    // --- разметка ---

    escape(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    note(text) { if (this.el.note) this.el.note.textContent = text || ''; }

    boardHtml() {
      const Board = boardModule(this);
      const position = this.current();
      if (!Board || !position) return '<p class="note">' + TEXT.noData + '</p>';
      const last = this.ply > 0 && this.built.list[this.ply]
        ? { from: this.built.list[this.ply].from, to: this.built.list[this.ply].to } : null;
      const moveText = Board.lineText(this.san, this.ply);
      const plain = this.ply > 0 && typeof Board.plainMove === 'function' ? Board.plainMove(this.san[this.ply - 1]) : '';
      const label = (moveText || 'начало партии') + (plain ? ' (' + plain + ')' : '') + ', ' + Board.describe(position, { move: moveText });
      return Board.html({
        board: position.board, fen: position.fen, orientation: this.playerColor(), last: last, label: label, size: 'md', coords: true
      });
    }

    playerColor() {
      return this.record ? toColor(this.record.playerColor) : 'w';
    }

    linesHtml() {
      const list = linesAt(this.lines, this.ply);
      return list.map(line => '<p class="replay-line who-' + this.escape(line.who || 'other') + '"' +
        (line.short ? ' aria-label="' + this.escape(line.text.replace(/\+/g, '')) + '"' : '') + '>' +
        (line.who ? '<b>' + this.escape(line.who) + '</b>' : '') + this.escape((line.short || line.text).replace(/\+/g, '')) + '</p>').join('');
    }

    movesHtml() {
      const Board = boardModule(this);
      if (!Board) return '';
      const pairs = Board.movePairs(this.san, this.san.length);
      const rows = pairs.map(pair => {
        const cell = entry => {
          if (!entry.san) return '<td></td>';
          // Подсвечен ход, которым сейчас закончена промотка.
          const on = entry.ply + 1 === this.ply;
          const plain = typeof Board.plainMove === 'function' ? Board.plainMove(entry.san) : '';
          return '<td><button class="replay-move' + (on ? ' is-on' : '') + '" type="button" data-ply="' +
            (entry.ply + 1) + '" aria-label="' + this.escape(Board.moveLabel(entry.san, entry.ply)) + '"' +
            (plain ? ' title="' + this.escape(plain) + '"' : '') + '>' +
            this.escape(entry.san) + '</button></td>';
        };
        return '<tr><th scope="row">' + pair.num + '</th>' + cell(pair.white) + cell(pair.black) + '</tr>';
      }).join('');
      return '<table class="replay-moves-table"><tbody>' + rows + '</tbody></table>';
    }

    render() {
      if (!this.el.board && !this.el.moves) return '';
      if (!this.allowed()) return '';
      if (this.el.title && this.record) {
        this.el.title.textContent = titleOf(this.record, this.C);
      }
      const markup = this.boardHtml();
      if (this.el.board) this.el.board.innerHTML = markup;
      if (this.el.moves) this.el.moves.innerHTML = this.movesHtml();
      if (this.el.plies) {
        const text = counterText(this.ply, this.san.length);
        this.el.plies.textContent = text;
        this.el.plies.setAttribute('aria-label', text);
      }
      if (this.el.lines) this.el.lines.innerHTML = this.linesHtml();
      if (this.el.plain) {
        const Board = boardModule(this);
        const plain = this.ply > 0 && Board && typeof Board.plainMove === 'function' ? Board.plainMove(this.san[this.ply - 1]) : '';
        this.el.plain.textContent = plain ? 'Ход словами: ' + plain : '';
      }
      const disabled = (node, on) => { if (node) node.disabled = !!on; };
      disabled(this.el.prev, this.ply <= 0);
      disabled(this.el.first, this.ply <= 0);
      disabled(this.el.next, this.ply >= this.san.length);
      disabled(this.el.last, this.ply >= this.san.length);
      if (this.el.auto) {
        this.el.auto.setAttribute('aria-pressed', this.auto ? 'true' : 'false');
        this.el.auto.textContent = this.auto ? TEXT.stop : TEXT.auto;
      }
      if (this.built && this.built.broken >= 0) this.note(TEXT.noData);
      else this.note(this.san.length ? '' : TEXT.empty);
      return markup;
    }

    onMoveTap(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-ply]') : null;
      if (!node || !node.dataset) return;
      this.goTo(node.dataset.ply);
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Replay = Replay;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Replay;
    module.exports.TEXT = TEXT;
    module.exports.sanList = sanList;
    module.exports.linesAt = linesAt;
    module.exports.counterText = counterText;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
