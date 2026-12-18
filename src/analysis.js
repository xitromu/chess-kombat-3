(function(root) {
  'use strict';
  // Разбор партии (ТЗ §7) и детектор равного размена (ТЗ §9.2).
  // docs/briefs/4a.md, docs/TZ.md §7, §9.2, §12 (C-1…C-3, F-6).
  // Оценки в lines — с точки зрения игрока (в позиции перед его ходом он и есть сторона, которая ходит).

  const MATE_CP = 10000;
  const WORST_MIN_CP = 100;
  const WORST_LIMIT = 3;
  const BEST_LIMIT = 3;
  const SHALLOW_DEPTH = 3;
  const EXCHANGE_WINDOW = 3;
  const FORBIDDEN_CHILD = /ошиб|зев|неточн/i;
  const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const PIECE_NAME = { p: 'пешка', n: 'конь', b: 'слон', r: 'ладья', q: 'ферзь', k: 'король' };
  const PIECE_ACC = { p: 'пешку', n: 'коня', b: 'слона', r: 'ладью', q: 'ферзя', k: 'короля' };

  function getChess() {
    const ns = root.ChessKombat || {};
    if (ns.Chess) return ns.Chess;
    if (typeof require === 'function') return require('./chess/chess.js').Chess;
    throw new Error('Не подключён модуль Chess.');
  }

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const round4 = value => Math.round(value * 10000) / 10000;
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);
  const isMateScore = mate => isNumber(mate) && Number(mate) !== 0;
  const colorOf = piece => (piece === piece.toUpperCase() ? 'w' : 'b');
  const opposite = color => (color === 'w' ? 'b' : 'w');
  const capitalize = text => text ? text.charAt(0).toUpperCase() + text.slice(1) : text;

  // Вероятность победы по ТЗ §7: p = 1/(1+exp(−cp/300)); мат → 0.99 / 0.01.
  function winProbability(cp, mate) {
    if (isMateScore(mate)) return Number(mate) > 0 ? 0.99 : 0.01;
    if (!isNumber(cp)) return 0.5;
    return 1 / (1 + Math.exp(-Number(cp) / 300));
  }

  // Оценка линии в сантипешеходах; мат N → ±(10000 − 10·N), чтобы мат в 1 был сильнее мата в 3.
  function scoreCp(line) {
    if (!line) return 0;
    if (isMateScore(line.mate)) {
      const n = Number(line.mate);
      const abs = MATE_CP - Math.abs(n) * 10;
      return n > 0 ? abs : -abs;
    }
    return isNumber(line.cp) ? Number(line.cp) : 0;
  }

  function lineP(line) {
    if (!line) return 0.5;
    return winProbability(line.cp, isMateScore(line.mate) ? Number(line.mate) : null);
  }

  function normalizeLines(entry) {
    const raw = entry && Array.isArray(entry.lines) ? entry.lines : [];
    return raw
      .filter(line => line && typeof line.move === 'string' && line.move)
      .map(line => ({
        move: line.move,
        cp: isNumber(line.cp) ? Number(line.cp) : null,
        mate: isMateScore(line.mate) ? Number(line.mate) : null
      }));
  }

  // Оценка позиции перед моим ходом: лучшая линия, моя линия (или нижняя граница по худшей из показанных).
  function evaluateEntry(entry, myUci) {
    const lines = normalizeLines(entry);
    if (!lines.length) return null;
    const best = lines[0];
    const myIndex = lines.findIndex(line => line.move === myUci);
    const my = myIndex >= 0 ? lines[myIndex] : null;
    const last = lines[lines.length - 1];
    const bestScore = scoreCp(best);
    const myScore = scoreCp(my || last);
    const cpLoss = Math.max(0, bestScore - myScore);
    const pBest = lineP(best);
    const pMy = lineP(my || last);
    const pLoss = Math.max(0, pBest - pMy);
    const mateBest = best.mate;
    const mateMy = my ? my.mate : null;
    const missedMate = mateBest !== null && mateBest > 0 && mateBest <= 2 && !(mateMy !== null && mateMy > 0);
    const allowedMate = mateMy !== null && mateMy < 0 &&
      (mateBest === null || mateBest >= 0 || mateBest < mateMy);
    return {
      lines, best, my, myIndex, offTop: myIndex < 0,
      bestScore, myScore, cpLoss, pBest, pMy, pLoss,
      mateBest, mateMy, missedMate, allowedMate,
      depth: isNumber(entry.depth) ? Number(entry.depth) : 0
    };
  }

  function isBlunder(evaluation) {
    return !!evaluation && (evaluation.cpLoss >= WORST_MIN_CP || evaluation.missedMate || evaluation.allowedMate);
  }

  // Геометрия атаки фигуры с клетки from на клетку to по доске (0 = a1 … 63 = h8).
  function pieceAttacks(board, from, to) {
    if (from === to || from < 0 || from > 63 || to < 0 || to > 63) return false;
    const piece = board[from];
    if (!piece) return false;
    const type = piece.toLowerCase();
    const ff = from % 8, fr = Math.floor(from / 8);
    const tf = to % 8, tr = Math.floor(to / 8);
    const df = tf - ff, dr = tr - fr;
    const adf = Math.abs(df), adr = Math.abs(dr);
    if (type === 'n') return (adf === 1 && adr === 2) || (adf === 2 && adr === 1);
    if (type === 'k') return Math.max(adf, adr) === 1;
    if (type === 'p') return adf === 1 && dr === (piece === 'P' ? 1 : -1);
    const diagonal = adf === adr && adf > 0;
    const straight = (adf === 0) !== (adr === 0);
    if (type === 'b' && !diagonal) return false;
    if (type === 'r' && !straight) return false;
    if (type === 'q' && !diagonal && !straight) return false;
    if (!diagonal && !straight) return false;
    const stepF = Math.sign(df), stepR = Math.sign(dr);
    let f = ff + stepF, r = fr + stepR;
    while (f !== tf || r !== tr) {
      if (board[r * 8 + f] !== null) return false;
      f += stepF; r += stepR;
    }
    return true;
  }

  function squareOf(uci) {
    return {
      from: (uci.charCodeAt(0) - 97) + (Number(uci[1]) - 1) * 8,
      to: (uci.charCodeAt(2) - 97) + (Number(uci[3]) - 1) * 8
    };
  }

  // Висячие фигуры игрока после его хода: соперник может взять легально, а фигура не защищена
  // или берётся более дешёвой фигурой. Возвращает список по убыванию цены.
  function hangingPieces(after, playerColor) {
    const opp = opposite(playerColor);
    const board = after.board;
    const moves = after.moves();
    const result = [];
    for (let square = 0; square < 64; square += 1) {
      const piece = board[square];
      if (!piece || colorOf(piece) !== playerColor) continue;
      const type = piece.toLowerCase();
      if (type === 'k') continue;
      const value = PIECE_VALUE[type];
      for (const move of moves) {
        const parsed = squareOf(move.uci);
        if (parsed.to !== square) continue;
        const attacker = board[parsed.from];
        if (!attacker || colorOf(attacker) !== opp) continue;
        const attackerValue = PIECE_VALUE[attacker.toLowerCase()];
        const defended = after._attacked(square, playerColor);
        if (!defended || attackerValue < value) {
          result.push({ square, piece: type, value, attacker: attacker.toLowerCase(), attackerValue });
          break;
        }
      }
    }
    return result.sort((a, b) => b.value - a.value || a.attackerValue - b.attackerValue);
  }

  // Вилка: у соперника есть ход, после которого одна его фигура бьёт сразу две фигуры игрока
  // (хотя бы одна ценнее пешки). Доска after — ход соперника.
  function forkThreat(after, playerColor) {
    const opp = opposite(playerColor);
    const legal = after.moves();
    for (const move of legal) {
      const parsed = squareOf(move.uci);
      const piece = after.board[parsed.from];
      if (!piece || colorOf(piece) !== opp) continue;
      const record = after.move(move.uci);
      if (!record) continue;
      const targets = [];
      for (let square = 0; square < 64; square += 1) {
        const target = after.board[square];
        if (!target || colorOf(target) !== playerColor) continue;
        if (square === parsed.to) continue;
        if (pieceAttacks(after.board, parsed.to, square)) targets.push(target.toLowerCase());
      }
      after.undo();
      if (targets.length >= 2) {
        const valuable = targets.filter(type => type === 'k' || PIECE_VALUE[type] >= 3).length;
        if (valuable >= 2) return { move: move.uci, targets };
      }
    }
    return null;
  }

  function bestReason(Chess, beforeFen, mySan, playerColor) {
    const after = new Chess(beforeFen);
    const record = after.move(mySan);
    if (!record) return 'лучший ход';
    const outcome = after.outcome();
    if (outcome && outcome.type === 'mate' && outcome.winner === playerColor) return 'мат!';
    if (record.captured) return 'забрал ' + (PIECE_ACC[record.captured.toLowerCase()] || 'фигуру');
    if (/^O-O/.test(record.san)) return 'рокировка';
    if (after.inCheck()) return 'шах!';
    return 'лучший ход';
  }

  // Причина для worst: взрослая формулировка reason и детская child/secret без запрещённых слов (F-6).
  function describeWorst(context) {
    const { Chess, beforeFen, mySan, playerColor, bestLine, missedMate, allowedMate, mateBest } = context;
    if (missedMate) {
      const text = 'был мат в ' + mateBest;
      return { reason: text, child: 'Тут был мат!', secret: 'Тут был мат в ' + mateBest + '!' };
    }
    if (allowedMate) {
      return { reason: 'подставился под мат', child: 'Тут враг ставил мат.', secret: 'Тут враг ставил мат.' };
    }
    const after = new Chess(beforeFen);
    const mine = after.move(mySan);
    const bestProbe = new Chess(beforeFen);
    const bestRec = bestLine && bestLine.move ? bestProbe.move(bestLine.move) : null;
    if (bestRec && bestRec.captured) {
      const bestValue = PIECE_VALUE[bestRec.captured.toLowerCase()] || 0;
      const myValue = mine && mine.captured ? (PIECE_VALUE[mine.captured.toLowerCase()] || 0) : 0;
      if (bestValue >= 3 && bestValue > myValue) {
        const attacker = PIECE_NAME[bestRec.piece.toLowerCase()] || 'фигура';
        const target = PIECE_ACC[bestRec.captured.toLowerCase()] || 'фигуру';
        return {
          reason: attacker + ' брал ' + target,
          child: capitalize(attacker) + ' мог съесть ' + target + '!',
          secret: 'Тут можно было съесть ' + target + '!'
        };
      }
    }
    if (mine) {
      const hanging = hangingPieces(after, playerColor);
      if (hanging.length) {
        const target = PIECE_ACC[hanging[0].piece] || 'фигуру';
        return {
          reason: 'зевок фигуры',
          child: 'Тут враг мог съесть ' + target + '.',
          secret: 'Тут враг мог съесть ' + target + '.'
        };
      }
      const fork = forkThreat(after, playerColor);
      if (fork) {
        return { reason: 'вилка', child: 'Тут враг ставил вилку.', secret: 'Тут враг ставил вилку.' };
      }
    }
    if (bestRec && bestProbe.inCheck() && !(after && after.inCheck())) {
      return { reason: 'шах терялся', child: 'Тут был шах!', secret: 'Тут был шах!' };
    }
    return { reason: 'зевок фигуры', child: 'Тут можно было лучше.', secret: 'Тут можно было лучше.' };
  }

  function emptyAnalysis() {
    return { best: [], worst: [], accuracy: 0, secret: null, chances: [], moves: 0 };
  }

  function makeChess(Chess, fen) {
    try { return fen ? new Chess(fen) : new Chess(); } catch (error) { return null; }
  }

  function buildAnalysis(input) {
    const options = input || {};
    const Chess = options.Chess || getChess();
    const san = Array.isArray(options.san) ? options.san.filter(move => typeof move === 'string' && move) : [];
    const playerColor = options.playerColor === 'b' ? 'b' : 'w';
    const startFen = typeof options.startFen === 'string' && options.startFen ? options.startFen : undefined;
    const byPly = new Map();
    const evals = Array.isArray(options.evals) ? options.evals : [];
    for (const entry of evals) {
      if (!entry || !isNumber(entry.ply)) continue;
      byPly.set(Math.trunc(Number(entry.ply)), entry);
    }
    const chess = makeChess(Chess, startFen);
    if (!chess) return emptyAnalysis();
    const records = [];
    for (let i = 0; i < san.length; i += 1) {
      const ply = i + 1;
      const color = chess.turn;
      const beforeFen = chess.fen();
      if (color === playerColor && byPly.has(ply)) {
        const probe = new Chess(beforeFen);
        const moveRec = probe.move(san[i]);
        const entry = byPly.get(ply);
        if (moveRec) {
          const deep = evaluateEntry(entry, moveRec.uci);
          const shallowEntry = entry && entry.shallow ? entry.shallow : null;
          const shallow = shallowEntry ? evaluateEntry(shallowEntry, moveRec.uci) : null;
          if (deep) {
            const after = new Chess(beforeFen);
            after.move(san[i]);
            const outcome = after.outcome();
            const myIsMate = !!(outcome && outcome.type === 'mate' && outcome.winner === playerColor);
            const missedMate = !myIsMate && deep.missedMate;
            const allowedMate = !myIsMate && deep.allowedMate;
            const bestMove = new Chess(beforeFen).move(deep.best.move);
            const second = deep.lines[1] ? lineP(deep.lines[1]) : null;
            const isBest = deep.myIndex === 0;
            const strength = isBest && second !== null ? Math.max(0, deep.pBest - second) : 0;
            records.push({
              ply, san: moveRec.san || san[i], uci: moveRec.uci, beforeFen,
              bestUci: bestMove ? bestMove.uci : '', bestMove: bestMove ? bestMove.san : '',
              depth: deep.depth || (isNumber(entry.depth) ? Number(entry.depth) : 0),
              pBefore: deep.pBest, pAfter: deep.pMy, pLoss: deep.pLoss,
              cpLoss: deep.cpLoss, offTop: deep.offTop, exact: !deep.offTop,
              strength, isBest,
              mateBest: deep.mateBest, mateMy: deep.mateMy,
              missedMate, allowedMate, myIsMate,
              shallow: shallow ? {
                cpLoss: shallow.cpLoss, offTop: shallow.offTop, pLoss: shallow.pLoss,
                missedMate: !myIsMate && shallow.missedMate, allowedMate: !myIsMate && shallow.allowedMate,
                depth: Number.isInteger(shallow.depth) ? shallow.depth : 0
              } : null,
              bestLine: deep.best, myLine: deep.my
            });
          }
        }
      }
      if (!chess.move(san[i])) break;
    }

    let previousP = records.length ? records[0].pBefore : 0.5;
    for (const record of records) {
      record.deltaP = record.pAfter - previousP;
      previousP = record.pAfter;
    }

    // Худшие считаем первыми: ход из worst не может попасть в «лучшие».
    const worst = [];
    const blunderPlies = new Set();
    for (const record of records) {
      if (!record.shallow) continue;
      if (!isBlunder(record) || !isBlunder(record.shallow)) continue;
      if (!(Number.isInteger(record.shallow.depth) && record.shallow.depth >= 1 && record.shallow.depth <= SHALLOW_DEPTH)) continue;
      blunderPlies.add(record.ply);
      const described = describeWorst({
        Chess, beforeFen: record.beforeFen, mySan: record.san, playerColor,
        bestLine: record.bestLine, mateBest: record.mateBest, mateMy: record.mateMy,
        missedMate: record.missedMate, allowedMate: record.allowedMate
      });
      worst.push({
        ply: record.ply,
        move: record.san,
        uci: record.uci,
        bestUci: record.bestUci, bestMove: record.bestMove, beforeFen: record.beforeFen,
        cpLoss: Math.max(record.cpLoss, record.shallow.cpLoss, WORST_MIN_CP),
        reason: described.reason,
        child: described.child,
        secret: described.secret,
        shallow: true,
        depth: record.shallow.depth
      });
    }
    worst.sort((a, b) => (b.cpLoss - a.cpLoss) || (a.ply - b.ply));
    const worstTop = worst.slice(0, WORST_LIMIT);

    // Лучшие: только реально улучшившие шансы ходы (deltaP > 0) и не зевки (не из кандидатов worst).
    const best = records
      .filter(record => record.deltaP > 0 && !blunderPlies.has(record.ply))
      .sort((a, b) => (b.deltaP - a.deltaP) || (a.ply - b.ply))
      .slice(0, BEST_LIMIT)
      .map(record => {
        const reason = bestReason(Chess, record.beforeFen, record.san, playerColor);
        return {
          ply: record.ply,
          move: record.san,
          uci: record.uci,
          bestUci: record.bestUci, bestMove: record.bestMove, beforeFen: record.beforeFen,
          deltaP: round4(record.deltaP),
          reason,
          child: reason,
          strength: round4(record.strength),
          pBefore: round4(record.pBefore),
          pAfter: round4(record.pAfter),
          exact: record.exact,
          offTop: record.offTop
        };
      });

    let accuracySum = 0;
    for (const record of records) {
      accuracySum += clamp(100 * (1 - record.pLoss), 0, 100);
    }
    const accuracy = records.length ? Math.round(accuracySum / records.length) : 0;
    const chances = records.map(record => ({ ply: record.ply, p: round4(record.pAfter) }));
    const secret = worstTop.length
      ? { ply: worstTop[0].ply, move: worstTop[0].move, uci: worstTop[0].uci, bestUci: worstTop[0].bestUci, bestMove: worstTop[0].bestMove, beforeFen: worstTop[0].beforeFen, text: worstTop[0].secret || worstTop[0].child, cpLoss: worstTop[0].cpLoss }
      : null;

    return { best, worst: worstTop, accuracy, secret, chances, moves: records.length };
  }

  function validate(result) {
    const errors = [];
    if (!result || typeof result !== 'object') return { ok: false, errors: ['Нет результата.'] };
    const isText = value => typeof value === 'string' && value.length > 0;
    for (const key of ['best', 'worst']) {
      const list = result[key];
      if (!Array.isArray(list)) { errors.push(key + ': не список.'); continue; }
      if (list.length > 3) errors.push(key + ': больше трёх.');
      const seen = new Set();
      list.forEach((entry, index) => {
        const where = key + '[' + index + ']';
        if (!entry || typeof entry !== 'object') { errors.push(where + ': не запись.'); return; }
        if (!Number.isInteger(entry.ply) || entry.ply < 1) errors.push(where + '.ply.');
        else if (seen.has(entry.ply)) errors.push(where + '.ply повторяется.');
        else seen.add(entry.ply);
        if (!isText(entry.move)) errors.push(where + '.move.');
        if (!isText(entry.reason)) errors.push(where + '.reason.');
        if (!isText(entry.child)) errors.push(where + '.child.');
        else if (FORBIDDEN_CHILD.test(entry.child)) errors.push(where + '.child: запрещённое слово.');
        if (key === 'best') {
          if (!isNumber(entry.deltaP)) errors.push(where + '.deltaP.');
          if (isText(entry.reason) && FORBIDDEN_CHILD.test(entry.reason)) errors.push(where + '.reason: запрещённое слово.');
        } else {
          if (!isNumber(entry.cpLoss) || entry.cpLoss < WORST_MIN_CP) errors.push(where + '.cpLoss.');
          if (entry.shallow !== true) errors.push(where + '.shallow: нет проверки глубины ≤ 3.');
          if (!Number.isInteger(entry.depth) || entry.depth < 1 || entry.depth > SHALLOW_DEPTH) errors.push(where + '.depth: нужна глубина 1…3.');
          if (!isText(entry.secret)) errors.push(where + '.secret.');
          else if (FORBIDDEN_CHILD.test(entry.secret)) errors.push(where + '.secret: запрещённое слово.');
        }
      });
    }
    if (!Number.isInteger(result.accuracy) || result.accuracy < 0 || result.accuracy > 100) errors.push('accuracy.');
    if (!('secret' in result)) errors.push('secret: нет поля.');
    else if (result.secret !== null) {
      const secret = result.secret;
      if (!secret || typeof secret !== 'object' || Array.isArray(secret)) errors.push('secret.');
      else {
        if (!Number.isInteger(secret.ply) || secret.ply < 1) errors.push('secret.ply.');
        if (!isText(secret.move)) errors.push('secret.move.');
        if (!isText(secret.text)) errors.push('secret.text.');
        else if (FORBIDDEN_CHILD.test(secret.text)) errors.push('secret.text: запрещённое слово.');
        if (!isNumber(secret.cpLoss)) errors.push('secret.cpLoss.');
      }
    }
    if (!Array.isArray(result.chances)) errors.push('chances: не список.');
    else result.chances.forEach((chance, index) => {
      if (!chance || typeof chance !== 'object' || !Number.isInteger(chance.ply) || chance.ply < 1 ||
        !isNumber(chance.p) || chance.p < 0 || chance.p > 1) errors.push('chances[' + index + '].');
    });
    if (!Number.isInteger(result.moves) || result.moves < 0) errors.push('moves.');
    return { ok: errors.length === 0, errors };
  }

  // Равный размен (ТЗ §9.2): серия взятий в окне 3 полуходов с |изменением баланса| < 1 пешки.
  function equalExchange(facts, playerColor, window = EXCHANGE_WINDOW) {
    const list = Array.isArray(facts) ? facts : [];
    const empty = { equal: false, delta: 0, captures: 0, fromPly: 0, toPly: 0 };
    if (!list.length) return empty;
    const end = list.length - 1;
    if (!list[end] || !list[end].captured) return empty;
    const size = Math.max(1, Math.trunc(Number(window) || EXCHANGE_WINDOW));
    const start = Math.max(0, end - size + 1);
    const side = playerColor === 'b' ? 'b' : 'w';
    let captures = 0, mine = 0, theirs = 0, delta = 0, fromPly = 0, toPly = 0;
    for (let i = start; i <= end; i += 1) {
      const fact = list[i];
      if (!fact || !fact.captured) continue;
      const value = PIECE_VALUE[String(fact.captured).toLowerCase()] || 0;
      if (fact.color === side) { mine += 1; delta += value; }
      else { theirs += 1; delta -= value; }
      captures += 1;
      if (!fromPly) fromPly = i + 1;
      toPly = i + 1;
    }
    return {
      equal: captures >= 2 && mine > 0 && theirs > 0 && Math.abs(delta) < 1,
      delta, captures, fromPly, toPly
    };
  }

  function linesOf(answer) {
    if (!answer || answer.source === 'fallback') return [];
    if (Array.isArray(answer.lines) && answer.lines.length) {
      return answer.lines
        .filter(line => line && typeof line.move === 'string' && line.move)
        .slice()
        .sort((a, b) => (Number(a.index) || 1) - (Number(b.index) || 1))
        .slice(0, 3)
        .map(line => ({
          move: line.move,
          cp: isNumber(line.cp) ? Number(line.cp) : null,
          mate: isMateScore(line.mate) ? Number(line.mate) : null
        }));
    }
    if (typeof answer.move === 'string' && answer.move) {
      return [{ move: answer.move, cp: isNumber(answer.cp) ? Number(answer.cp) : null, mate: isMateScore(answer.mate) ? Number(answer.mate) : null }];
    }
    return [];
  }

  async function run(options) {
    const opts = options || {};
    const Chess = opts.Chess || getChess();
    const ask = typeof opts.ask === 'function'
      ? opts.ask
      : (opts.engine && typeof opts.engine.go === 'function'
        ? (fen, params) => opts.engine.go(fen, Object.assign({ analysis: true, tier: 5 }, params))
        : null);
    if (!ask) throw new Error('Нет движка для разбора.');
    const san = Array.isArray(opts.san) ? opts.san.filter(move => typeof move === 'string' && move) : [];
    const playerColor = opts.playerColor === 'b' ? 'b' : 'w';
    const startFen = typeof opts.startFen === 'string' && opts.startFen ? opts.startFen : undefined;
    const depth = isNumber(opts.depth) ? clamp(Math.trunc(Number(opts.depth)), 1, 20) : 12;
    const limit = isNumber(opts.limit) ? clamp(Math.trunc(Number(opts.limit)), 150, 250) : 200;
    const shallowLimit = 100;
    const cancelled = () => !!((opts.signal && opts.signal.aborted) || (typeof opts.isCancelled === 'function' && opts.isCancelled()));

    const chess = makeChess(Chess, startFen);
    if (!chess) {
      const empty = emptyAnalysis();
      empty.elapsedMs = 0;
      return empty;
    }
    const jobs = [];
    for (let i = 0; i < san.length; i += 1) {
      if (chess.turn === playerColor) jobs.push({ ply: i + 1, fen: chess.fen(), legalMoves: chess.moves().map(move => move.uci) });
      if (!chess.move(san[i])) break;
    }
    const startedAt = Date.now();
    const evals = [];
    for (let k = 0; k < jobs.length; k += 1) {
      if (cancelled()) return null;
      const job = jobs[k];
      const base = { multipv: 3, analysis: true, legalMoves: job.legalMoves, signal: opts.signal };
      let deep = null;
      try {
        deep = await ask(job.fen, Object.assign({}, base, { depth, limit, shallow: false }));
      } catch (error) {
        if (cancelled() || (error && error.name === 'AbortError')) return null;
        deep = null;
      }
      if (cancelled()) return null;
      let shallow = null;
      const deepLines = deep ? linesOf(deep) : [];
      if (deepLines.length) {
        try {
          shallow = await ask(job.fen, Object.assign({}, base, { depth: SHALLOW_DEPTH, limit: shallowLimit, shallow: true }));
        } catch (error) {
          if (cancelled() || (error && error.name === 'AbortError')) return null;
          shallow = null;
        }
        if (cancelled()) return null;
      }
      if (deepLines.length) {
        const shallowLines = shallow ? linesOf(shallow) : [];
        const rawShallowDepth = shallow && Number.isInteger(shallow.depth) ? shallow.depth : 0;
        const shallowDepth = shallowLines.length && rawShallowDepth >= 1 && rawShallowDepth <= SHALLOW_DEPTH ? rawShallowDepth : 0;
        evals.push({
          ply: job.ply,
          depth: Number(deep.depth) || depth,
          lines: deepLines,
          shallow: shallowLines.length && shallowDepth > 0 ? { depth: shallowDepth, lines: shallowLines } : undefined
        });
      }
      if (typeof opts.onProgress === 'function') opts.onProgress(k + 1, jobs.length);
    }
    if (cancelled()) return null;
    if (jobs.length && !evals.length) throw new Error('Движок не оценил ходы.');
    const result = buildAnalysis({ Chess, san, playerColor, startFen, evals });
    result.elapsedMs = Date.now() - startedAt;
    return result;
  }

  const Analysis = Object.freeze({
    MATE_CP, WORST_MIN_CP, WORST_LIMIT, BEST_LIMIT, SHALLOW_DEPTH, EXCHANGE_WINDOW, FORBIDDEN_CHILD,
    PIECE_VALUE, winProbability, scoreCp, lineP,
    pieceAttacks, hangingPieces, forkThreat,
    buildAnalysis, validate, equalExchange, run
  });
  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Analysis = Analysis;
  if (typeof module !== 'undefined') module.exports = Analysis;
})(globalThis);
