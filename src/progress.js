(function(root) {
  'use strict';
  // Прогресс — docs/ARCH-2.md §6, docs/TZ.md §5.4 и §8. Входной профиль не меняется: возвращается новый.
  const ADVICE_IDS = new Set(['advice-6', 'advice-7', 'advice-8', 'advice-9', 'advice-10']);
  const MAX_ADVICE_SLOTS = 5;
  const MAX_MINI = 3;
  const MAX_FAVORITE_PLIES = 4;

  function dependency(name, path) {
    const ns = root.ChessKombat;
    if (ns && ns[name]) return ns[name];
    if (typeof require === 'function') return require(path);
    throw new Error('Не подключён модуль ' + name + '.');
  }

  // Работа 4E: правила загона подключаются отдельно и могут отсутствовать в сборке —
  // тогда Progress ведёт себя ровно как до этой работы.
  function soft(name, path) {
    try { return dependency(name, path); } catch (error) { return null; }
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

  function toCount(value, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    const count = Math.max(0, Math.trunc(number));
    return max === undefined ? count : Math.min(max, count);
  }

  function toUnit(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function newSlot() {
    return { wins: 0, draws: 0, losses: 0, firstWin: false, firstDraw: false, confusedPaid: false };
  }

  function gameId(summary) {
    if (typeof summary.id === 'string' && summary.id) return summary.id;
    if (summary.id !== undefined && summary.id !== null && summary.id !== '') return String(summary.id);
    // Страховка от двойного начисления, если id не передан: одинаковый снимок даёт одинаковый id.
    return 'ts' + Number(summary.ts) + '-b' + Number(summary.bossId) + '-h' + Number(summary.heroId) + '-' + String(summary.result);
  }

  function openingInfo(value) {
    const source = isPlain(value) ? value : {};
    return {
      name: typeof source.name === 'string' ? source.name : '',
      eco: typeof source.eco === 'string' ? source.eco : '',
      ply: toCount(source.ply),
      side: source.side === 'favorite' || source.side === 'own' ? source.side : 'off'
    };
  }

  function sanText(value) {
    if (Array.isArray(value)) return value.filter(item => typeof item === 'string').join(' ');
    return typeof value === 'string' ? value : '';
  }

  // ── «Лучшая против этого босса» (docs/briefs/4f.md, часть 4F-2, пункт 4; docs/TZ.md §7) ──
  // Порядок записей одного слота задаёт compareGames, он же детерминирован в тестах:
  // 1) результат (победа > ничья > поражение), 2) больше звёзд, 3) меньше советов и возвратов,
  // 4) старше партия (меньший ts), 5) меньший id — последний тай-брейк без Date.now.
  const RESULT_RANK = { win: 2, draw: 1, loss: 0 };
  const ANALYSIS_LIST_MAX = 3;        // best/worst — топ-3, как в Analysis.buildAnalysis
  const ANALYSIS_CHANCES_MAX = 600;   // шкала шансов — не больше полуходов партии (PLY_MAX промотки)
  const ANALYSIS_KEYS = ['best', 'worst', 'accuracy', 'chances', 'secret', 'moves', 'elapsedMs'];

  function resultRank(result) {
    return Object.prototype.hasOwnProperty.call(RESULT_RANK, result) ? RESULT_RANK[result] : 0;
  }

  // Сколько помощи потратил игрок: советы плюс возвраты. Меньше — партия «честнее».
  function helpUsed(entry) {
    return toCount(entry.usedAdvices) + toCount(entry.usedUndos);
  }

  // Слот записи: id босса числом, иначе null (записи без босса сравниваются между собой).
  function slotKeyOf(entry) {
    const value = Number(isPlain(entry) ? entry.bossId : entry);
    return Number.isFinite(value) && value > 0 ? Math.trunc(value) : null;
  }

  // >0, если a лучше b; <0, если b лучше a; 0 — только у полностью одинаковых id/ts записей.
  function compareGames(a, b) {
    if (!isPlain(a) || !isPlain(b)) return isPlain(a) ? 1 : (isPlain(b) ? -1 : 0);
    const rank = resultRank(a.result) - resultRank(b.result);
    if (rank !== 0) return rank;
    const stars = toCount(a.stars) - toCount(b.stars);
    if (stars !== 0) return stars;
    const help = helpUsed(b) - helpUsed(a);
    if (help !== 0) return help;
    const ta = Number(a.ts);
    const tb = Number(b.ts);
    const finiteA = Number.isFinite(ta);
    const finiteB = Number.isFinite(tb);
    if (finiteA && finiteB && ta !== tb) return ta < tb ? 1 : -1;
    if (finiteA !== finiteB) return finiteA ? 1 : -1;
    const ia = String(a.id === undefined || a.id === null ? '' : a.id);
    const ib = String(b.id === undefined || b.id === null ? '' : b.id);
    if (ia === ib) return 0;
    return ia < ib ? 1 : -1;
  }

  function pickBestRecord(records) {
    const list = Array.isArray(records) ? records.filter(isPlain) : [];
    let winner = null;
    for (const entry of list) {
      if (!winner || compareGames(entry, winner) > 0) winner = entry;
    }
    return winner;
  }

  // Только настоящее число (строки и булевы не проходят — как в Analysis.validate, D-4).
  // Значение зажимается в границы; не число — undefined, поле неправильной формы.
  function toNumber(value, min, max, keepFraction) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const clamped = Math.min(max, Math.max(min, value));
    return keepFraction ? clamped : Math.trunc(clamped);
  }

  // Число строго внутри границ (для ply и шкалы шансов: выход за них — ошибка формы, а не повод
  // выдумывать значение).
  function numberIn(value, min, max, keepFraction) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    if (value < min || value > max) return undefined;
    return keepFraction ? value : Math.trunc(value);
  }

  function cleanTextList(value, max) {
    if (typeof value !== 'string') return undefined;
    const text = value.trim();
    return text ? text.slice(0, max) : '';
  }

  // Полуход разбора: объект с числовым ply ≥ 1. Остальные поля (move, uci, reason, cpLoss…) сохраняем.
  function cleanMoveEntry(value) {
    if (!isPlain(value)) return null;
    const out = clone(value);
    const ply = numberIn(out.ply, 1, Number.MAX_SAFE_INTEGER);
    if (ply === undefined) return null;
    out.ply = ply;
    return out;
  }

  function cleanMoveList(value, max) {
    if (!Array.isArray(value)) return undefined;
    const out = [];
    for (const entry of value) {
      const clean = cleanMoveEntry(entry);
      if (clean) out.push(clean);
      if (out.length >= max) break;
    }
    return out;
  }

  function cleanChances(value) {
    if (!Array.isArray(value)) return undefined;
    const out = [];
    for (const chance of value) {
      if (!isPlain(chance)) continue;
      const ply = numberIn(chance.ply, 1, Number.MAX_SAFE_INTEGER);
      const p = numberIn(chance.p, 0, 1, true);
      if (ply === undefined || p === undefined) continue;
      out.push({ ply: ply, p: Math.round(p * 10000) / 10000 });
      if (out.length >= ANALYSIS_CHANCES_MAX) break;
    }
    return out;
  }

  function cleanSecret(value) {
    if (value === null) return null;
    if (!isPlain(value)) return undefined;
    const out = clone(value);
    const ply = numberIn(out.ply, 1, Number.MAX_SAFE_INTEGER);
    if (ply === undefined) return undefined;
    out.ply = ply;
    const text = cleanTextList(out.text, 300);
    if (text === undefined) return undefined;
    out.text = text;
    if ('move' in out) {
      const move = cleanTextList(out.move, 32);
      if (move === undefined) delete out.move; else out.move = move;
    }
    if ('uci' in out) {
      const uci = cleanTextList(out.uci, 16);
      if (uci === undefined) delete out.uci; else out.uci = uci;
    }
    const cpLoss = typeof out.cpLoss === 'number' && Number.isFinite(out.cpLoss) ? out.cpLoss : undefined;
    if (cpLoss === undefined) delete out.cpLoss; else out.cpLoss = cpLoss;
    return out;
  }

  // Санитайз результата разбора (docs/briefs/4f.md ч. 4F-2 п. 4): принимаем null (очистка) либо объект
  // с полями Analysis — accuracy числом, best/worst/chances списками. Строка, число, массив, объект
  // без единого узнаваемого поля и поле неправильного типа — undefined: такой разбор не записывается.
  // Неизвестные ключи вырезаются (чужие поля в журнал хранения не попадают), известные поля приводятся
  // к полной форме { best, worst, accuracy, chances, secret, moves } — чистка идемпотентна, а State.sanitize
  // прогоняет запись при каждом store.update.
  function cleanAnalysis(value) {
    if (value === null) return null;
    if (!isPlain(value)) return undefined;
    let known = 0;
    for (const key of Object.keys(value)) {
      if (ANALYSIS_KEYS.indexOf(key) !== -1) known += 1;
    }
    if (!known) return undefined;
    const out = { best: [], worst: [], accuracy: 0, secret: null, chances: [], moves: 0 };
    if (value.best !== undefined) {
      const best = cleanMoveList(value.best, ANALYSIS_LIST_MAX);
      if (best === undefined) return undefined;
      out.best = best;
    }
    if (value.worst !== undefined) {
      const worst = cleanMoveList(value.worst, ANALYSIS_LIST_MAX);
      if (worst === undefined) return undefined;
      out.worst = worst;
    }
    if (value.chances !== undefined) {
      const chances = cleanChances(value.chances);
      if (chances === undefined) return undefined;
      out.chances = chances;
    }
    if (value.accuracy !== undefined) {
      const accuracy = toNumber(value.accuracy, 0, 100, true);
      if (accuracy === undefined) return undefined;
      out.accuracy = Math.round(accuracy);
    }
    if (value.secret !== undefined) {
      const secret = cleanSecret(value.secret);
      if (secret === undefined) return undefined;
      out.secret = secret;
    }
    if (value.moves !== undefined) {
      const moves = toNumber(value.moves, 0, 100000);
      if (moves === undefined) return undefined;
      out.moves = moves;
    }
    if (value.elapsedMs !== undefined) {
      const elapsed = toNumber(value.elapsedMs, 0, 100000000);
      if (elapsed === undefined) return undefined;
      out.elapsedMs = elapsed;
    }
    return out;
  }

  function recordIdOf(entry) {
    if (!isPlain(entry)) return '';
    if (typeof entry.id === 'string') return entry.id;
    return entry.id === undefined || entry.id === null ? '' : String(entry.id);
  }

  function findRecord(journal, wanted) {
    for (const entry of journal) {
      if (recordIdOf(entry) === wanted) return entry;
    }
    return null;
  }

  // Ровно одна «лучшая» запись на слот: победитель получает best: true и сохраняет analysis,
  // прежние лидеры слота теряют и флаг, и разбор. Другие слоты не трогаются.
  function markBestGame(journal, fresh) {
    const slot = slotKeyOf(fresh);
    const rivals = journal.filter(entry => isPlain(entry) && slotKeyOf(entry) === slot);
    if (!rivals.length) return null;
    const winner = pickBestRecord(rivals);
    for (const entry of rivals) {
      if (entry === winner) continue;
      entry.best = false;
      entry.analysis = null;
    }
    if (winner) winner.best = true;
    return winner;
  }

  // attachAnalysis(store|profile, recordId, analysis) → boolean — отложенная дозапись разбора:
  // Analysis.run возвращается уже после итога, когда партия лежит в журнале.
  // Первый аргумент — Store (запись идёт через store.update, профиль не мутируется) или объект профиля
  // (правится на месте: функция возвращает boolean, а не новый профиль). Пишется только существующий id;
  // analysis — объект в форме Analysis или null (очистка). Мусор, несуществующий id, битый вход — false.
  function attachAnalysis(target, recordId, analysis) {
    const clean = cleanAnalysis(analysis);
    if (clean === undefined) return false;
    const wanted = recordId === undefined || recordId === null ? ''
      : (typeof recordId === 'string' ? recordId : String(recordId));
    if (!wanted) return false;
    if (!isPlain(target)) return false;
    const isStore = typeof target.update === 'function' && isPlain(target.profile);
    const profile = isStore ? target.profile : target;
    const journal = Array.isArray(profile.journal) ? profile.journal : null;
    if (!journal) return false;
    if (isStore) {
      const next = clone(profile);
      const stored = findRecord(next.journal, wanted);
      if (!stored) return false;
      stored.analysis = clean;
      target.update(next);
      return true;
    }
    const record = findRecord(journal, wanted);
    if (!record) return false;
    record.analysis = clean;
    return true;
  }

  function applyGame(profile, summary) {
    const State = dependency('State', './state.js');
    const Economy = dependency('Economy', './economy.js');
    const source = isPlain(profile) ? profile : State.defaults();
    const game = isPlain(summary) ? summary : {};
    const id = gameId(game);
    const oldJournal = Array.isArray(source.journal) ? source.journal : [];
    for (const entry of oldJournal) {
      if (isPlain(entry) && entry.id === id) return { profile: source, award: null };
    }

    const next = clone(source);
    const slotId = toUnit(game.bossId, 1, Number.MAX_SAFE_INTEGER, 0);
    const result = game.result === 'win' || game.result === 'draw' ? game.result : 'loss';
    const undone = toCount(game.usedUndos) > 0;
    const tier = toUnit(game.tier, 1, 5, 1);

    if (!isPlain(next.slots)) next.slots = {};
    if (!isPlain(next.stars)) next.stars = {};
    if (!Array.isArray(next.trophies)) next.trophies = [];
    const slot = slotId > 0 ? (isPlain(next.slots[slotId]) ? next.slots[slotId] : newSlot()) : null;

    const firstWin = result === 'win' && !!slot && !slot.firstWin && !undone;
    const firstDraw = result === 'draw' && !!slot && !slot.firstDraw && !undone;
    const stars = undone ? 0 : Economy.starsFor(result);
    const coins = {
      result: undone ? 0 : Economy.resultCoins({ tier: game.tier, result: result, firstWin: firstWin, firstDraw: firstDraw }),
      premium: Economy.openingPremium({ reached: toCount(game.favoritePlies, MAX_FAVORITE_PLIES), won: result === 'win' }),
      confused: 0,
      mini: 0
    };
    if (!undone) {
      if (game.confusedBoss && slot && !slot.confusedPaid) coins.confused = Economy.confusedBonus;
      coins.mini = Economy.miniGoalReward * toCount(game.mini, MAX_MINI);
    }
    // Работа 4F-1 (B-4, docs/briefs/4f.md ч. 4F-1 п. 1): название дебюта, которого ещё нет в profile.names,
    // даёт +5 монет ровно один раз — и в этой партии, и между партиями, и после перезагрузки.
    // Название платит и в партии с возвратом: находка состоялась, а возврат уже оплачен отдельно.
    // Правила живут в src/names-book.js; модуль подключается лениво — в сборке без него applyGame
    // работает ровно как раньше (newNames игнорируются, журнал остаётся с пустым списком).
    const NamesBook = soft('NamesBook', './names-book.js');
    const newNames = [];
    if (NamesBook && Array.isArray(game.newNames) && game.newNames.length) {
      // Монеты считает award: здесь берём только список добавленных названий и сумму —
      // начисление идёт ниже через total, двойного счёта нет.
      const awarded = NamesBook.award(next, game.newNames);
      if (Array.isArray(awarded.added)) newNames.push(...awarded.added);
      next.names = awarded.profile.names;
      // Ключ names появляется только при настоящей награде: формат coins для партий без названий не меняется.
      if (Number(awarded.coins) > 0) coins.names = Number(awarded.coins);
    }
    const total = coins.result + coins.premium + coins.confused + coins.mini + (coins.names || 0);
    next.coins = toCount(next.coins) + total;

    let trophy = null;
    if (slot) {
      slot.wins = toCount(slot.wins) + (result === 'win' ? 1 : 0);
      slot.draws = toCount(slot.draws) + (result === 'draw' ? 1 : 0);
      slot.losses = toCount(slot.losses) + (result === 'loss' ? 1 : 0);
      if (firstWin) slot.firstWin = true;
      if (firstDraw) slot.firstDraw = true;
      if (coins.confused > 0) slot.confusedPaid = true;
      next.slots[slotId] = slot;
      if (stars > toCount(next.stars[slotId])) next.stars[slotId] = stars;
      if (firstWin && next.trophies.indexOf(slotId) === -1) {
        next.trophies.push(slotId);
        trophy = slotId;
      }
    }

    const record = {
      id: id,
      ts: Number.isFinite(Number(game.ts)) ? Number(game.ts) : Date.now(),
      heroId: toUnit(game.heroId, 1, 5, 1),
      bossId: slotId > 0 ? slotId : null,
      tier: tier,
      playerColor: game.playerColor === 'b' ? 'b' : 'w',
      result: result,
      stars: stars,
      coins: total,
      openingWhite: openingInfo(game.openingWhite),
      openingBlack: openingInfo(game.openingBlack),
      san: sanText(game.san),
      seed: toCount(game.seed),
      firstWin: firstWin,
      firstDraw: firstDraw,
      usedAdvices: toCount(game.usedAdvices),
      usedUndos: toCount(game.usedUndos),
      confusedBoss: !!game.confusedBoss,
      best: false,
      analysis: null,
      newNames: newNames,
      linesByPly: Array.isArray(game.linesByPly) ? clone(game.linesByPly) : []
    };

    // Работа 4F-2 (docs/briefs/4f.md ч. 4F-2 п. 4): «лучшая против этого босса» партия слота получает
    // best: true — только она хранит разбор (record.analysis дозаписывает attachAnalysis, когда
    // Analysis.run вернётся). Прежняя лидирующая запись слота теряет флаг и разбор. Наград нет.
    const journal = [record].concat(clone(oldJournal)).slice(0, State.JOURNAL_MAX);
    markBestGame(journal, record);
    next.journal = journal;
    if (!isPlain(next.stats)) next.stats = {};
    next.stats.games = toCount(next.stats.games) + 1;

    // Работа 4E (docs/briefs/4e.md §3, docs/TZ.md §12 D-3): «слабое место» загона считает плохие
    // дебютные партии. Формат записи журнала не меняется — правила и поля живут в src/zone/model.js,
    // сюда приходит уже готовый record. Двойного счёта нет: повторный id партии отсекается журналом
    // выше, а zone.lastGame закрывает путь в обход журнала. Модуль подключается лениво — в сборке
    // без 4E Progress работает ровно как раньше.
    const ZoneModel = soft('ZoneModel', './zone/model.js');
    if (ZoneModel && typeof ZoneModel.noteGame === 'function') {
      const noted = ZoneModel.noteGame(next, record);
      if (noted && isPlain(noted.profile) && isPlain(noted.profile.zone)) next.zone = noted.profile.zone;
    }

    return { profile: next, award: { stars: stars, coins: coins, trophy: trophy, firstWin: firstWin, firstDraw: firstDraw, record: record } };
  }

  function purchase(profile, item) {
    const State = dependency('State', './state.js');
    const source = isPlain(profile) ? profile : State.defaults();
    if (!isPlain(item) || typeof item.id !== 'string' || !item.id) {
      return { profile: source, ok: false, reason: 'Не знаю предмет.' };
    }
    const price = Number(item.price);
    if (!Number.isFinite(price) || price < 0) {
      return { profile: source, ok: false, reason: 'Не знаю цену.' };
    }
    const cost = Math.floor(price);
    const owned = isPlain(source.owned) ? source.owned : {};
    const advice = ADVICE_IDS.has(item.id);
    // Еда — единственная многоразовая позиция (ТЗ §8.3); всё остальное продаётся один раз.
    const repeatable = item.repeatable === true || item.cat === 'food';
    if (!advice && !repeatable && toCount(owned[item.id]) > 0) {
      return { profile: source, ok: false, reason: 'Это уже куплено.' };
    }
    if (advice && toCount(owned[item.id]) > 0) {
      return { profile: source, ok: false, reason: 'Совет уже куплен.' };
    }
    if (advice && toCount(source.adviceSlots) >= MAX_ADVICE_SLOTS) {
      return { profile: source, ok: false, reason: 'Больше не купить.' };
    }
    const coins = toCount(source.coins);
    if (coins < cost) {
      return { profile: source, ok: false, reason: 'Не хватает монеток.' };
    }
    const next = clone(source);
    if (!isPlain(next.owned)) next.owned = {};
    next.coins = coins - cost;
    next.owned[item.id] = toCount(next.owned[item.id]) + 1;
    if (advice) next.adviceSlots = Math.min(MAX_ADVICE_SLOTS, toCount(next.adviceSlots) + 1);
    return { profile: next, ok: true, reason: '' };
  }

  function dailyDefaults(day) {
    return { day: day, chest: false, zonePaid: 0, zoneMaintain: 0, task: false };
  }

  // Утешительный сундук после поражения: 3…5 монеток (ТЗ §8.2). Входной профиль не меняется.
  function consolation(profile, random = Math.random) {
    const State = dependency('State', './state.js');
    const Economy = dependency('Economy', './economy.js');
    const source = isPlain(profile) ? profile : State.defaults();
    const amount = Economy.consolation(random);
    const next = clone(source);
    next.coins = toCount(next.coins) + amount;
    return { profile: next, amount: amount };
  }

  // Сундук дня: 20…40 монеток, один раз на календарный день устройства (ТЗ §8.4).
  // Если день сменился, дневной счётчик сбрасывается; повторное открытие даёт amount: 0.
  function dailyChest(profile, day, random = Math.random) {
    const State = dependency('State', './state.js');
    const Economy = dependency('Economy', './economy.js');
    const source = isPlain(profile) ? profile : State.defaults();
    if (typeof day !== 'string' || !day) return { profile: source, amount: 0, opened: false };
    const current = isPlain(source.daily) ? source.daily : {};
    if (current.day === day && current.chest === true) return { profile: source, amount: 0, opened: false };
    const next = clone(source);
    next.daily = current.day === day ? clone(current) : dailyDefaults(day);
    const amount = Economy.dailyChest(random);
    next.coins = toCount(next.coins) + amount;
    next.daily.chest = true;
    return { profile: next, amount: amount, opened: true };
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Progress = Object.freeze({
    applyGame: applyGame,
    purchase: purchase,
    consolation: consolation,
    dailyChest: dailyChest,
    // Работа 4F-2: правило «лучшей против босса» и хранение разбора.
    attachAnalysis: attachAnalysis,
    cleanAnalysis: cleanAnalysis,
    compareGames: compareGames,
    pickBestRecord: pickBestRecord,
    slotKeyOf: slotKeyOf
  });
  if (typeof module !== 'undefined') module.exports = root.ChessKombat.Progress;
})(globalThis);
