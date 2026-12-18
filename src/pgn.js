(function(root) {
  'use strict';
  // PGN-экспорт партии журнала — docs/briefs/4f.md, часть 4F-2, пункт 3 (взрослый слой за замком).
  // Чистые правила без DOM, движка и хранилища: запись журнала → текст PGN (семь тегов + нумерованное тело).
  // Вход — запись profile.journal (san строкой через пробел или массивом, playerColor, heroId/bossId,
  // result, ts, seed) либо упрощённый { san }. Мусор на входе не роняет экспорт: теги остаются валидными.

  const EVENT = 'Волшебные шахматы 3';        // рабочее название игры — docs/TZ.md (заголовок)
  const SITE = 'chess-kombat.local';          // игра живёт без сети, реального сайта у партий нет
  const PLAYER_NAME = 'Игрок';                // имена по умолчанию, если таблица имён не передана
  const BOSS_NAME = 'Босс';
  const UNKNOWN_DATE = '????.??.??';          // PGN-запись неизвестной даты (§9 стандартного тега Date)
  const RESULT_TOKENS = ['1-0', '0-1', '1/2-1/2', '*'];
  const MAX_NAME = 120;                       // страховка от мусора в теге
  const MAX_MOVE = 32;                        // длиннее ход в SAN не бывает; хвост битой строки не пишем

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function pad2(value) { return String(value).padStart(2, '0'); }

  // 'ГГГГ.ММ.ДД' из числа-миллисекунд, Date или строки (ISO либо ms). Битое/отсутствующее — '????.??.??'.
  // Дата локальная — как в NamesBook.isoDate: пояс не сдвигает день партии.
  function dateText(value) {
    if (typeof value === 'string') {
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
      if (iso) return iso[1] + '.' + iso[2] + '.' + iso[3];
    }
    let date = null;
    if (value instanceof Date) date = value;
    else if (typeof value === 'number') date = new Date(value);
    else if (typeof value === 'string') {
      const numeric = Number(value.trim());
      if (value.trim() !== '' && Number.isFinite(numeric)) date = new Date(numeric);
    }
    if (!date || !Number.isFinite(date.getTime())) return UNKNOWN_DATE;
    return date.getFullYear() + '.' + pad2(date.getMonth() + 1) + '.' + pad2(date.getDate());
  }

  // Список SAN-полуходов: строка через пробел или массив. Нестроковые токены, пустые и хвостовой
  // результат ('1-0', '*') отбрасываются — тело от битой записи не должен содержать мусор.
  function movesList(san) {
    const source = Array.isArray(san) ? san : (typeof san === 'string' ? san.split(/\s+/) : []);
    const out = [];
    for (const item of source) {
      if (typeof item !== 'string') continue;
      const token = item.trim();
      if (!token || token.length > MAX_MOVE) continue;
      if (RESULT_TOKENS.indexOf(token) !== -1) continue;
      out.push(token);
    }
    return out;
  }

  // Тело по стандарту PGN: «1. e4 e5 2. Nf3 Nc6». Первый полуход — белые, номер хода пишется перед ним.
  function movetext(moves) {
    const list = Array.isArray(moves) ? moves : movesList(moves);
    const parts = [];
    for (let index = 0; index < list.length; index += 1) {
      if (index % 2 === 0) parts.push(String(index / 2 + 1) + '.');
      parts.push(list[index]);
    }
    return parts.join(' ');
  }

  // Итог глазами PGN: белые — это игрок при playerColor === 'w', иначе белые — босс.
  // Неизвестный или битый результат — '*', чтобы в теле не появлялся выдуманный исход.
  function resultToken(result, playerColor) {
    const whiteIsPlayer = playerColor !== 'b';
    if (result === 'draw') return '1/2-1/2';
    if (result === 'win') return whiteIsPlayer ? '1-0' : '0-1';
    if (result === 'loss') return whiteIsPlayer ? '0-1' : '1-0';
    return '*';
  }

  function nameText(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const text = value.trim();
    return text ? text.slice(0, MAX_NAME) : fallback;
  }

  // Имена для тегов из таблиц сборки: { heroes: [{ id, name }], Bosses: ChessKombat.Bosses }.
  // Возвращает { player, boss } — цвета раскладывает toPgn по playerColor записи. Таблицы можно
  // передать и как options.tables; тогда main.js не нужно ничего собирать самому.
  // Если таблицы не подключены или id в них нет — имена по умолчанию («Игрок», «Босс»).
  function namesOf(record, tables) {
    const source = isPlain(record) ? record : {};
    const book = isPlain(tables) ? tables : {};
    const heroes = Array.isArray(book.heroes) ? book.heroes : [];
    const wanted = Number(source.heroId);
    let hero = null;
    for (const item of heroes) {
      if (isPlain(item) && Number(item.id) === wanted) { hero = item; break; }
    }
    const bosses = book.Bosses || (root.ChessKombat && root.ChessKombat.Bosses) || null;
    const slot = Number(source.bossId);
    let boss = null;
    if (bosses && typeof bosses.byId === 'function' && Number.isFinite(slot) && slot > 0) {
      try { boss = bosses.byId(slot); } catch (error) { boss = null; }
    }
    return { player: nameText(hero && hero.name, PLAYER_NAME), boss: nameText(boss && boss.name, BOSS_NAME) };
  }

  // Имена тегов: options.names, record.names или options.tables (см. namesOf).
  // Принимаются готовые { white, black }, а также { player, boss } / { hero, boss } —
  // их раскладывает по цветам playerColor записи. Ничего не передано — имена по умолчанию.
  function colorNames(record, options) {
    const fromOptions = isPlain(options) && isPlain(options.names) ? options.names : null;
    const fromRecord = isPlain(record) && isPlain(record.names) ? record.names : null;
    const tables = isPlain(options) && isPlain(options.tables) ? options.tables
      : (isPlain(record) && isPlain(record.tables) ? record.tables : null);
    const names = fromOptions || fromRecord || (tables ? namesOf(record, tables) : null);
    const playerColor = isPlain(record) && record.playerColor === 'b' ? 'b' : 'w';
    if (!names) {
      // Имена по умолчанию раскладываются по цветам: тег White обязан описывать того, кто играл белыми.
      return playerColor === 'w' ? { white: PLAYER_NAME, black: BOSS_NAME } : { white: BOSS_NAME, black: PLAYER_NAME };
    }
    const heroName = nameText(names.player !== undefined ? names.player : names.hero, PLAYER_NAME);
    const bossName = nameText(names.boss, BOSS_NAME);
    const givenWhite = nameText(names.white, '');
    const givenBlack = nameText(names.black, '');
    if (givenWhite || givenBlack) {
      return {
        white: givenWhite || (playerColor === 'w' ? heroName : bossName),
        black: givenBlack || (playerColor === 'w' ? bossName : heroName)
      };
    }
    return {
      white: playerColor === 'w' ? heroName : bossName,
      black: playerColor === 'w' ? bossName : heroName
    };
  }

  // Значение тега: кавычки и обратный слэш экранируются, переводы строк не проходят в тег.
  function escapeText(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n\t]+/g, ' ');
  }

  function tagText(key, value) {
    return '[' + key + ' "' + escapeText(value) + '"]';
  }

  // Round — сид партии (детерминированный и без Date.now), иначе 1.
  function roundText(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '1';
    const seed = Math.trunc(number);
    return seed > 0 ? String(seed) : '1';
  }

  // toPgn(record, options) → string. options (необязателен) — { names: { white, black } } или
  // { names: { player, boss } }. Всегда возвращает текст: 7 тегов, пустая строка, тело с итогом.
  function toPgn(record, options) {
    const source = isPlain(record) ? record : {};
    const moves = movesList(source.san);
    const names = colorNames(source, options);
    const result = resultToken(source.result, source.playerColor);
    const tags = [
      tagText('Event', EVENT),
      tagText('Site', SITE),
      tagText('Date', dateText(source.ts)),
      tagText('Round', roundText(source.seed)),
      tagText('White', names.white),
      tagText('Black', names.black),
      tagText('Result', result)
    ];
    const body = [movetext(moves), result].filter(part => part).join(' ');
    return tags.join('\n') + '\n\n' + body + '\n';
  }

  root.ChessKombat = root.ChessKombat || {};
  const Pgn = {
    EVENT: EVENT,
    SITE: SITE,
    PLAYER_NAME: PLAYER_NAME,
    BOSS_NAME: BOSS_NAME,
    UNKNOWN_DATE: UNKNOWN_DATE,
    MAX_NAME: MAX_NAME,
    toPgn: toPgn,
    movesList: movesList,
    movetext: movetext,
    resultToken: resultToken,
    dateText: dateText,
    roundText: roundText,
    colorNames: colorNames,
    namesOf: namesOf,
    tagText: tagText
  };
  root.ChessKombat.Pgn = Object.freeze(Pgn);
  if (typeof module !== 'undefined' && module.exports) module.exports = Pgn;
})(globalThis);
