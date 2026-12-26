(function(root) {
  'use strict';
  // Схема прогресса — docs/ARCH-2.md §3. Модуль ничего не знает об окне и хранилище:
  // при загрузке обращается только к root.ChessKombat.
  const VERSION = 1;
  const JOURNAL_MAX = 200;
  const HEROES = 5;
  const BOSSES_TOTAL = 50;
  const DEFAULT_NAME = 'Гость';
  const ROOM_THEMES = Object.freeze([
    Object.freeze({ id: 'bubble', name: 'Мыльный сад' }),
    Object.freeze({ id: 'library', name: 'Библиотека' }),
    Object.freeze({ id: 'cabin', name: 'Зимний домик' }),
    Object.freeze({ id: 'space', name: 'Космостанция' }),
    Object.freeze({ id: 'knit', name: 'Вязаная гостиная' })
  ]);

  function defaults() {
    return {
      v: VERSION,
      name: DEFAULT_NAME,
      heroId: 1,
      coins: 0,
      stars: {},
      trophies: [],
      slots: {},
      adviceSlots: 0,
      owned: {},
      placed: {},
      roomHeroId: 1,
      rooms: sanitizeRooms({}, {}),
      hall: {},
      outfits: {},
      victory: {},
      dream: null,
      fed: {},
      names: {},
      journal: [],
      daily: { day: 'YYYY-MM-DD', chest: false, zonePaid: 0, zoneMaintain: 0, task: false },
      zone: {},
      settings: { voice: false, sound: true, volume: 1, uglyPieces: false, randomBackdrops: false, showEval: true, boardTheme: 'confetti', pieceStyle: 'classic', trail: null, firework: null, finale: null,
        difficulty: { enabled: false, bosses: {} } },
      tutorial: { step: 0, done: false },
      stats: { games: 0 }
    };
  }

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function clone(value) {
    if (Array.isArray(value)) return value.map(clone);
    if (isPlain(value)) {
      const out = {};
      for (const key of Object.keys(value)) {
        if (key === '__proto__') continue;
        out[key] = clone(value[key]);
      }
      return out;
    }
    return value;
  }

  function toInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function toBool(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
  }

  function toText(value, fallback) {
    return typeof value === 'string' && value ? value : fallback;
  }

  // Строка или null. Нестроковые значения не ломаем: их мог записать другой модуль.
  function toIdOrNull(value) {
    if (typeof value === 'string') return value;
    return value === undefined ? null : value;
  }

  // Неизвестные поля сохраняются, отсутствующие добираются из defaults().
  function fill(target, source) {
    for (const key of Object.keys(source)) {
      if (key === '__proto__') continue;
      const value = source[key];
      if (isPlain(target[key]) && isPlain(value)) target[key] = fill(clone(target[key]), value);
      else target[key] = clone(value);
    }
    return target;
  }

  function migrate(raw) {
    if (!isPlain(raw)) return defaults();
    const out = fill(defaults(), raw);
    out.v = toInt(raw.v, 1, Number.MAX_SAFE_INTEGER, VERSION);
    if (raw.roomHeroId === undefined) out.roomHeroId = out.heroId;
    out.rooms = sanitizeRooms(raw.rooms, out.placed);
    return out;
  }

  function sanitizeMap(value, fix) {
    if (!isPlain(value)) return {};
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__') continue;
      const fixed = fix(value[key]);
      if (fixed !== undefined) out[key] = fixed;
    }
    return out;
  }

  function sanitizeSlot(value) {
    const slot = isPlain(value) ? clone(value) : {};
    slot.wins = toInt(slot.wins, 0, Number.MAX_SAFE_INTEGER, 0);
    slot.draws = toInt(slot.draws, 0, Number.MAX_SAFE_INTEGER, 0);
    slot.losses = toInt(slot.losses, 0, Number.MAX_SAFE_INTEGER, 0);
    slot.firstWin = toBool(slot.firstWin, false);
    slot.firstDraw = toBool(slot.firstDraw, false);
    slot.confusedPaid = toBool(slot.confusedPaid, false);
    return slot;
  }

  function sanitizeRooms(value, previousPlaced) {
    const source = isPlain(value) ? value : {};
    const rooms = {};
    for (let id = 1; id <= HEROES; id++) {
      const room = isPlain(source[id]) ? source[id] : null;
      const used = new Set();
      const placed = sanitizeMap(room ? room.placed : previousPlaced, value => {
        if (typeof value !== 'number' && typeof value !== 'string') return undefined;
        const index = Number(value);
        if (!Number.isInteger(index) || index < 0 || index >= 10 || used.has(index)) return undefined;
        used.add(index);
        return index;
      });
      rooms[id] = {
        theme: room && ROOM_THEMES.some(theme => theme.id === room.theme) ? room.theme : ROOM_THEMES[id - 1].id,
        placed: placed
      };
    }
    return rooms;
  }

  function sanitizeOutfit(value) {
    return isPlain(value) ? clone(value) : {};
  }

  // Работа 4F-2 (docs/briefs/4f.md ч. 4F-2 п. 4): у записи журнала появился флаг «лучшая против этого
  // босса» (best) и сохранённый разбор (analysis). Правила чистки разбора живут в Progress — модуль
  // подключается лениво: в сборке без Progress значение остаётся как есть, sanitize обязан беречь
  // данные других модулей и не бросать исключений.
  function analysisRules() {
    const ns = root.ChessKombat;
    if (ns && ns.Progress && typeof ns.Progress.cleanAnalysis === 'function') return ns.Progress;
    if (typeof require === 'function') {
      try {
        const loaded = require('./progress.js');
        if (loaded && typeof loaded.cleanAnalysis === 'function') return loaded;
      } catch (error) { /* сборки без Progress нет — значение сохраняется как есть */ }
    }
    return null;
  }

  function sanitizeRecord(value) {
    if (!isPlain(value)) return undefined;
    const out = clone(value);
    if ('best' in out) out.best = toBool(out.best, false);
    if ('linesByPly' in out) {
      out.linesByPly = (Array.isArray(out.linesByPly) ? out.linesByPly : [])
        .filter(line => isPlain(line) && Number.isInteger(line.ply) && line.ply >= 0 && line.ply <= 600 &&
          typeof line.text === 'string' && line.text.length > 0 && line.text.length <= 2000)
        .slice(0, 3000).map(line => ({
          ply: line.ply, id: typeof line.id === 'string' ? line.id.slice(0, 100) : '',
          kind: typeof line.kind === 'string' ? line.kind.slice(0, 100) : '',
          who: typeof line.who === 'string' ? line.who.slice(0, 100) : '', text: line.text,
          short: typeof line.short === 'string' ? line.short.split(/\s+/).filter(Boolean).slice(0, 3).join(' ') : ''
        }));
    }
    const rules = 'analysis' in out ? analysisRules() : null;
    if (rules) {
      const clean = rules.cleanAnalysis(out.analysis === undefined ? null : out.analysis);
      out.analysis = clean === undefined ? null : clean;
    }
    return out;
  }

  // coins ≥ 0, heroId 1..5, journal ≤ 200. Неизвестные поля не трогаются.
  function sanitize(profile) {
    if (!isPlain(profile)) return defaults();
    const out = clone(profile);

    out.v = toInt(out.v, 1, Number.MAX_SAFE_INTEGER, VERSION);
    out.name = toText(out.name, DEFAULT_NAME);
    out.heroId = toInt(out.heroId, 1, HEROES, 1);
    out.coins = toInt(out.coins, 0, Number.MAX_SAFE_INTEGER, 0);
    out.adviceSlots = toInt(out.adviceSlots, 0, 5, 0);

    out.stars = sanitizeMap(out.stars, value => toInt(value, 0, 3, 0));

    if (!Array.isArray(out.trophies)) out.trophies = [];
    const trophies = [];
    for (const id of out.trophies) {
      const number = Number(id);
      if (!Number.isFinite(number)) continue;
      const slotId = Math.trunc(number);
      if (slotId > 0 && trophies.indexOf(slotId) === -1) trophies.push(slotId);
    }
    out.trophies = trophies;

    out.slots = sanitizeMap(out.slots, sanitizeSlot);
    out.owned = sanitizeMap(out.owned, value => toInt(value, 0, Number.MAX_SAFE_INTEGER, 0));
    out.placed = sanitizeMap(out.placed, value => {
      const number = Number(value);
      if (!Number.isFinite(number) || Math.trunc(number) < 0) return undefined;
      return Math.trunc(number);
    });
    out.roomHeroId = toInt(out.roomHeroId, 1, HEROES, out.heroId);
    out.rooms = sanitizeRooms(out.rooms, out.placed);
    // Доска славы (работа 2I): id босса → индекс места 0…49.
    out.hall = sanitizeMap(out.hall, value => {
      const number = Number(value);
      if (!Number.isFinite(number)) return undefined;
      const index = Math.trunc(number);
      return index >= 0 && index < 50 ? index : undefined;
    });
    out.outfits = sanitizeMap(out.outfits, sanitizeOutfit);
    out.victory = sanitizeMap(out.victory, value => (typeof value === 'string' && value ? value : undefined));
    out.fed = sanitizeMap(out.fed, value => (typeof value === 'string' && value ? value : undefined));
    // Книга названий (работа 4F-1, B-4): ключ — название дебюта, значение — ISO-дата 'YYYY-MM-DD'.
    // Дату нормализуем (обрезаем время), значения другого формата не выбрасываем: их правила
    // проверяет src/names-book.js, а sanitize обязан сохранять данные других модулей.
    out.names = sanitizeMap(out.names, value => {
      if (typeof value !== 'string') return value;
      const text = value.trim();
      return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
    });
    out.zone = isPlain(out.zone) ? out.zone : {};

    out.dream = toIdOrNull(out.dream);

    if (!Array.isArray(out.journal)) out.journal = [];
    out.journal = out.journal.map(sanitizeRecord).filter(entry => entry !== undefined).slice(0, JOURNAL_MAX);

    const daily = isPlain(out.daily) ? out.daily : {};
    daily.day = toText(daily.day, 'YYYY-MM-DD');
    daily.chest = toBool(daily.chest, false);
    daily.zonePaid = toInt(daily.zonePaid, 0, Number.MAX_SAFE_INTEGER, 0);
    daily.zoneMaintain = toInt(daily.zoneMaintain, 0, Number.MAX_SAFE_INTEGER, 0);
    daily.task = toBool(daily.task, false);
    out.daily = daily;

    const settings = isPlain(out.settings) ? out.settings : {};
    settings.voice = toBool(settings.voice, false);
    settings.sound = toBool(settings.sound, true);
    const rawVolume = Number(settings.volume);
    settings.volume = Number.isFinite(rawVolume) ? Math.min(1, Math.max(0, rawVolume)) : 1;
    settings.uglyPieces = toBool(settings.uglyPieces, false);
    settings.randomBackdrops = toBool(settings.randomBackdrops, false);
    settings.showEval = toBool(settings.showEval, true);
    settings.boardTheme = toText(settings.boardTheme, 'confetti');
    settings.pieceStyle = ['classic', 'soft', 'wood', 'stone', 'volume'].indexOf(settings.pieceStyle) >= 0 ? settings.pieceStyle : 'classic';
    settings.trail = toIdOrNull(settings.trail);
    settings.firework = toIdOrNull(settings.firework);
    settings.finale = toIdOrNull(settings.finale);
    const difficulty = isPlain(settings.difficulty) ? settings.difficulty : {};
    const rawBosses = isPlain(difficulty.bosses) ? difficulty.bosses : {};
    const bosses = {};
    for (const key of Object.keys(rawBosses)) {
      if (!/^\d+$/.test(key)) continue;
      const id = Number(key);
      if (!(id >= 1 && id <= BOSSES_TOTAL)) continue;
      const row = rawBosses[key];
      if (!isPlain(row)) continue;
      const clean = {};
      if (row.skill !== undefined && row.skill !== null && Number.isFinite(Number(row.skill))) clean.skill = toInt(row.skill, 0, 20, 10);
      if (row.depth !== undefined && row.depth !== null && Number.isFinite(Number(row.depth))) clean.depth = toInt(row.depth, 1, 20, 8);
      if (row.miss !== undefined && row.miss !== null && Number.isFinite(Number(row.miss))) clean.miss = toInt(row.miss, 0, 30, 5);
      if (Object.keys(clean).length) bosses[String(id)] = clean;
    }
    settings.difficulty = {
      enabled: toBool(difficulty.enabled, false),
      bosses: bosses
    };
    out.settings = settings;

    const tutorial = isPlain(out.tutorial) ? out.tutorial : {};
    tutorial.step = toInt(tutorial.step, 0, Number.MAX_SAFE_INTEGER, 0);
    tutorial.done = toBool(tutorial.done, false);
    out.tutorial = tutorial;

    const stats = isPlain(out.stats) ? out.stats : {};
    stats.games = toInt(stats.games, 0, Number.MAX_SAFE_INTEGER, 0);
    out.stats = stats;

    return out;
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.State = Object.freeze({ VERSION, JOURNAL_MAX, HEROES, ROOM_THEMES, defaults, migrate, sanitize });
  if (typeof module !== 'undefined') module.exports = root.ChessKombat.State;
})(globalThis);
