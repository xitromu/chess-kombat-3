(function(root) {
  'use strict';
  // Экран «Атлас начал» — работа 4F-1 (docs/briefs/4f.md §2, docs/TZ.md §2, §5.1, §5.2).
  // Десять карточек дебютов из openings.js: название, позывной, ECO, мини-доска с прокруткой
  // основной линии, «кто так играет», «каприз хозяина» и своя статистика из profile.journal.
  // Данные собирают чистые функции (cards, statOf, ideaOf) — их проверяет tests/screens/atlas.test.js.
  // Клик по карточке ничего не меняет в профиле: только событие atlasOpen, куда вести — решает main.js.

  const AUTO_MS = 875;          // автопрокрутка основной линии (+25% к прежним 700 мс)
  const MAX_PLIES = 12;         // длиннее основной линии в книге нет
  const CARDS_TOTAL = 10;

  // Идея одной фразой — docs/TZ.md §5.1. Короткая форма видна, полная — в aria-label и голосе.
  const IDEA = {
    1: { short: 'Слон на c5', full: 'Выведи слона на c5 и рокируйся раньше всех.' },
    2: { short: 'Пешка за центр', full: 'Пешку c4 отдают, чтобы забрать центр.' },
    3: { short: 'Домик, не дебют', full: 'Не дебют, а домик: ходишь одно и то же, что бы ни делал соперник.' },
    4: { short: 'Ломаем центр', full: 'Ломаем центр на третьем ходу, конь командует с d4.' },
    5: { short: 'Давим на коня', full: 'Слон давит на коня, который бережёт пешку. Медленно и верно.' },
    6: { short: 'Косой бой', full: 'Не хочу равный центр — хочу косой бой и контрудар.' },
    7: { short: 'Ферзь гуляет', full: 'Отдаю темп, зато ферзь гуляет и всё видно.' },
    8: { short: 'Цепь и удар', full: 'Строю пешечную цепь и долблю её основание.' },
    9: { short: 'Слон вышел', full: 'Как французская, но слон выходит, пока не закрылся.' },
    10: { short: 'Слон бьет центр', full: 'Отдаю центр сопернику и бью по нему большим слоном.' }
  };

  // Сильные и слабые стороны каждого начала — коротко для ребёнка.
  const SIDES = {
    1: {
      proShort: 'Быстрое развитие',
      pro: 'Фигуры дружно выходят к центру, слон смотрит на f7, а рокировка получается рано.',
      conShort: 'Слон под ударом',
      con: 'Соперник может напасть на слона c4 ходом d5 — не зевай и вовремя уводи слона.'
    },
    2: {
      proShort: 'Забираем центр',
      pro: 'Пешка c4 уводит чёрную пешку с d5 и освобождает центр для ферзя и коней.',
      conShort: 'Пешка c4 одна',
      con: 'Пешку c4 иногда приходится защищать или отдавать — следи за линиями и развивай фигуры.'
    },
    3: {
      proShort: 'Крепкий домик',
      pro: 'Пешечная стенка d4-e3-c3 держит центр, а слон f4 уверенно смотрит на поля.',
      conShort: 'Медленный старт',
      con: 'Ходы в домике не мешают сопернику быстро развиться — нужен план и терпение.'
    },
    4: {
      proShort: 'Сразу борьба',
      pro: 'Ход d4 сразу ломает центр, а конь на d4 занимает активную клетку.',
      conShort: 'Ранний размен',
      con: 'Пешки в центре быстро меняются, темп игры растёт — считать варианты труднее.'
    },
    5: {
      proShort: 'Давление на коня',
      pro: 'Слон b5 давит на коня c6, который защищает пешку e5, и строит долгое давление.',
      conShort: 'Нужно терпение',
      con: 'Испанская партия развивается небыстро: много тихих ходов, легко потерять план.'
    },
    6: {
      proShort: 'Косой бой',
      pro: 'Чёрные уходят от симметричного центра и получают атаку на ферзевом фланге.',
      conShort: 'Опасный король',
      con: 'Белые часто начинают атаку на королевском фланге — следи за рокировкой и защитой.'
    },
    7: {
      proShort: 'Всё видно',
      pro: 'Ранний выход ферзя неожиданно даёт чёрным открытые линии и активные фигуры.',
      conShort: 'Ферзь гуляет',
      con: 'Ферзя можно гонять конями и слонами, а чёрные теряют темп — береги его.'
    },
    8: {
      proShort: 'Крепкая цепь',
      pro: 'Пешечная цепь e6-d5 держит центр, а контрудар c5 подтачивает его с другой стороны.',
      conShort: 'Слон в заточении',
      con: 'Светлопольный слон часто заперт своими пешками — ищи план и выход для него.'
    },
    9: {
      proShort: 'Плотный щит',
      pro: 'Пешки c6 и d5 создают крепкий щит, а слон успевает выйти до закрытия позиции.',
      conShort: 'Медленное развитие',
      con: 'На выход фигур нужно время, соперник может успеть организовать пешечный штурм.'
    },
    10: {
      proShort: 'Удар по центру',
      pro: 'Чёрные отдают центр сопернику, зато бьют по нему большим слоном с g7.',
      conShort: 'Центр не отдан даром',
      con: 'Если не нанести удар вовремя, белые пешки в центре сами пойдут в атаку.'
    }
  };

  // Каприз (docs/TZ.md §5.2): все чёрные начала книги требуют 1.e4.
  const CAPRICE = {
    short: 'Не e4',
    full: 'Начни белыми не 1.e4 — у чёрного босса нет книги: он играет чистым движком, ' +
      'растерянность на четыре полухода и премия +10 монет.',
    white: 'Белый босс ходит первым, поэтому его дебют всегда при нём.'
  };

  const TEXT = {
    title: 'Атлас начал',
    back: 'Назад',
    open: 'Бой с ним',
    fold: 'Линия',
    foldOff: 'Все дебюты',
    prev: 'Назад на ход',
    next: 'Вперёд на ход',
    auto: 'Само',
    autoStop: 'Стоп',
    who: 'Кто играет',
    score: 'Твой счёт',
    idea: 'Идея',
    sidesPro: 'Сильные стороны',
    sidesCon: 'Слабые стороны',
    sidesProShort: 'Плюс',
    sidesConShort: 'Минус',
    caprice: 'Каприз',
    games: 'Игр',
    wins: 'Побед',
    none: 'Пока 0',
    noData: 'Книга дебютов не подключена.',
    count: 'Дебютов',
    whiteSide: 'Белые',
    blackSide: 'Чёрные',
    hero: 'Герой',
    lineBroken: 'Линия не сходится.'
  };

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function toInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function toColor(value) { return value === 'b' ? 'b' : 'w'; }

  // Герой N играет пару N: белыми — линия N, чёрными — линия N + 5 (src/herobook.js).
  const HERO_NAMES = ['', 'Жужа Мыльнопуз', 'Кряк Бухгалтер', 'Тимош на валенках', 'Пыж Ракетой', 'Плюх Несчастный'];

  function heroName(heroId, heroes) {
    const id = toInt(heroId, 1, 5, 1);
    const list = Array.isArray(heroes) ? heroes : [];
    const found = list.find(hero => isPlain(hero) && Number(hero.id) === id);
    if (found && typeof found.name === 'string' && found.name) return found.name;
    return HERO_NAMES[id];
  }

  function board(source) {
    const C = source && source.C ? source.C : (root.ChessKombat || {});
    return C.ReplayBoard || (typeof require === 'function' ? require('./replay-board.js') : null);
  }

  function openings(source) {
    const C = source && source.C ? source.C : (root.ChessKombat || {});
    if (C.Openings && Array.isArray(C.Openings.lines)) return C.Openings.lines;
    if (typeof require === 'function') {
      try {
        const loaded = require('../openings.js');
        if (loaded && Array.isArray(loaded.lines)) return loaded.lines;
      } catch (error) { /* книги нет — экран покажет заглушку */ }
    }
    return [];
  }

  function bossSpecieSource(source) {
    const C = source && source.C ? source.C : (root.ChessKombat || {});
    if (C.Bosses && Array.isArray(C.Bosses.SPECIES)) return C.Bosses.SPECIES;
    if (typeof require === 'function') {
      try {
        const loaded = require('../bosses.js');
        if (loaded && Array.isArray(loaded.SPECIES)) return loaded.SPECIES;
      } catch (error) { /* видов нет — строка «кто играет» просто пустая */ }
    }
    return [];
  }

  // Основная линия книги — ветка с наибольшим весом (в openings.js это «Основная: …»).
  function mainBranch(line) {
    const branches = isPlain(line) && Array.isArray(line.branches) ? line.branches : [];
    let best = null;
    for (const branch of branches) {
      if (!isPlain(branch)) continue;
      const weight = Number(branch.weight) || 0;
      if (!best || weight > (Number(best.weight) || 0)) best = branch;
    }
    const moves = best && Array.isArray(best.moves)
      ? best.moves.filter(san => typeof san === 'string' && san).slice(0, MAX_PLIES) : [];
    return { name: best && typeof best.name === 'string' ? best.name : '', moves: moves };
  }

  function branchNames(line) {
    const branches = isPlain(line) && Array.isArray(line.branches) ? line.branches : [];
    return branches.filter(isPlain).map(branch => (typeof branch.name === 'string' ? branch.name : ''))
      .filter(Boolean).slice(1);
  }

  // Все ветки для просмотра: основная (наибольший вес) первой, затем остальные по порядку книги.
  function variants(line) {
    const branches = isPlain(line) && Array.isArray(line.branches) ? line.branches.filter(isPlain) : [];
    if (!branches.length) return [];
    let bestIndex = 0;
    let bestWeight = -Infinity;
    branches.forEach((branch, index) => {
      const weight = Number(branch.weight) || 0;
      if (weight > bestWeight) { bestWeight = weight; bestIndex = index; }
    });
    const ordered = [branches[bestIndex]].concat(branches.filter((branch, index) => index !== bestIndex));
    return ordered.map(branch => ({
      name: typeof branch.name === 'string' ? branch.name : '',
      moves: Array.isArray(branch.moves) ? branch.moves.filter(san => typeof san === 'string' && san).slice(0, MAX_PLIES) : []
    })).filter(branch => branch.moves.length);
  }

  // Чей дебют: имя записывают в журнал по стороне (openingWhite / openingBlack).
  function ownOpening(record, color) {
    if (!isPlain(record)) return null;
    const key = toColor(color) === 'b' ? 'openingBlack' : 'openingWhite';
    return isPlain(record[key]) ? record[key] : null;
  }

  // Статистика игрока по списку названий: сыграно мной, победы, ничьи, поражения.
  function statOf(profile, names) {
    const wanted = (Array.isArray(names) ? names : [names]).filter(name => typeof name === 'string' && name);
    const records = isPlain(profile) && Array.isArray(profile.journal) ? profile.journal : [];
    const out = { played: 0, wins: 0, draws: 0, losses: 0 };
    if (!wanted.length) return out;
    for (const record of records) {
      if (!isPlain(record)) continue;
      const opening = ownOpening(record, record.playerColor);
      if (!opening || wanted.indexOf(opening.name) === -1) continue;
      out.played += 1;
      if (record.result === 'win') out.wins += 1;
      else if (record.result === 'draw') out.draws += 1;
      else out.losses += 1;
    }
    return out;
  }

  // Десять карточек: по одной на линию книги, плюс данные пары (герой и оба вида боссов).
  function cards(source) {
    const lines = openings(source).slice().sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
    const species = bossSpecieSource(source);
    const profile = typeof source.getProfile === 'function' ? (source.getProfile() || {}) : {};
    return lines.filter(isPlain).map(line => {
      const pair = toInt(line.pair, 1, CARDS_TOTAL, toInt(line.id, 1, CARDS_TOTAL, 1));
      const color = toColor(line.color);
      const main = mainBranch(line);
      const pairSpecies = species.filter(row => isPlain(row) && Number(row.pair) === pair);
      const white = pairSpecies.find(row => row.color === 'w') || null;
      const black = pairSpecies.find(row => row.color === 'b') || null;
      const idea = IDEA[Number(line.id)] || { short: '', full: '' };
      const sides = SIDES[Number(line.id)] || { proShort: '', pro: '', conShort: '', con: '' };
      return {
        id: toInt(line.id, 1, CARDS_TOTAL, pair),
        pair: pair,
        color: color,
        name: typeof line.name === 'string' ? line.name : '',
        nickname: typeof line.nickname === 'string' ? line.nickname : '',
        eco: typeof line.eco === 'string' ? line.eco : '',
        san: main.moves,
        branchName: main.name,
        branches: branchNames(line),
        variants: variants(line),
        idea: idea,
        sides: sides,
        heroId: pair,
        heroName: heroName(pair, source.heroes),
        species: {
          w: white ? { id: Number(white.id), name: white.name, temper: white.temper } : null,
          b: black ? { id: Number(black.id), name: black.name, temper: black.temper } : null
        },
        // Каприз работает против чёрного босса (белый сам делает первый ход).
        caprice: color === 'b' ? { short: CAPRICE.short, full: CAPRICE.full } : { short: 'Свой ход', full: CAPRICE.white },
        stat: statOf(profile, [line.name]),
        pairStat: statOf(profile, lines.filter(row => isPlain(row) && Number(row.pair) === pair)
          .map(row => row.name))
      };
    });
  }

  class Atlas {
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
      this.onBack = typeof opts.back === 'function' ? opts.back : null;
      this.active = false;
      this.fold = 0;        // id развернутой карточки
      this.variant = 0;     // выбранная ветка раскрытой карточки: 0 — основная
      this.ply = 0;        // сколько полуходов линии показано
      this.auto = false;
      this.timer = null;
      this.cardCache = null;

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = {
        cards: find('atlas-cards'), count: find('atlas-count'), note: find('atlas-note'), back: find('atlas-back')
      };
      this.wire();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
        this.events.on('profileChanged', () => { if (this.active) this.render(); });
      }
    }

    wire() {
      const doc = this.doc;
      if (!doc || typeof doc.addEventListener !== 'function') return;
      // Одна шина на весь список: карточки перерисовываются, слушатели остаются на контейнере.
      if (this.el.cards) {
        this.el.cards.addEventListener('click', event => this.onClick(event));
      }
      if (this.el.back && typeof this.el.back.addEventListener === 'function') {
        this.el.back.addEventListener('click', () => this.back());
      }
    }

    onScreen(info) {
      const name = info && info.name;
      this.active = name === 'atlas';
      if (!this.active) this.stopAuto();
      else this.render();
    }

    show() {
      this.active = true;
      this.render();
      return this;
    }

    hide() {
      this.active = false;
      this.stopAuto();
      return this;
    }

    close() {
      this.hide();
      this.fold = 0;
      this.variant = 0;
      this.ply = 0;
      return this;
    }

    back() {
      this.close();
      if (this.onBack) { try { this.onBack(); } catch (error) { /* возврат делает приложение */ } }
      if (this.events) this.events.emit('atlasBack', {});
    }

    // --- данные ---

    list() {
      return cards({ C: this.C, getProfile: this.getProfile, heroes: this.heroes() });
    }

    heroes() {
      const opts = this.opts || {};
      if (Array.isArray(opts.heroes)) return opts.heroes;
      if (this.C && Array.isArray(this.C.HEROES)) return this.C.HEROES;
      return [];
    }

    byId(id) {
      return this.list().find(card => card.id === Number(id)) || null;
    }

    // --- сборка HTML ---

    note(text) {
      if (this.el.note) this.el.note.textContent = text || '';
    }

    escape(value) {
      return String(value === undefined || value === null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    lineOf(card) {
      const list = Array.isArray(card.variants) && card.variants.length
        ? card.variants : [{ name: card.branchName, moves: card.san }];
      const index = Math.max(0, Math.min(list.length - 1, toInt(this.variant, 0, MAX_PLIES, 0)));
      const line = list[index] || list[0];
      return { index: index, count: list.length, name: line.name, moves: Array.isArray(line.moves) ? line.moves : [] };
    }

    boardHtml(card) {
      const Board = board({ C: this.C });
      if (!Board) return '<p class="note">' + TEXT.lineBroken + '</p>';
      const Chess = this.C && this.C.Chess ? this.C.Chess : null;
      const line = this.lineOf(card);
      const moves = line.moves;
      const built = Board.positions(Chess, moves);
      const ply = Math.max(0, Math.min(moves.length, toInt(this.ply, 0, MAX_PLIES, 0)));
      const position = built.list[Math.min(ply, built.list.length - 1)] || built.list[0];
      const moveText = Board.lineText(moves, ply);
      const last = ply > 0 && built.list[ply] ? { from: built.list[ply].from, to: built.list[ply].to } : null;
      const label = card.name + ': ' + (moveText || 'начало') + ', ' + Board.describe(position);
      return Board.html({
        board: position.board, fen: position.fen, orientation: card.color, last: last, label: label, size: 'md', coords: true
      });
    }

    foldControlsHtml(card) {
      const Board = board({ C: this.C });
      const moves = this.lineOf(card).moves;
      const ply = Math.max(0, Math.min(moves.length, toInt(this.ply, 0, MAX_PLIES, 0)));
      return '<div class="atlas-fold-controls">' +
        '<div class="atlas-fold-nav board-dock" role="group" aria-label="Управление линией">' +
        '<button class="btn round tiny" type="button" data-act="first" aria-label="В начало"' + (ply === 0 ? ' disabled' : '') + '>|‹</button>' +
        '<button class="btn round tiny" type="button" data-act="prev" aria-label="' + TEXT.prev + '"' +
        (ply === 0 ? ' disabled' : '') + '><span aria-hidden="true">‹</span></button>' +
        '<button class="btn round tiny" type="button" data-act="next" aria-label="' + TEXT.next + '"' +
        (ply >= moves.length ? ' disabled' : '') + '><span aria-hidden="true">›</span></button>' +
        '<button class="btn round tiny" type="button" data-act="last" aria-label="В конец"' + (ply >= moves.length ? ' disabled' : '') + '>›|</button>' +
        '<button class="btn tiny' + (this.auto ? ' sun' : '') + '" type="button" data-act="auto" aria-pressed="' +
        (this.auto ? 'true' : 'false') + '">' + (this.auto ? TEXT.autoStop : TEXT.auto) + '</button>' +
        '</div>' +
        '<div class="atlas-move-list" aria-label="Ходы дебюта">' + moves.map((san, index) => {
          const plain = Board && typeof Board.plainMove === 'function' ? Board.plainMove(san) : '';
          return '<button class="btn tiny" type="button" data-act="ply" data-ply="' + (index + 1) + '" aria-pressed="' +
            (ply === index + 1) + '"' + (plain ? ' title="' + this.escape(plain) + '" aria-label="' + this.escape((Board ? Board.moveLabel(san, index) : san) + ' — ' + plain) + '"' : '') +
            '>' + this.escape(Board ? Board.moveLabel(san, index) : san) + '</button>';
        }).join('') + '</div>' +
        '</div>';
    }

    foldDetailsHtml(card) {
      const Board = board({ C: this.C });
      const active = this.lineOf(card);
      const moves = active.moves;
      const ply = Math.max(0, Math.min(moves.length, toInt(this.ply, 0, MAX_PLIES, 0)));
      const line = Board ? Board.lineText(moves, ply) : '';
      const variants = Array.isArray(card.variants) ? card.variants : [];
      const branches = variants.length > 1
        ? '<div class="atlas-branches" role="group" aria-label="Ветки дебюта"><b>' + TEXT.fold + '</b>' +
          variants.map((variant, index) => '<button class="btn tiny" type="button" data-act="variant" data-variant="' + index +
            '" aria-pressed="' + (this.variant === index) + '" aria-label="' + this.escape('Ветка: ' + variant.name) + '">' +
            this.escape(index === 0 ? 'Основная' : variant.name) + '</button>').join('') + '</div>' : '';
      return '<div class="atlas-fold-cap"><span class="atlas-line">' + (line ? this.escape(line) : '—') + '</span>' +
        '<span class="pill atlas-plies">' + ply + '/' + moves.length + '</span></div>' +
        (ply > 0 && Board && typeof Board.plainMove === 'function' && Board.plainMove(moves[ply - 1])
          ? '<p class="atlas-plain" role="note">Ход словами: ' + this.escape(Board.plainMove(moves[ply - 1])) + '</p>' : '') +
        '<p class="atlas-idea" role="note" aria-label="' + this.escape(TEXT.idea + ': ' + card.idea.full) + '">' +
        '<b>' + TEXT.idea + '</b>' + this.escape(card.idea.short) + '</p>' +
        (card.sides && card.sides.pro ? '<p class="atlas-pro" role="note" aria-label="' + this.escape(TEXT.sidesPro + ': ' + card.sides.pro) + '">' +
          '<b>' + TEXT.sidesPro + '</b>' + this.escape(card.sides.pro) + '</p>' : '') +
        (card.sides && card.sides.con ? '<p class="atlas-con" role="note" aria-label="' + this.escape(TEXT.sidesCon + ': ' + card.sides.con) + '">' +
          '<b>' + TEXT.sidesCon + '</b>' + this.escape(card.sides.con) + '</p>' : '') +
        '<p class="atlas-caprice" role="note" aria-label="' + this.escape(TEXT.caprice + ': ' + card.caprice.full) + '">' +
        '<b>' + TEXT.caprice + '</b>' + this.escape(card.caprice.short) + '</p>' + branches;
    }

    foldHtml(card) {
      return '<div class="atlas-fold">' + this.foldControlsHtml(card) + this.foldDetailsHtml(card) + '</div>';
    }

    cardHtml(card) {
      const open = this.fold === card.id;
      const stat = card.pairStat;
      const scoreText = stat.played ? TEXT.games + ' ' + stat.played + ' · ' + TEXT.wins + ' ' + stat.wins : TEXT.none;
      const who = [card.heroName, card.species.w && card.species.w.name, card.species.b && card.species.b.name]
        .filter(Boolean).join(' · ');
      const ariaWho = TEXT.who + ': ' + who + ', ' + TEXT.whiteSide + ' — ' + (card.species.w ? card.species.w.temper : '') +
        ', ' + TEXT.blackSide + ' — ' + (card.species.b ? card.species.b.temper : '');
      const content = '<div class="atlas-card-top">' +
        '<h3 class="atlas-name">' + this.escape(card.name) + '</h3>' +
        '<span class="pill atlas-eco">' + this.escape(card.eco || '') + '</span>' +
        '<span class="pill atlas-side">' + (card.color === 'b' ? TEXT.blackSide : TEXT.whiteSide) + '</span>' +
        '</div>' +
        '<p class="atlas-nick">' + this.escape(card.nickname) + '</p>' +
        '<div class="atlas-rows">' +
        '<span class="atlas-row" title="' + this.escape(ariaWho) + '"><b>' + TEXT.who + '</b>' +
        '<span>' + this.escape(who) + '</span></span>' +
        '<span class="atlas-row"><b>' + TEXT.score + '</b><span>' + this.escape(scoreText) + '</span></span>' +
        '<span class="atlas-row"><b>' + TEXT.idea + '</b><span>' + this.escape(card.idea.short) + '</span></span>' +
        (card.sides && card.sides.proShort ? '<span class="atlas-row atlas-row-good" title="' + this.escape(card.sides.pro) + '"><b>' + TEXT.sidesProShort + '</b><span>' + this.escape(card.sides.proShort) + '</span></span>' : '') +
        (card.sides && card.sides.conShort ? '<span class="atlas-row atlas-row-bad" title="' + this.escape(card.sides.con) + '"><b>' + TEXT.sidesConShort + '</b><span>' + this.escape(card.sides.conShort) + '</span></span>' : '') +
        '<span class="atlas-row' + (card.color === 'b' ? ' is-caprice' : '') + '" title="' +
        this.escape(card.caprice.full) + '"><b>' + TEXT.caprice + '</b><span>' + this.escape(card.caprice.short) + '</span></span>' +
        '</div>' +
        '<div class="atlas-card-nav">' +
        '<button class="btn primary tiny" type="button" data-atlas-open="' + card.id + '" aria-label="' +
        this.escape(TEXT.open + ': ' + card.name) + '">' + TEXT.open + '</button>' +
        '<button class="btn tiny" type="button" data-atlas-fold="' + card.id + '" aria-expanded="' +
        (open ? 'true' : 'false') + '">' + (open ? TEXT.foldOff : 'Разобрать') + '</button>' +
        '</div>';
      return '<article class="atlas-card' + (open ? ' is-open' : '') + '" data-card="' + card.id + '">' +
        (open
          ? '<div class="atlas-board-col">' +
              '<div class="atlas-board-view">' + this.boardHtml(card) + '</div>' +
              this.foldControlsHtml(card) +
            '</div>' +
            '<div class="atlas-details">' + content + this.foldDetailsHtml(card) + '</div>'
          : content) +
        '</article>';
    }

    render() {
      if (!this.el.cards) return '';
      const list = this.list();
      this.cardCache = list;
      if (this.el.count) {
        this.el.count.textContent = TEXT.count + ' ' + list.length;
        this.el.count.setAttribute('aria-label', TEXT.count + ' ' + list.length);
      }
      if (!list.length) {
        this.el.cards.innerHTML = '';
        this.note(TEXT.noData);
        return '';
      }
      this.note('');
      const active = this.doc && this.doc.activeElement;
      const focus = active && this.el.cards.contains(active) ? Object.assign({}, active.dataset) : null;
      this.el.cards.classList.toggle('is-viewing', !!this.fold);
      const visible = this.fold ? list.filter(card => card.id === this.fold) : list;
      const markup = visible.map(card => this.cardHtml(card)).join('');
      this.el.cards.innerHTML = markup;
      if (focus) {
        const selector = focus.act === 'ply' ? '[data-act="ply"][data-ply="' + Number(focus.ply) + '"]' :
          focus.act === 'variant' ? '[data-act="variant"][data-variant="' + Number(focus.variant) + '"]' :
          focus.act ? '[data-act="' + focus.act + '"]' : '[data-atlas-fold="' + Number(focus.atlasFold) + '"]';
        const button = this.el.cards.querySelector(selector);
        if (button && !button.disabled) button.focus({ preventScroll: true });
      }
      return markup;
    }

    // --- прокрутка основной линии ---

    setPly(value) {
      const card = this.fold ? this.byId(this.fold) : null;
      if (!card) return this.ply;
      this.stopAuto();
      this.ply = toInt(value, 0, this.lineOf(card).moves.length, this.ply);
      if (this.active) this.render();
      return this.ply;
    }

    setVariant(value) {
      const card = this.fold ? this.byId(this.fold) : null;
      if (!card) return this.variant;
      const count = this.lineOf(card).count;
      const next = Math.max(0, Math.min(count - 1, toInt(value, 0, count - 1, 0)));
      if (next === this.variant) return this.variant;
      this.stopAuto();
      this.variant = next;
      this.ply = 0;
      if (this.active) this.render();
      return this.variant;
    }

    step(delta) {
      return this.setPly(this.ply + (Number(delta) || 0));
    }

    stopAuto() {
      this.auto = false;
      if (this.timer !== null && this.timers && typeof this.timers.clearTimeout === 'function') {
        this.timers.clearTimeout(this.timer);
      }
      this.timer = null;
    }

    tick() {
      const card = this.fold ? this.byId(this.fold) : null;
      if (!card || !this.auto) { this.stopAuto(); return; }
      if (this.ply >= this.lineOf(card).moves.length) { this.stopAuto(); if (this.active) this.render(); return; }
      this.ply += 1;
      if (this.active) this.render();
      this.timer = this.timers.setTimeout(() => this.tick(), AUTO_MS);
    }

    toggleAuto() {
      const card = this.fold ? this.byId(this.fold) : null;
      if (!card) return false;
      if (this.auto) { this.stopAuto(); this.render(); return false; }
      this.auto = true;
      if (this.ply >= this.lineOf(card).moves.length) this.ply = 0;
      this.render();
      this.timer = this.timers.setTimeout(() => this.tick(), AUTO_MS);
      return true;
    }

    openCard(id) {
      const card = this.byId(id);
      if (!card) return null;
      this.fold = card.id;
      this.variant = 0;
      this.ply = 0;
      this.stopAuto();
      if (this.active) this.render();
      if (this.events) {
        this.events.emit('atlasOpen', {
          pair: card.pair, cardId: card.id, name: card.name, eco: card.eco,
          color: card.color, san: card.san.slice(), heroId: card.heroId
        });
      }
      return card;
    }

    toggleFold(id) {
      const card = this.byId(id);
      if (!card) return this.fold;
      this.stopAuto();
      this.fold = this.fold === card.id ? 0 : card.id;
      this.variant = 0;
      this.ply = 0;
      if (this.active) this.render();
      if (this.fold && this.el.cards) this.el.cards.scrollIntoView?.({ block: 'start' });
      if (this.fold && this.events) {
        this.events.emit('atlasExplain', {
          text: TEXT.idea + ': ' + card.idea.full + ' ' + TEXT.caprice + ': ' + card.caprice.full
        });
      }
      return this.fold;
    }

    onClick(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-act],[data-atlas-open],[data-atlas-fold]') : null;
      if (!node) return;
      const data = node.dataset || {};
      if (data.atlasOpen) { this.openCard(data.atlasOpen); return; }
      if (data.atlasFold) { this.toggleFold(data.atlasFold); return; }
      if (data.act === 'first') this.setPly(0);
      else if (data.act === 'last') { const card = this.byId(this.fold); if (card) this.setPly(this.lineOf(card).moves.length); }
      else if (data.act === 'ply') this.setPly(data.ply);
      else if (data.act === 'prev') this.step(-1);
      else if (data.act === 'next') this.step(1);
      else if (data.act === 'auto') this.toggleAuto();
      else if (data.act === 'variant') this.setVariant(data.variant);
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Atlas = Atlas;
  root.ChessKombat.AtlasData = {
    TEXT: TEXT, IDEA: IDEA, SIDES: SIDES, CAPRICE: CAPRICE, AUTO_MS: AUTO_MS,
    cards: cards, statOf: statOf, mainBranch: mainBranch, variants: variants, heroName: heroName, ownOpening: ownOpening
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Atlas;
    module.exports.DATA = root.ChessKombat.AtlasData;
    module.exports.cards = cards;
    module.exports.statOf = statOf;
    module.exports.mainBranch = mainBranch;
    module.exports.heroName = heroName;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
