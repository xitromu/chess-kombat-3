(function(root) {
  'use strict';
  // Экран «Журнал» — работа 4F-1 (docs/briefs/4f.md §4, docs/TZ.md §5.4, §12 B-1, B-3).
  // Две таблицы: записи партий (B-1, все поля записи) и сводка по дебютам (B-3, шесть колонок).
  // Считают чистые функции gameRows и openingTable — их проверяет tests/screens/journal.test.js.
  // Экран взрослый: без разблокированного замка (src/lock.js) показывается только подсказка.
  // Профиль не меняется: журнал только читает profile.journal.

  const ROWS_MAX = 200;         // столько записей хранит State.JOURNAL_MAX

  const TEXT = {
    title: 'Журнал партий',
    back: 'Назад',
    games: 'Партии',
    openings: 'Дебюты',
    empty: 'Партий ещё нет.',
    locked: 'Удерживай замок',
    emptyOpenings: 'Дебютов ещё нет.',
    gamesTab: 'Партии',
    openTab: 'Дебюты',
    all: 'Все',
    win: 'Выиграл',
    draw: 'Ничьи',
    loss: 'Проиграл',
    asWhite: 'Белыми',
    asBlack: 'Чёрными',
    undoBadge: 'с возвратом',
    resultWin: '+',
    resultDraw: '=',
    resultLoss: '−',
    noName: '—',
    colorW: 'бел',
    colorB: 'чёр',
    found: 'Записей',
    namesLabel: 'имена'
  };

  // Шапки таблиц — короткие, как колонки ТЗ §5.4.
  const OPEN_HEADERS = ['Дебют', 'Мной', 'Верно', 'Побед', 'Ничьих', 'Пораж.', 'Соперник'];
  const GAME_HEADERS = ['Дата', 'Герой', 'Босс', 'Ярус', 'Цвет', 'Дебют бел.', 'Дебют чёр.',
    'Итог', 'Звёзды', 'Монеты', 'Советы', 'Возвраты', 'Новые имена', 'Разбор'];

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function toColor(value) { return value === 'b' ? 'b' : 'w'; }

  function toInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function heroName(heroId, heroes) {
    const id = toInt(heroId, 1, 5, 1);
    const list = Array.isArray(heroes) ? heroes : [];
    const found = list.find(hero => isPlain(hero) && Number(hero.id) === id);
    if (found && typeof found.name === 'string' && found.name) return found.name;
    return ['', 'Жужа', 'Кряк', 'Тимош', 'Пыж', 'Плюх'][id] || '';
  }

  function bossesSource(options) {
    const opts = options || {};
    if (opts.Bosses && typeof opts.Bosses.byId === 'function') return opts.Bosses;
    const C = opts.C || root.ChessKombat || {};
    if (C.Bosses && typeof C.Bosses.byId === 'function') return C.Bosses;
    if (typeof require === 'function') {
      try {
        const loaded = require('../bosses.js');
        if (loaded && typeof loaded.byId === 'function') return loaded;
      } catch (error) { /* имён боссов нет — в таблице прочерк */ }
    }
    return null;
  }

  function bossName(bossId, options) {
    const Bosses = bossesSource(options);
    const slot = Bosses ? Bosses.byId(Number(bossId)) : null;
    if (isPlain(slot) && typeof slot.name === 'string' && slot.name) return slot.name;
    return '';
  }

  // Дата в формате дня: 2026-12-16T… → «16.12.2026». Числа — не слова, F-8 не нарушается.
  function dateText(ts) {
    const number = Number(ts);
    const date = Number.isFinite(number) && number > 0 ? new Date(number) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return day + '.' + month + '.' + date.getFullYear();
  }

  // Свой дебют записи — сторона игрока (B-1 требует хранить оба раздельно).
  function ownOpening(record) {
    if (!isPlain(record)) return null;
    const key = toColor(record.playerColor) === 'b' ? 'openingBlack' : 'openingWhite';
    return isPlain(record[key]) ? record[key] : null;
  }

  function otherOpening(record) {
    if (!isPlain(record)) return null;
    const key = toColor(record.playerColor) === 'b' ? 'openingWhite' : 'openingBlack';
    return isPlain(record[key]) ? record[key] : null;
  }

  function nameList(value) {
    return (Array.isArray(value) ? value : []).filter(name => typeof name === 'string' && name);
  }

  function sanCount(value) {
    if (Array.isArray(value)) return value.filter(san => typeof san === 'string' && san).length;
    return String(value === undefined || value === null ? '' : value).trim().split(/\s+/).filter(Boolean).length;
  }

  // Строка таблицы партий: все поля B-1 + бейдж «с возвратом».
  function gameRows(profile, options) {
    const opts = options || {};
    const records = isPlain(profile) && Array.isArray(profile.journal) ? profile.journal : [];
    const limit = toInt(opts.limit, 0, ROWS_MAX, ROWS_MAX);
    const sorted = records.filter(isPlain).slice().sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
    return sorted.slice(0, limit).map(record => {
      const own = ownOpening(record) || {};
      const foe = otherOpening(record) || {};
      const undos = toInt(record.usedUndos, 0, Number.MAX_SAFE_INTEGER, 0);
      const newNames = nameList(record.newNames);
      return {
        id: record.id === undefined || record.id === null ? '' : String(record.id),
        ts: Number(record.ts) || 0,
        date: dateText(record.ts),
        hero: heroName(record.heroId, opts.heroes),
        boss: bossName(record.bossId, opts) || TEXT.noName,
        tier: toInt(record.tier, 1, 5, 1),
        color: toColor(record.playerColor),
        colorText: toColor(record.playerColor) === 'b' ? TEXT.colorB : TEXT.colorW,
        openingWhite: isPlain(record.openingWhite) ? (record.openingWhite.name || '') : '',
        openingBlack: isPlain(record.openingBlack) ? (record.openingBlack.name || '') : '',
        ownOpening: own.name || '',
        ownSide: own.side === 'favorite' || own.side === 'own' ? own.side : 'off',
        ownPly: toInt(own.ply, 0, Number.MAX_SAFE_INTEGER, 0),
        foeOpening: foe.name || '',
        result: record.result === 'win' || record.result === 'draw' ? record.result : 'loss',
        resultText: record.result === 'win' ? TEXT.resultWin : record.result === 'draw' ? TEXT.resultDraw : TEXT.resultLoss,
        stars: toInt(record.stars, 0, 3, 0),
        coins: toInt(record.coins, 0, Number.MAX_SAFE_INTEGER, 0),
        advices: toInt(record.usedAdvices, 0, Number.MAX_SAFE_INTEGER, 0),
        undos: undos,
        newNames: newNames,
        returned: undos > 0,
        confused: !!record.confusedBoss,
        firstWin: !!record.firstWin,
        firstDraw: !!record.firstDraw,
        canAnalyze: sanCount(record.san) >= 4
      };
    });
  }

  // Сводка по дебютам (B-3): «Сыграно мной» — партии, где игрок вёл этот дебют своей стороной;
  // «Правильно сыграно» — из них те, где дебют совпал с любимым дебютом героя (side === 'favorite').
  // «Частый соперник» — самое частое имя босса в этих партиях (при равенстве — первая встреча).
  function openingTable(profile, options) {
    const rows = gameRows(profile, options);
    const map = new Map();
    for (const row of rows) {
      const name = row.ownOpening;
      if (!name) continue;
      let acc = map.get(name);
      if (!acc) {
        acc = { name: name, eco: '', mine: 0, correct: 0, wins: 0, draws: 0, losses: 0, rivals: new Map(), colors: { w: 0, b: 0 } };
        map.set(name, acc);
      }
      acc.mine += 1;
      if (row.ownSide === 'favorite' && row.ownPly > 0) acc.correct += 1;
      if (row.result === 'win') acc.wins += 1;
      else if (row.result === 'draw') acc.draws += 1;
      else acc.losses += 1;
      acc.colors[row.color] = (acc.colors[row.color] || 0) + 1;
      if (row.boss && row.boss !== TEXT.noName) {
        acc.rivals.set(row.boss, (acc.rivals.get(row.boss) || 0) + 1);
      }
    }
    const out = [];
    for (const acc of map.values()) {
      let rival = '';
      let best = 0;
      for (const [name, count] of acc.rivals) {
        if (count > best) { best = count; rival = name; }
      }
      out.push({
        name: acc.name,
        mine: acc.mine,
        correct: acc.correct,
        wins: acc.wins,
        draws: acc.draws,
        losses: acc.losses,
        rival: rival,
        rivalCount: best,
        asWhite: acc.colors.w || 0,
        asBlack: acc.colors.b || 0
      });
    }
    // Атласные дебюты — по номерам книги, остальные — по алфавиту: таблица стабильна между партиями.
    const order = atlasOrder(options);
    out.sort((a, b) => {
      const ia = order.indexOf(a.name);
      const ib = order.indexOf(b.name);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    return out;
  }

  function atlasOrder(options) {
    const opts = options || {};
    const C = opts.C || root.ChessKombat || {};
    let lines = C.Openings && Array.isArray(C.Openings.lines) ? C.Openings.lines : null;
    if (!lines && typeof require === 'function') {
      try {
        const loaded = require('../openings.js');
        lines = loaded && Array.isArray(loaded.lines) ? loaded.lines : [];
      } catch (error) { lines = []; }
    }
    return (lines || []).filter(isPlain).map(line => line.name).filter(Boolean);
  }

  // Фильтры «кем выиграл / чем отвечал» (docs/TZ.md §5.4): итог партии и цвет игрока.
  function applyFilter(rows, filterOptions) {
    const opts = filterOptions || {};
    const result = typeof opts.result === 'string' ? opts.result : 'all';
    const color = typeof opts.color === 'string' ? opts.color : 'all';
    return (Array.isArray(rows) ? rows : []).filter(row => {
      if (!row) return false;
      if (result !== 'all' && row.result !== result) return false;
      if (color !== 'all' && row.color !== color) return false;
      return true;
    });
  }

  function applyOpeningFilter(rows, filterOptions) {
    const opts = filterOptions || {};
    const result = typeof opts.result === 'string' ? opts.result : 'all';
    const color = typeof opts.color === 'string' ? opts.color : 'all';
    return (Array.isArray(rows) ? rows : []).filter(row => {
      if (!row) return false;
      if (result === 'win' && row.wins === 0) return false;
      if (result === 'draw' && row.draws === 0) return false;
      if (result === 'loss' && row.losses === 0) return false;
      if (color === 'w' && row.asWhite === 0) return false;
      if (color === 'b' && row.asBlack === 0) return false;
      return true;
    });
  }

  class Journal {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc || root.document || null;
      this.C = opts.C || root.ChessKombat || {};
      this.events = opts.events || null;
      this.getProfile = typeof opts.getProfile === 'function' ? opts.getProfile
        : () => (opts.store && opts.store.profile) || {};
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.onBack = typeof opts.back === 'function' ? opts.back : null;
      this.lock = opts.lock || null;         // ChessKombat.Lock — взрослый слой
      this.active = false;
      this.tab = 'games';                    // 'games' | 'openings'
      this.result = 'all';
      this.color = 'all';

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = {
        games: find('journal-games'), openings: find('journal-openings'), note: find('journal-note'),
        count: find('journal-count'), tabs: find('journal-tabs'), filters: find('journal-filters'),
        denied: find('journal-denied'), back: find('journal-back')
      };
      this.wire();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
        this.events.on('profileChanged', () => { if (this.active) this.render(); });
        this.events.on('unlocked', () => { if (this.active) this.render(); });
        this.events.on('locked', () => { if (this.active) this.render(); });
      }
    }

    wire() {
      const doc = this.doc;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      if (this.el.games) {
        this.el.games.addEventListener('click', event => this.onRow(event));
        this.el.games.addEventListener('keydown', event => this.onRowKey(event));
        this.el.games.addEventListener('keyup', event => this.onRowKey(event));
      }
      if (this.el.tabs) this.el.tabs.addEventListener('click', event => this.onTab(event));
      if (this.el.filters) this.el.filters.addEventListener('click', event => this.onFilter(event));
      if (this.el.back && typeof this.el.back.addEventListener === 'function') {
        this.el.back.addEventListener('click', () => this.back());
      }
    }

    onScreen(info) {
      this.active = (info && info.name) === 'journal';
      if (this.active) this.render();
    }

    show() { this.active = true; this.render(); return this; }
    hide() { this.active = false; return this; }
    close() { return this.hide(); }

    back() {
      this.close();
      if (this.onBack) { try { this.onBack(); } catch (error) { /* возврат делает приложение */ } }
      if (this.events) this.events.emit('journalBack', {});
    }

    escape(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    note(text) { if (this.el.note) this.el.note.textContent = text || ''; }

    // Замок не открыт — вместо таблиц одна подсказка (ребёнок не видит взрослый слой).
    denied() {
      const locked = !!(this.lock && typeof this.lock.isUnlocked === 'function' && !this.lock.isUnlocked());
      if (this.el.denied) this.el.denied.hidden = !locked;
      if (this.el.games) this.el.games.innerHTML = '';
      if (this.el.openings) this.el.openings.innerHTML = '';
      if (this.el.count) this.el.count.textContent = '';
      if (this.el.note) this.el.note.textContent = locked ? TEXT.locked : '';
      return locked;
    }

    dataOptions() {
      return {
        C: this.C, heroes: this.heroes(), Bosses: this.C.Bosses || null
      };
    }

    heroes() {
      const opts = this.opts || {};
      if (Array.isArray(opts.heroes)) return opts.heroes;
      if (this.C && Array.isArray(this.C.HEROES)) return this.C.HEROES;
      return [];
    }

    rows() {
      return applyFilter(gameRows(this.getProfile() || {}, this.dataOptions()), { result: this.result, color: this.color });
    }

    openings() {
      const table = openingTable(this.getProfile() || {}, this.dataOptions());
      return applyOpeningFilter(table, { result: this.result, color: this.color });
    }

    gameHtml(row) {
      const aria = 'Партия ' + row.date + ': ' + row.hero + ' против ' + row.boss + ', ярус ' + row.tier +
        ', ' + (row.color === 'b' ? 'играл чёрными' : 'играл белыми') +
        ', дебют белых ' + (row.openingWhite || TEXT.noName) + ', дебют чёрных ' + (row.openingBlack || TEXT.noName) +
        ', итог ' + row.result + ', звёзд ' + row.stars + ', монет ' + row.coins +
        ', советов ' + row.advices + ', возвратов ' + row.undos +
        (row.newNames.length ? ', новые названия: ' + row.newNames.join(', ') : '') +
        (row.returned ? ', ' + TEXT.undoBadge : '');
      const cell = value => '<td>' + this.escape(value === '' || value === undefined ? TEXT.noName : value) + '</td>';
      return '<tr class="journal-row" data-game="' + this.escape(row.id) + '" tabindex="0" aria-label="' +
        this.escape(aria) + '">' +
        cell(row.date) + cell(row.hero) + cell(row.boss) +
        '<td>' + row.tier + '</td>' + cell(row.colorText) +
        cell(row.openingWhite) + cell(row.openingBlack) +
        '<td class="is-' + row.result + '">' + row.resultText + '</td>' +
        '<td>' + row.stars + '</td><td>' + row.coins + '</td><td>' + row.advices + '</td><td>' + row.undos + '</td>' +
        '<td>' + (row.newNames.length ? this.escape(String(row.newNames.length)) : TEXT.noName) +
        (row.returned ? '<span class="journal-badge">' + TEXT.undoBadge + '</span>' : '') + '</td>' +
        '<td>' + (row.canAnalyze
          ? '<button class="btn tiny journal-analyze" type="button" data-analyze-game="' + this.escape(row.id) +
            '" aria-label="Разобрать партию ' + this.escape(row.date) + '">Разобрать</button>'
          : TEXT.noName) + '</td>' +
        '</tr>';
    }

    gamesHtml(rows) {
      const head = GAME_HEADERS.map(title => '<th scope="col">' + title + '</th>').join('');
      const body = rows.length
        ? rows.map(row => this.gameHtml(row)).join('')
        : '<tr><td class="journal-empty" colspan="' + GAME_HEADERS.length + '">' + TEXT.empty + '</td></tr>';
      return '<table class="journal-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    openingHtml(row) {
      const aria = row.name + ': сыграно мной ' + row.mine + ', правильно сыграно ' + row.correct +
        ', побед ' + row.wins + ', ничьих ' + row.draws + ', поражений ' + row.losses +
        ', частый соперник ' + (row.rival || TEXT.noName);
      return '<tr class="journal-open" aria-label="' + this.escape(aria) + '">' +
        '<th scope="row" class="is-name">' + this.escape(row.name) + '</th>' +
        '<td>' + row.mine + '</td><td>' + row.correct + '</td><td>' + row.wins + '</td>' +
        '<td>' + row.draws + '</td><td>' + row.losses + '</td>' +
        '<td>' + this.escape(row.rival || TEXT.noName) + '</td></tr>';
    }

    openingsHtml(rows) {
      const head = OPEN_HEADERS.map(title => '<th scope="col">' + title + '</th>').join('');
      const body = rows.length
        ? rows.map(row => this.openingHtml(row)).join('')
        : '<tr><td class="journal-empty" colspan="' + OPEN_HEADERS.length + '">' + TEXT.emptyOpenings + '</td></tr>';
      return '<table class="journal-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    render() {
      if (this.denied()) return '';
      const games = this.rows();
      const openings = this.openings();
      if (this.el.games) this.el.games.innerHTML = this.tab === 'games' ? this.gamesHtml(games) : '';
      if (this.el.openings) this.el.openings.innerHTML = this.tab === 'openings' ? this.openingsHtml(openings) : '';
      if (this.el.games) this.el.games.hidden = this.tab !== 'games';
      if (this.el.openings) this.el.openings.hidden = this.tab !== 'openings';
      if (this.el.count) {
        const total = games.length;
        this.el.count.textContent = TEXT.found + ' ' + total;
        this.el.count.setAttribute('aria-label', TEXT.found + ' ' + total);
      }
      this.syncTabs();
      if (this.el.tabs) this.el.tabs.hidden = false;
      if (this.el.filters) this.el.filters.hidden = false;
      if (!games.length) this.note(TEXT.empty);
      else this.note('');
      return { games: games.length, openings: openings.length };
    }

    syncTabs() {
      const doc = this.doc;
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      const nodes = doc.querySelectorAll('[data-tab-screen]');
      for (const node of nodes) {
        if (!node || !node.dataset) continue;
        const on = node.dataset.tabScreen === this.tab;
        if (node.setAttribute) node.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (node.classList && node.classList.toggle) node.classList.toggle('is-on', on);
      }
    }

    setTab(name) {
      this.tab = name === 'openings' ? 'openings' : 'games';
      if (this.active) this.render();
      return this.tab;
    }

    onTab(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-tab-screen]') : null;
      if (!node || !node.dataset || !node.dataset.tabScreen) return;
      this.setTab(node.dataset.tabScreen);
    }

    onFilter(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function'
        ? target.closest('[data-result],[data-color]') : null;
      if (!node || !node.dataset) return;
      if (node.dataset.result !== undefined) this.result = node.dataset.result || 'all';
      if (node.dataset.color !== undefined) this.color = node.dataset.color || 'all';
      this.render();
    }

    onRowKey(event) {
      if (!event || (event.key !== 'Enter' && event.key !== ' ')) return;
      const target = event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-game]') : null;
      // Активация только самой строки: вложенные элементы сохраняют своё поведение.
      if (!node || node !== target || !node.dataset || !node.dataset.game) return;
      if (event.type === 'keydown') {
        event.preventDefault();
        if (event.key === 'Enter') this.onRow(event);
      } else if (event.type === 'keyup' && event.key === ' ') {
        event.preventDefault();
        this.onRow(event);
      }
    }

    onRow(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-game]') : null;
      if (!node || !node.dataset) return;
      const action = target && typeof target.closest === 'function' ? target.closest('[data-analyze-game]') : null;
      if (action && action.dataset && action.dataset.analyzeGame) {
        if (this.events) this.events.emit('journalAnalyze', { id: action.dataset.analyzeGame });
        return;
      }
      const id = node.dataset.game;
      if (!id) return;
      // Промотку открывает приложение: здесь только событие (B-2).
      if (this.events) this.events.emit('journalReplay', { id: id });
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Journal = Journal;
  root.ChessKombat.JournalData = {
    TEXT: TEXT, GAME_HEADERS: GAME_HEADERS, OPEN_HEADERS: OPEN_HEADERS, ROWS_MAX: ROWS_MAX,
    gameRows: gameRows, openingTable: openingTable, applyFilter: applyFilter,
    applyOpeningFilter: applyOpeningFilter, ownOpening: ownOpening, otherOpening: otherOpening, dateText: dateText
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Journal;
    module.exports.DATA = root.ChessKombat.JournalData;
    module.exports.gameRows = gameRows;
    module.exports.openingTable = openingTable;
    module.exports.applyFilter = applyFilter;
    module.exports.applyOpeningFilter = applyOpeningFilter;
    module.exports.dateText = dateText;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
