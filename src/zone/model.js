(function(root) {
  'use strict';
  // Чистые правила «Тренировочного загона» — docs/briefs/4e.md §3, docs/TZ.md §8.4, §8.5, §12 (D-2, D-3).
  // Ни DOM, ни Chess, ни данных: модуль тестируется в Node и не требует puzzles.js при загрузке.
  // Входной профиль не меняется — возвращается новый объект (как в src/progress.js).
  // Монеты начисляются только в profile.coins; сохраняет результат экран через Store.update.

  const PUZZLE_TOTAL = 90;   // docs/TZ.md §8.4: 90 задач (D-1)
  const DAILY_CAP = 10;      // оплачиваемых первых решений в сутки — «конфетная банка»
  const MAINTAIN_CAP = 3;    // «поддержание»: не больше трёх монет в сутки
  const MAINTAIN_COIN = 1;   // одна монета за повторение несовершенной задачи
  const DAILY_MULT = 2;      // «задание дня» — двойная награда
  const WEAK_TRIGGER = 2;    // D-3: слабое место меняется после двух плохих партий
  const SECTIONS = 10;       // разделы — номера дебютов из openings.js
  const HEROES = 5;          // герои: id 1…5 — белые дебюты, 6…10 — чёрные
  const BASE_REWARD = Object.freeze({ mate1: 8, mate2: 15, best: 20 });
  // Множитель попытки в десятых долях: 100 %, 60 %, 30 %. Целые числа убирают дрейф 8×0.6.
  const ATTEMPT_UNITS = Object.freeze({ 1: 10, 2: 6, 3: 3 });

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

  // Схема профиля нужна только для «пустого» входа; в собранной странице State всегда рядом.
  function stateModule() {
    try { return dependency('State', '../state.js'); } catch (error) { return null; }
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

  // Дневные поля: тот же набор и та же механика, что у Progress.dailyDefaults (src/progress.js).
  function dailyDefaults(day) {
    return { day: typeof day === 'string' ? day : '', chest: false, zonePaid: 0, zoneMaintain: 0, task: false };
  }

  // Счёт дня как в Progress.dailyChest: совпал день — берём счётчики, сменился — обнуляем.
  // Невалидная строка дня = «тот же день»: экран всегда передаёт YYYY-MM-DD устройства,
  // а потерянный вызов не должен стирать уже выплаченные монетки.
  function rollDay(stored, day) {
    const current = isPlain(stored) ? stored : {};
    const known = typeof current.day === 'string' && current.day !== '';
    const wanted = typeof day === 'string' && day !== '' ? day : (known ? current.day : '');
    const out = known && current.day === wanted ? clone(current) : dailyDefaults(wanted);
    out.day = typeof out.day === 'string' ? out.day : '';
    out.chest = out.chest === true;
    out.task = out.task === true;
    out.zonePaid = toCount(out.zonePaid);
    out.zoneMaintain = toCount(out.zoneMaintain);
    return out;
  }

  // FNV-1a + лавинный шаг — тот же хеш, что в src/game.js и openings.js: без Math.random.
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

  function totalOf(total) {
    const number = Number(total);
    if (!Number.isFinite(number) || number < 1) return PUZZLE_TOTAL;
    return Math.trunc(number);
  }

  function puzzleId(puzzle) {
    if (!isPlain(puzzle)) return '';
    return typeof puzzle.id === 'string' && puzzle.id ? puzzle.id : '';
  }

  function puzzleNumber(puzzle, total) {
    if (!isPlain(puzzle)) return 0;
    return toUnit(puzzle.n, 1, totalOf(total), 0);
  }

  // Номер задачи дня: детерминированно из даты, 1…total.
  function dailyNumber(day, total) {
    if (typeof day !== 'string' || !day) return 0;
    return hashText('zone-daily:' + day) % totalOf(total) + 1;
  }

  // Одна задача дня: номер задачи совпадает с номером дня.
  function isDaily(day, puzzle, total) {
    const number = puzzleNumber(puzzle, total);
    if (!number || typeof day !== 'string' || !day) return false;
    return number === dailyNumber(day, total);
  }

  function baseReward(type) {
    const key = typeof type === 'string' ? type : '';
    return BASE_REWARD.hasOwnProperty(key) ? BASE_REWARD[key] : BASE_REWARD.best;
  }

  function attemptUnits(attempt) {
    const number = Number(attempt);
    if (!Number.isFinite(number) || number < 1) return ATTEMPT_UNITS[1];
    return number >= 3 ? ATTEMPT_UNITS[3] : ATTEMPT_UNITS[Math.trunc(number)];
  }

  function attemptMultiplier(attempt) {
    return attemptUnits(attempt) / 10;
  }

  // Награда первого решения: округление до целого (8×0,6 → 5; 15×0,3 → 5; 8×0,3 → 2).
  function rewardFor(type, attempt, doubled) {
    const units = baseReward(type) * attemptUnits(attempt) * (doubled ? DAILY_MULT : 1);
    return Math.round(units / 10);
  }

  function emptyResult(profile) {
    return {
      profile: profile, coins: 0, star: false, first: false, maintained: false,
      capped: false, perfect: false, doubled: false
    };
  }

  function solve(profile, day, puzzle, options) {
    const source = isPlain(profile) ? profile : (stateModule() ? stateModule().defaults() : {});
    const opts = isPlain(options) ? options : {};
    const id = puzzleId(puzzle);
    if (!id) return emptyResult(source);

    const attempts = Math.max(1, toCount(opts.attempts, Number.MAX_SAFE_INTEGER) || 1);
    const hintUsed = opts.hintUsed === true;
    const total = totalOf(opts.total);
    const validDay = typeof day === 'string' && day !== '';

    const next = clone(source);
    next.daily = rollDay(source.daily, validDay ? day : undefined);
    if (!isPlain(next.zone)) next.zone = {};
    const daily = next.daily;
    const entry = isPlain(next.zone[id]) ? next.zone[id] : null;
    const first = !entry || entry.solved !== true;

    let coins = 0;
    let star = false;
    let maintained = false;
    let capped = false;
    let doubled = false;
    let perfect = false;
    let record = null;

    if (first) {
      // Бонус дня берём один раз в сутки и только если задача действительно «задание дня».
      if (validDay && daily.task !== true && isDaily(day, puzzle, total)) {
        daily.task = true;
        doubled = true;
      }
      capped = daily.zonePaid >= DAILY_CAP;
      perfect = attempts === 1 && !hintUsed;
      if (!capped) {
        coins = rewardFor(puzzle.type, attempts, doubled);
        daily.zonePaid = daily.zonePaid + 1;
      }
      star = true;
      record = {
        solved: true, star: true, bestAttempts: attempts, perfect: perfect,
        reward: coins, day: validDay ? day : ''
      };
    } else {
      const wasPerfect = entry.perfect === true;
      perfect = wasPerfect || (attempts === 1 && !hintUsed);
      if (wasPerfect) {
        // Совершенная задача больше не платит: монет нет, «поддержание» не тратится.
        coins = 0;
      } else if (daily.zoneMaintain >= MAINTAIN_CAP) {
        capped = true;
      } else {
        coins = MAINTAIN_COIN;
        maintained = true;
        daily.zoneMaintain = daily.zoneMaintain + 1;
      }
      const best = Number(entry.bestAttempts);
      record = {
        solved: true, star: entry.star !== false,
        bestAttempts: Number.isFinite(best) && best > 0 ? Math.min(best, attempts) : attempts,
        perfect: perfect, reward: toCount(entry.reward) + coins,
        day: typeof entry.day === 'string' ? entry.day : ''
      };
    }

    next.zone[id] = record;
    next.coins = toCount(next.coins) + coins;
    return { profile: next, coins: coins, star: star, first: first, maintained: maintained, capped: capped, perfect: perfect, doubled: doubled };
  }

  // «Конфетная банка»: сколько делений заполнено сегодня (без цифр на экране).
  function candies(profile, day) {
    const source = isPlain(profile) ? profile : {};
    const daily = rollDay(source.daily, typeof day === 'string' && day !== '' ? day : undefined);
    return Math.min(DAILY_CAP, daily.zonePaid);
  }

  function dailyCap() {
    return DAILY_CAP;
  }

  function weakNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const section = Math.trunc(number);
    return section >= 1 && section <= SECTIONS ? section : null;
  }

  function weak(profile) {
    const source = isPlain(profile) ? profile : {};
    const zone = isPlain(source.zone) ? source.zone : {};
    return weakNumber(zone.weak);
  }

  // Тот же способ получить id партии, что в Progress.applyGame: повторный settle не двоит счёт.
  function gameId(summary) {
    if (typeof summary.id === 'string' && summary.id) return summary.id;
    if (summary.id !== undefined && summary.id !== null && summary.id !== '') return String(summary.id);
    return 'ts' + Number(summary.ts) + '-b' + Number(summary.bossId) + '-h' + Number(summary.heroId) + '-' + String(summary.result);
  }

  function inBook(info) {
    const source = isPlain(info) ? info : {};
    return source.side === 'favorite' || source.side === 'own';
  }

  // D-3: итог партии. «Плохо сыгран дебют» = поражение ИЛИ отклонение от книги героя своей стороной.
  // Раздел — любимый дебют героя для цвета игрока (белые: heroId, чёрные: heroId + 5).
  // Две накопленные «плохих» партии по разделу (не обязательно подряд), отличному от текущего слабого, меняют подсветку.
  function noteGame(profile, summary) {
    const source = isPlain(profile) ? profile : (stateModule() ? stateModule().defaults() : {});
    const current = weak(source);
    if (!isPlain(summary)) return { profile: source, weak: current, counted: false, changed: false };
    const zone = isPlain(source.zone) ? source.zone : {};
    const id = gameId(summary);
    if (zone.lastGame === id) return { profile: source, weak: current, counted: false, changed: false };

    const color = summary.playerColor === 'b' ? 'b' : 'w';
    const result = summary.result === 'win' || summary.result === 'draw' ? summary.result : 'loss';
    const deviation = !inBook(color === 'w' ? summary.openingWhite : summary.openingBlack);
    const bad = result === 'loss' || deviation;

    const next = clone(source);
    const before = JSON.stringify(source);
    const mine = isPlain(next.zone) ? next.zone : (next.zone = {});
    mine.lastGame = id;
    if (!bad) return { profile: next, weak: weak(next), counted: false, changed: JSON.stringify(next) !== before };

    const heroId = toUnit(summary.heroId, 1, HEROES, 1);
    const section = color === 'w' ? heroId : heroId + HEROES;
    const counts = isPlain(mine.weakCounts) ? mine.weakCounts : {};
    counts[section] = toCount(counts[section]) + 1;
    if (section !== current && counts[section] >= WEAK_TRIGGER) {
      mine.weak = section;
      mine.weakCounts = {};
    } else {
      mine.weak = current === null ? null : current;
      mine.weakCounts = counts;
    }
    return { profile: next, weak: weak(next), counted: true, changed: JSON.stringify(next) !== before };
  }

  // «Выучка» — звёзды задач отдельно от profile.stars арены.
  function progress(profile) {
    const source = isPlain(profile) ? profile : {};
    const zone = isPlain(source.zone) ? source.zone : {};
    let stars = 0;
    let solved = 0;
    for (const key of Object.keys(zone)) {
      const record = zone[key];
      if (!isPlain(record) || record.solved !== true) continue;
      solved += 1;
      if (record.star === true) stars += 1;
    }
    return { stars: stars, solved: solved };
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.ZoneModel = Object.freeze({
    PUZZLE_TOTAL: PUZZLE_TOTAL,
    DAILY_CAP: DAILY_CAP,
    MAINTAIN_CAP: MAINTAIN_CAP,
    MAINTAIN_COIN: MAINTAIN_COIN,
    DAILY_MULT: DAILY_MULT,
    WEAK_TRIGGER: WEAK_TRIGGER,
    SECTIONS: SECTIONS,
    BASE_REWARD: BASE_REWARD,
    baseReward: baseReward,
    attemptMultiplier: attemptMultiplier,
    rewardFor: rewardFor,
    dailyDefaults: dailyDefaults,
    rollDay: rollDay,
    dailyNumber: dailyNumber,
    isDaily: isDaily,
    solve: solve,
    candies: candies,
    dailyCap: dailyCap,
    weak: weak,
    noteGame: noteGame,
    progress: progress
  });
  if (typeof module !== 'undefined') module.exports = root.ChessKombat.ZoneModel;
})(globalThis);
