(function(root) {
  'use strict';
  // Книга героя — «свой путь» героя: docs/briefs/2d.md, docs/ARCH-2.md §6,
  // рабочее правило — запись «2D» в docs/DECISIONS.md.
  // Чистые функции: без DOM, без Chess, без сети. Книга героя — это ЕГО собственные ходы;
  // ответы соперника на них не влияют.

  const HEROES = 5;
  const WHITE_LINES = 5; // id 1…5 — линии белых, id 6…10 — линии чёрных (openings.js)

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

  function allLines() {
    const Openings = dependency('Openings', '../openings.js');
    const list = Openings && Array.isArray(Openings.lines) ? Openings.lines : [];
    return list.slice().sort((a, b) => a.id - b.id);
  }

  function lineById(id) {
    const number = Number(id);
    if (!Number.isFinite(number)) return null;
    return allLines().find(line => line.id === number) || null;
  }

  function toHero(heroId) {
    const number = Number(heroId);
    if (!Number.isFinite(number)) return 1;
    return Math.min(HEROES, Math.max(1, Math.trunc(number)));
  }

  function toColor(color) { return color === 'b' ? 'b' : 'w'; }

  // Движок дописывает к SAN знаки шаха и мата, в книге их нет — сравниваем без них.
  function cleanSan(value) {
    return typeof value === 'string' ? value.replace(/[+#]+$/, '') : '';
  }

  // Собственные ходы стороны из всей партии: чётные индексы — белые, нечётные — чёрные.
  function ownOf(san, color) {
    const list = Array.isArray(san) ? san : [];
    const offset = toColor(color) === 'w' ? 0 : 1;
    const own = [];
    for (let index = offset; index < list.length; index += 2) own.push(cleanSan(list[index]));
    return own;
  }

  // Ветки линии, согласованные со всеми собственными ходами стороны, и сколько своих ходов
  // подряд с начала партии совпало с книгой. Свернул — согласованных веток не остаётся.
  function walk(san, lineId, color) {
    const own = ownOf(san, color);
    const line = lineById(lineId);
    if (!line) return { own: own, count: 0, branches: [] };
    const offset = line.color === 'b' ? 1 : 0;
    let branches = (Array.isArray(line.branches) ? line.branches : []).map((branch, order) => ({
      order: order,
      weight: Number(branch.weight) || 0,
      moves: (Array.isArray(branch.moves) ? branch.moves : []).filter((_, index) => index % 2 === offset)
    }));
    let count = 0;
    for (let k = 0; k < own.length; k += 1) {
      const next = branches.filter(branch => branch.moves[k] === own[k]);
      if (!next.length) { branches = []; break; }
      branches = next;
      count = k + 1;
    }
    return { own: own, count: count, branches: branches };
  }

  // Герой N: белыми — линия N, чёрными — линия N + 5.
  function favoriteLineId(heroId, color) {
    return toHero(heroId) + (toColor(color) === 'w' ? 0 : WHITE_LINES);
  }

  // Для каждой ветки линии — массив собственных SAN стороны линии.
  function ownMoves(line) {
    const source = typeof line === 'number' || typeof line === 'string' ? lineById(line) : line;
    if (!source || !Array.isArray(source.branches)) return [];
    const offset = source.color === 'b' ? 1 : 0;
    return source.branches.map(branch => (Array.isArray(branch.moves) ? branch.moves : [])
      .filter((_, index) => index % 2 === offset));
  }

  // { count, inBook, deviated, candidates } — состояние книги героя по собственным ходам.
  function track(san, heroId, color) {
    const side = toColor(color);
    const walked = walk(san, favoriteLineId(heroId, side), side);
    const candidates = [];
    for (const branch of walked.branches) {
      const move = branch.moves[walked.count];
      if (typeof move === 'string' && candidates.indexOf(move) === -1) candidates.push(move);
    }
    return {
      count: walked.count,
      inBook: walked.count === walked.own.length,
      deviated: walked.count < walked.own.length,
      candidates: candidates
    };
  }

  // SAN следующего книжного хода игрока либо null. Из легальных кандидатов берётся ход из ветки
  // с наибольшим весом, при равенстве — первая по порядку.
  function next(san, heroId, color, isLegal) {
    const side = toColor(color);
    const walked = walk(san, favoriteLineId(heroId, side), side);
    const legal = typeof isLegal === 'function' ? isLegal : function() { return false; };
    let best = null;
    for (const branch of walked.branches) {
      const move = branch.moves[walked.count];
      if (typeof move !== 'string') continue;
      let ok = false;
      try { ok = !!legal(move); } catch (error) { ok = false; }
      if (!ok) continue;
      if (best === null || branch.weight > best.weight) best = { move: move, weight: branch.weight };
    }
    return best ? best.move : null;
  }

  // Дебют стороны: среди линий её цвета берётся линия с наибольшим count своих ходов
  // (при равенстве — меньший id). ply = count × 2.
  function sideJournal(san, side, heroId, playerColor) {
    let best = null;
    for (const line of allLines()) {
      if (line.color !== side) continue;
      const count = walk(san, line.id, side).count;
      if (best === null || count > best.count) best = { line: line, count: count };
    }
    if (!best || best.count === 0) return { name: '', eco: '', ply: 0, side: 'off' };
    const favorite = side === playerColor && best.line.id === favoriteLineId(heroId, playerColor);
    return {
      name: typeof best.line.name === 'string' ? best.line.name : '',
      eco: typeof best.line.eco === 'string' ? best.line.eco : '',
      ply: best.count * 2,
      side: favorite ? 'favorite' : 'own'
    };
  }

  function journal(san, heroId, playerColor) {
    const player = toColor(playerColor);
    return {
      openingWhite: sideJournal(san, 'w', heroId, player),
      openingBlack: sideJournal(san, 'b', heroId, player)
    };
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.HeroBook = Object.freeze({
    favoriteLineId: favoriteLineId,
    ownMoves: ownMoves,
    track: track,
    next: next,
    journal: journal
  });
  if (typeof module !== 'undefined') module.exports = root.ChessKombat.HeroBook;
})(globalThis);
