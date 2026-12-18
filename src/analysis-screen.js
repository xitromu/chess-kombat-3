(function(root) {
  'use strict';
  // Экран «Разбор» — работа 4F-2 (docs/briefs/4f.md часть 2 §1–3, docs/TZ.md §7, §12 C-1…C-3, F-6).
  // Детский слой по умолчанию: «Твои три самых красивых хода» + сундук-секрет (secret.text).
  // Взрослый слой — только при разблокированном замке (src/lock.js): топ-3 худших с ценой потери,
  // точность %, двухцветная шкала шансов без чисел, кнопка PGN. Без замка — заглушка «Держи замок».
  // Данные даёт ChessKombat.Analysis (src/analysis.js — модуль не меняем): run(...) и validate(...).
  // Экран только читает запись журнала: profile, награды, монеты и партию не трогает (C-3),
  // «Пропустить»/отмена прерывают расчёт и возвращают назад через opts.back (= screens.back()).

  const DEPTH = 12;           // ТЗ §7 п.1: multipv 3, глубина 12
  const WEAK_DEPTH = 10;      // слабое устройство: вторая попытка на меньшей глубине
  const LIMIT_MS = 200;       // лимит на позицию (Analysis.run зажимает его в 150…250)
  const CARD_MAX = 3;         // топ-3 лучших и топ-3 худших
  const MATE_CP_TEXT = 5000;  // выше — это мат: вместо числа показываем «был мат»
  const PLY_MAX = 600;        // тот же потолок полуходов, что у промотки (src/replay.js)
  const BAR_MAX = 120;        // столько долев шкалы шансов рисуем максимум
  const CANCEL = 'cancel';    // внутренний ответ «прогон забыт»

  const STATE = Object.freeze({ idle: 'idle', running: 'running', ready: 'ready', error: 'error' });
  const CANCELLED = 'cancelled';   // ответ start()/retry(), когда прогон прервали
  const IDLE_LIMIT = 24;

  // Подписи экрана. Видимые меттки короче 4 слов (ТЗ F-8); длинные фразы — только в aria-label
  // и в текстах, пришедших из данных разбора (reason/secret.text).
  const TEXT = Object.freeze({
    title: 'Разбор партии',
    back: 'Назад',
    skip: 'Пропустить',
    retry: 'Заново',
    kidTitle: 'Твои три самых красивых хода',
    kidEmpty: 'Ходов пока нет',
    kidHint: 'Попробуем ещё!',
    cardGo: 'Смотреть',
    secretTitle: 'Сундук',
    secretSoft: 'Тут можно лучше',
    adultTitle: 'Разбор для взрослых',
    locked: 'Держи замок',
    accuracy: 'Точность',
    worstTitle: 'Худшие ходы',
    worstEmpty: 'Тяжёлых ходов нет',
    headNum: '№',
    headMove: 'Ход',
    headLoss: 'Цена',
    headReason: 'За что',
    mate: 'был мат',
    running: 'Считаю ходы',
    waiting: 'Сейчас разберём',
    failed: 'Разбор не вышел',
    tryHint: 'Попробовать?',
    noMoves: 'Ходов нет',
    pgn: 'PGN',
    replayGo: 'Промотка',
    moves: 'Ходов',
    bestAria: 'Красивый ход',
    worstAria: 'Худший ход',
    lossAria: 'потеря',
    secretAria: 'Сундук с секретом',
    barAria: 'Шансы',
    dash: '—'
  });

  // Аудит детского слоя (ТЗ F-6). Ориентир — FORBIDDEN_CHILD из src/analysis.js (/ошиб|зев|неточн/i),
  // но список полнее: все найденные формы + словоформы, которые могут приехать в record.analysis.
  const FORBIDDEN = Object.freeze([
    'ошиб', 'ошибка', 'ошибки', 'ошибку', 'ошибок', 'ошибочн', 'ошибся', 'ошиблась', 'ошибиться', 'ошибёт',
    'зев', 'зевок', 'зевка', 'зевки', 'зевков', 'зевком', 'зевку', 'зевнул', 'зевнула', 'зевнуть', 'зевает',
    'зёв', 'зёвка',
    'неточн', 'неточность', 'неточности', 'неточност', 'неточное',
    'упущен', 'упущено', 'упущенный', 'промах', 'промаха', 'промахи', 'зря', 'сорван', 'слабый ход', 'плохой ход'
  ]);

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function toColor(value) { return value === 'b' ? 'b' : 'w'; }

  function toInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

  // Полуход: только целое ≥ 1; 0/дробное/мусор → 0 («нет полухода»), без зажима к единице.
  function plyOf(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 1) return 0;
    return Math.min(PLY_MAX, Math.trunc(number));
  }

  // Текст в разметку: строка, не длиннее разумного, без перевода строк.
  function toText(value, max) {
    if (typeof value !== 'string') return '';
    const text = value.replace(/\s+/g, ' ').trim();
    const limit = Number.isFinite(Number(max)) && Number(max) > 0 ? Number(max) : IDLE_LIMIT;
    return text.length > limit ? text.slice(0, limit) : text;
  }

  // record.san — строка «e4 e5 …» (src/progress.js) или массив SAN.
  function sanList(record) {
    const source = isPlain(record) ? record.san : record;
    if (Array.isArray(source)) return source.filter(san => typeof san === 'string' && san).slice(0, PLY_MAX);
    return String(source === undefined || source === null ? '' : source)
      .trim().split(/\s+/).filter(san => san && /[a-hO]/.test(san)).slice(0, PLY_MAX);
  }

  // --- аудит запрещённых слов (F-6) ---

  function findForbidden(text, list) {
    const source = String(text === undefined || text === null ? '' : text).toLowerCase();
    const words = Array.isArray(list) ? list : FORBIDDEN;
    const found = [];
    for (const word of words) {
      const needle = String(word || '').toLowerCase();
      if (!needle || needle.length < 3) continue;
      if (source.indexOf(needle) !== -1 && found.indexOf(needle) === -1) found.push(needle);
    }
    return found;
  }

  function hasForbidden(text, list) { return findForbidden(text, list).length > 0; }

  function decodeEntities(text) {
    return String(text || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }

  // Видимый текст из HTML: теги и style убираем, но aria-label оставляем — его читает экранная лупа.
  function stripTags(html) {
    const source = String(html === undefined || html === null ? '' : html);
    const labels = [];
    const body = source.replace(/aria-label="([^"]*)"/g, (match, value) => {
      labels.push(decodeEntities(value));
      return '';
    }).replace(/<[^>]*>/g, ' ');
    const text = decodeEntities(body).replace(/\s+/g, ' ').trim();
    const aria = labels.join(' ').replace(/\s+/g, ' ').trim();
    return aria ? text + ' ' + aria : text;
  }

  // Детская подпись: если в данных приехало запрещённое слово — заменяем мягкой формулировкой.
  // Теги из текста вычищаем заранее: подпись идёт и в aria-label, и в текст карточки.
  function childSafe(value, fallback) {
    const flat = toText(value, 80).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!flat || hasForbidden(flat)) return fallback || TEXT.secretSoft;
    return flat;
  }

  // --- данные → строки рендера (чистые функции, их проверяет tests/screens/analysis.test.js) ---

  // Приводит результат разбора (или record.analysis из журнала) к одному виду.
  // Ничего не выдумывает: мусор отсеиваем, поля оставляем как есть — их проверяет Analysis.validate.
  function normalize(raw) {
    if (!isPlain(raw)) return null;
    const list = value => (Array.isArray(value) ? value.filter(isPlain) : []);
    const best = list(raw.best);
    const worst = list(raw.worst);
    const chances = list(raw.chances).filter(entry => plyOf(entry.ply) > 0);
    const out = {
      best: best, worst: worst, chances: chances,
      accuracy: toInt(raw.accuracy, 0, 100, 0),
      secret: isPlain(raw.secret) ? raw.secret : null,
      moves: toInt(raw.moves, 0, Number.MAX_SAFE_INTEGER, best.length + worst.length)
    };
    return out;
  }

  // Детские карточки: до трёх «красивых ходов» из best, порядок как в данных (уже отсортирован).
  function kidCards(analysis, options) {
    const opts = options || {};
    const limit = toInt(opts.limit, 1, CARD_MAX, CARD_MAX);
    const source = normalize(analysis);
    if (!source) return [];
    const out = [];
    for (const entry of source.best) {
      const ply = plyOf(entry.ply);
      if (!ply) continue;
      const move = toText(entry.move, 12) || TEXT.dash;
      const reason = childSafe(entry.child || entry.reason, TEXT.secretSoft);
      out.push({
        order: out.length + 1, ply: ply, move: move, reason: reason,
        deltaP: Number.isFinite(Number(entry.deltaP)) ? Number(entry.deltaP) : 0,
        aria: TEXT.bestAria + ' ' + ply + ': ' + move + ' — ' + phrase(reason)
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  // Текст фразы без висячего знака препинания — для склейки в aria-label.
  function phrase(value) {
    return String(value === undefined || value === null ? '' : value).replace(/[.,!?;:]+$/, '').trim();
  }

  // Детская карточка «красивого хода».
  function cardHtml(card, icon) {
    const draw = typeof icon === 'function' ? icon : () => '';
    return '<button class="analysis-card" type="button" data-ply="' + card.ply + '" aria-label="' +
      escape(card.aria) + '">' + draw('i-star') +
      '<span class="analysis-move">' + escape(card.move) + '</span>' +
      '<span class="analysis-reason">' + escape(card.reason) + '</span>' +
      '<span class="analysis-num">' + card.ply + '</span>' +
      '<span class="analysis-go">' + escape(TEXT.cardGo) + '</span></button>';
  }

  // «Секрет» — сундук с самым дорогим упущенным шансом (secret.text), детская формулировка.
  function secretCard(analysis) {
    const source = normalize(analysis);
    const secret = source && source.secret;
    if (!isPlain(secret)) return null;
    const ply = plyOf(secret.ply);
    if (!ply) return null;
    const move = toText(secret.move, 12) || TEXT.dash;
    const text = childSafe(secret.text || secret.child || secret.secret, TEXT.secretSoft);
    return {
      ply: ply, move: move, text: text,
      cpLoss: Number.isFinite(Number(secret.cpLoss)) ? Number(secret.cpLoss) : 0,
      aria: TEXT.secretAria + ' ' + ply + ': ' + move + ' — ' + phrase(text)
    };
  }

  // Цена потери: матовые значения (cpLoss > 5000) числом не показываем (docs/handoff/4a.md).
  function cpText(cpLoss) {
    if (cpLoss === null || cpLoss === undefined || cpLoss === '') return TEXT.dash;
    const value = Number(cpLoss);
    if (!Number.isFinite(value)) return TEXT.dash;
    if (value > MATE_CP_TEXT) return TEXT.mate;
    return String(Math.round(value));
  }

  // Взрослые строки худших: move, цена потери, причина (взрослая формулировка — вне детского аудита).
  function worstRows(analysis, options) {
    const opts = options || {};
    const limit = toInt(opts.limit, 1, CARD_MAX, CARD_MAX);
    const source = normalize(analysis);
    if (!source) return [];
    const out = [];
    for (const entry of source.worst) {
      const ply = plyOf(entry.ply);
      if (!ply) continue;
      const move = toText(entry.move, 12) || TEXT.dash;
      const reason = toText(entry.reason || entry.child, 60) || TEXT.dash;
      const mate = Number(entry.cpLoss) > MATE_CP_TEXT;
      out.push({
        order: out.length + 1, ply: ply, move: move, reason: reason, mate: mate,
        cpLoss: Number.isFinite(Number(entry.cpLoss)) ? Number(entry.cpLoss) : 0,
        cp: cpText(entry.cpLoss),
        aria: TEXT.worstAria + ' ' + ply + ': ' + move + ' — ' +
          (mate ? TEXT.mate : phrase(reason) + ', ' + TEXT.lossAria + ' ' + cpText(entry.cpLoss))
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  function accuracyText(accuracy) {
    return TEXT.accuracy + ' ' + toInt(accuracy, 0, 100, 0) + '%';
  }

  // Равномерная прореживающая выборка: форма шкалы сохраняется, узлов не больше лимита.
  function sampleList(list, max) {
    const items = Array.isArray(list) ? list : [];
    const limit = toInt(max, 1, 512, BAR_MAX);
    if (items.length <= limit) return items.slice();
    if (limit === 1) return [items[items.length - 1]];
    const out = [];
    for (let i = 0; i < limit; i += 1) {
      const index = Math.round(i * (items.length - 1) / (limit - 1));
      if (out.length === 0 || out[out.length - 1] !== items[index]) out.push(items[index]);
    }
    return out;
  }

  // Двухцветная шкала шансов: доля белых = p, доля чёрных = 1 − p. Чисел на экране нет (ТЗ §7 п.3).
  function barSegments(chances, options) {
    const opts = options || {};
    const list = (Array.isArray(chances) ? chances : []).filter(isPlain).map(entry => {
      const ply = plyOf(entry.ply);
      const value = Number(entry.p);
      const p = Number.isFinite(value) ? clamp(value, 0, 1) : 0.5;
      const pct = Math.round(p * 100);
      return { ply: ply, p: p, white: pct, black: 100 - pct };
    }).filter(seg => seg.ply > 0);
    return sampleList(list, opts.limit);
  }

  function escape(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  class AnalysisScreen {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc || root.document || null;
      this.C = opts.C || root.ChessKombat || {};
      this.events = opts.events || null;
      this.store = opts.store || null;
      this.getProfile = typeof opts.getProfile === 'function' ? opts.getProfile
        : () => (opts.store && opts.store.profile) || {};
      this.icon = typeof opts.icon === 'function' ? opts.icon : () => '';
      this.timers = opts.timers || root;
      this.lock = opts.lock || null;          // ChessKombat.Lock — взрослый слой
      this.onBack = typeof opts.back === 'function' ? opts.back : null;
      this.engineProvider = typeof opts.engineProvider === 'function' ? opts.engineProvider : null;
      // analysisRunner — точка подмены для тестов: async ({san, playerColor, depth, limit,
      // onProgress, isCancelled, signal, record}) → результат разбора | null (отмена).
      this.analysisRunner = typeof opts.analysisRunner === 'function' ? opts.analysisRunner : null;
      this.depth = toInt(opts.depth, 1, 20, DEPTH);
      this.weakDepth = toInt(opts.weakDepth, 1, 20, WEAK_DEPTH);
      this.limitMs = toInt(opts.limit, 150, 250, LIMIT_MS);
      this.barLimit = toInt(opts.barLimit, 1, 512, BAR_MAX);

      this.active = false;
      this.record = null;
      this.san = [];
      this.analysis = null;
      this.state = STATE.idle;
      this.error = '';
      this.retryable = false;
      this.progress = { done: 0, total: 0 };
      this.usedDepth = 0;
      this.focused = 0;
      this.token = 0;
      this.controller = null;
      this.pending = null;

      const find = id => (this.doc && typeof this.doc.getElementById === 'function' ? this.doc.getElementById(id) : null);
      this.el = {
        head: find('analysis-head'), title: find('analysis-title'), count: find('analysis-count'),
        back: find('analysis-back'), status: find('analysis-status'), skip: find('analysis-skip'),
        retry: find('analysis-retry'), kid: find('analysis-kid'), secret: find('analysis-secret'),
        denied: find('analysis-denied'), adult: find('analysis-adult'), bar: find('analysis-bar'),
        worst: find('analysis-worst'), accuracy: find('analysis-accuracy'),
        pgn: find('analysis-pgn'), open: find('analysis-open')
      };
      this.wire();
      if (this.events && typeof this.events.on === 'function') {
        this.events.on('screenChanged', info => this.onScreen(info));
        this.events.on('profileChanged', () => { if (this.active) this.render(); });
        this.events.on('unlocked', () => { if (this.active) this.render(); });
        this.events.on('locked', () => { if (this.active) this.render(); });
      }
    }

    // --- разметка ---

    wire() {
      const click = (node, fn) => {
        if (node && typeof node.addEventListener === 'function') node.addEventListener('click', fn);
      };
      click(this.el.back, () => this.back());
      click(this.el.skip, () => this.skip());
      click(this.el.retry, () => this.retry());
      click(this.el.pgn, () => this.askPgn());
      click(this.el.open, () => this.goPly(this.focused || this.firstPly()));
      const tap = event => this.onCardTap(event);
      if (this.el.kid && typeof this.el.kid.addEventListener === 'function') {
        this.el.kid.addEventListener('click', tap);
      }
      if (this.el.secret && typeof this.el.secret.addEventListener === 'function') {
        this.el.secret.addEventListener('click', tap);
      }
      if (this.el.worst && typeof this.el.worst.addEventListener === 'function') {
        this.el.worst.addEventListener('click', tap);
      }
    }

    onScreen(info) {
      const name = info && info.name;
      this.active = name === 'analysis';
      if (!this.active) this.cancel();
      else this.render();
      return this.active;
    }

    show() { this.active = true; this.render(); return this; }
    hide() { this.active = false; this.cancel(); return this; }
    close() { return this.hide(); }

    back() {
      this.close();
      if (this.onBack) { try { this.onBack(); } catch (error) { /* возврат делает приложение */ } }
      if (this.events) this.events.emit('analysisBack', {});
    }

    // «Пропустить» (ТЗ C-3): прерывает расчёт и уходит назад; награды не тронуты.
    skip() {
      this.cancel();
      this.back();
      return this;
    }

    // --- данные ---

    id() { return this.record && this.record.id !== undefined && this.record.id !== null ? String(this.record.id) : ''; }

    playerColor() { return toColor(this.record ? this.record.playerColor : 'w'); }

    // Открыть запись журнала (или { san, playerColor, … }) и, если разбора нет — посчитать.
    open(record, options) {
      const opts = options || {};
      this.active = true;
      this.setRecord(record);
      if (this.state !== STATE.ready && opts.run !== false) this.pending = this.start();
      else this.render();
      return this;
    }

    setRecord(record) {
      const source = typeof record === 'string' || Array.isArray(record) ? { san: record } : record;
      this.cancel();
      this.record = isPlain(source) ? source : null;
      this.san = sanList(this.record);
      this.error = '';
      this.retryable = false;
      this.progress = { done: 0, total: 0 };
      this.usedDepth = 0;
      const stored = normalize(this.record ? this.record.analysis : null);
      // Сохранённый разбор («лучшая против босса» партия, 4F-2 §4) показываем без пересчёта.
      if (stored && this.ok(stored)) {
        this.analysis = stored;
        this.state = STATE.ready;
      } else {
        this.analysis = null;
        this.state = STATE.idle;
      }
      this.focused = this.firstPly();
      if (this.active) this.render();
      return this;
    }

    firstPly() {
      const cards = kidCards(this.analysis);
      if (cards.length) return cards[0].ply;
      const secret = secretCard(this.analysis);
      if (secret) return secret.ply;
      const rows = worstRows(this.analysis);
      return rows.length ? rows[0].ply : 0;
    }

    // --- расчёт ---

    module() {
      const C = this.C || root.ChessKombat || {};
      return C.Analysis || (root.ChessKombat && root.ChessKombat.Analysis) || null;
    }

    engine() {
      if (this.engineProvider) {
        try { return this.engineProvider() || null; } catch (error) { return null; }
      }
      const C = this.C || root.ChessKombat || {};
      const app = C.app || (root.ChessKombat && root.ChessKombat.app);
      if (app && app.engine) return app.engine;
      return C.engine || null;
    }

    // Глубина 12, при сбое — 10 (слабое устройство). Дубликаты не множим.
    ladder() {
      const out = [];
      for (const depth of [this.depth, this.weakDepth]) {
        if (depth > 0 && out.indexOf(depth) === -1) out.push(depth);
      }
      return out.length ? out : [DEPTH];
    }

    start() {
      if (this.state === STATE.running && this.pending) return this.pending;
      this.pending = this.runAll();
      return this.pending;
    }

    // Повтор после «Разбор не вышел» — с полной глубины.
    retry() {
      this.state = STATE.idle;
      this.error = '';
      this.retryable = false;
      if (this.active) this.render();
      this.pending = this.runAll();
      return this.pending;
    }

    async runAll() {
      if (!this.san.length) { this.fail(TEXT.noMoves, false); return this.state; }
      const session = this.newRun();
      this.state = STATE.running;
      this.error = '';
      this.retryable = false;
      this.progress = { done: 0, total: 0 };
      if (this.active) this.render();
      for (const depth of this.ladder()) {
        if (session.token !== this.token) return CANCELLED;
        const result = await this.attempt(session, depth);
        if (result === CANCEL || session.token !== this.token) return CANCELLED;
        if (result) {
          this.analysis = result;
          this.usedDepth = depth;
          this.state = STATE.ready;
          this.focused = this.firstPly();
          if (this.active) this.render();
          return STATE.ready;
        }
      }
      this.fail(TEXT.failed, true);
      return this.state;
    }

    newRun() {
      this.token += 1;
      if (this.controller) { try { this.controller.abort(); } catch (error) { /* уже снят */ } }
      const Factory = typeof root.AbortController === 'function' ? root.AbortController : null;
      this.controller = Factory ? new Factory() : null;
      return { token: this.token, signal: this.controller ? this.controller.signal : null };
    }

    // Прерывает расчёт. Экран не закрывает — это делает skip()/back().
    cancel() {
      this.token += 1;
      if (this.controller) {
        try { this.controller.abort(); } catch (error) { /* нет abort — обойдёмся token */ }
        this.controller = null;
      }
      if (this.state === STATE.running) this.state = this.analysis ? STATE.ready : STATE.idle;
      return this;
    }

    cancelled(session) { return !session || session.token !== this.token; }

    async attempt(session, depth) {
      const params = {
        san: this.san.slice(), playerColor: this.playerColor(), record: this.record, id: this.id(),
        depth: depth, limit: this.limitMs, signal: session.signal,
        startFen: this.record && typeof this.record.startFen === 'string' ? this.record.startFen : undefined,
        onProgress: (done, total) => this.report(session, done, total),
        isCancelled: () => this.cancelled(session)
      };
      let raw = null;
      try {
        raw = this.analysisRunner ? await this.analysisRunner(params) : await this.defaultRun(params);
      } catch (error) {
        if (this.cancelled(session)) return CANCEL;
        this.lastError = error && error.message ? String(error.message) : TEXT.failed;
        return null;
      }
      if (this.cancelled(session)) return CANCEL;
      if (raw === null || raw === undefined) {
        // runner вернул null: отмена (AbortError внутри) или пустой ответ движка.
        this.lastError = TEXT.failed;
        return null;
      }
      const ready = normalize(raw);
      if (!ready || !this.ok(ready)) {
        this.lastError = TEXT.failed;
        return null;
      }
      return ready;
    }

    defaultRun(params) {
      const Analysis = this.module();
      if (!Analysis || typeof Analysis.run !== 'function') {
        return Promise.reject(new Error('Нет модуля разбора.'));
      }
      const engine = this.engine();
      if (!engine) return Promise.reject(new Error(TEXT.failed));
      return Analysis.run({
        Chess: this.C && this.C.Chess ? this.C.Chess : undefined,
        engine: engine, san: params.san, playerColor: params.playerColor, startFen: params.startFen,
        depth: params.depth, limit: params.limit, onProgress: params.onProgress,
        signal: params.signal, isCancelled: params.isCancelled
      });
    }

    // Валидатор из src/analysis.js; без него доверяем данным (экран не должен падать).
    ok(result) {
      const Analysis = this.module();
      if (Analysis && typeof Analysis.validate === 'function') {
        const check = Analysis.validate(result);
        return !!check && check.ok === true;
      }
      return true;
    }

    report(session, done, total) {
      if (this.cancelled(session) || this.state !== STATE.running) return false;
      this.progress = {
        done: toInt(done, 0, PLY_MAX, 0),
        total: toInt(total, 0, PLY_MAX, this.progress.total)
      };
      this.paintStatus();
      this.paintCount();
      return true;
    }

    fail(message, retryable) {
      this.state = STATE.error;
      this.error = toText(message || TEXT.failed, 60);
      this.retryable = !!retryable;
      this.analysis = null;
      this.focused = 0;
      if (this.active) this.render();
      return this.state;
    }

    // --- события наружу (проводкой занимается интегратор) ---

    goPly(ply) {
      const value = plyOf(ply);
      if (!value) return false;
      this.focused = value;
      if (this.events) this.events.emit('analysisReplay', { ply: value, id: this.id() });
      return true;
    }

    askPgn() {
      if (this.events) this.events.emit('analysisPgn', { id: this.id() });
      return true;
    }

    onCardTap(event) {
      const target = event && event.target;
      const node = target && typeof target.closest === 'function' ? target.closest('[data-ply]') : null;
      if (!node || !node.dataset) return false;
      return this.goPly(node.dataset.ply);
    }

    // --- слои ---

    // Взрослый слой только с разблокированным замком; без lock-объекта экран открыт (как в 4F-1).
    adultAllowed() {
      const lock = this.lock || (this.C && this.C.Lock) || null;
      if (!lock || typeof lock.isUnlocked !== 'function') return true;
      return !!lock.isUnlocked();
    }

    escape(value) { return escape(value); }

    // --- строки ---

    statusText() {
      if (this.state === STATE.running) {
        const total = this.progress.total || this.san.length;
        const done = this.progress.done;
        return done > 0 && total > 0
          ? TEXT.running + ' ' + done + '/' + total
          : TEXT.running;
      }
      if (this.state === STATE.error) {
        return this.retryable ? this.error + '. ' + TEXT.tryHint : this.error + '.';
      }
      if (this.state === STATE.ready) return '';
      return this.san.length ? TEXT.waiting : '';
    }

    countText() {
      return this.san.length ? TEXT.moves + ' ' + this.san.length : '';
    }

    kidHtml(cards) {
      if (this.state !== STATE.ready) return '';
      if (!cards.length) {
        return '<p class="analysis-soft">' + escape(TEXT.kidEmpty) + '</p>' +
          '<p class="analysis-soft-hint">' + escape(TEXT.kidHint) + '</p>';
      }
      let out = '<h3 class="analysis-kid-title">' + escape(TEXT.kidTitle) + '</h3><div class="analysis-cards">';
      for (const card of cards) out += cardHtml(card, this.icon);
      return out + '</div>';
    }

    secretHtml(secret) {
      if (this.state !== STATE.ready || !secret) return '';
      return '<h3 class="analysis-secret-title">' + this.icon('i-bag') + escape(TEXT.secretTitle) + '</h3>' +
        '<p class="analysis-secret-text">' + escape(secret.text) + '</p>' +
        '<button class="btn tiny" type="button" data-ply="' + secret.ply + '" aria-label="' +
        escape(secret.aria) + '">' + escape(TEXT.cardGo) + '</button>';
    }

    barHtml(segments) {
      return segments.map(seg => '<span class="analysis-seg" style="--p:' + seg.white + '%">' +
        '<i class="analysis-seg-w"></i><i class="analysis-seg-b"></i></span>').join('');
    }

    worstHtml(rows) {
      if (!rows.length) return '<h3 class="analysis-adult-title">' + escape(TEXT.worstTitle) + '</h3>' +
        '<p class="analysis-soft">' + escape(TEXT.worstEmpty) + '</p>';
      const cell = value => '<td>' + escape(value === '' || value === undefined ? TEXT.dash : value) + '</td>';
      const head = [TEXT.headNum, TEXT.headMove, TEXT.headLoss, TEXT.headReason]
        .map(title => '<th scope="col">' + title + '</th>').join('');
      const body = rows.map(row => '<tr class="analysis-worst-row" aria-label="' + escape(row.aria) + '">' +
        cell(row.order) + cell(row.move) + cell(row.cp) + cell(row.reason) +
        '<td><button class="btn round tiny" type="button" data-ply="' + row.ply + '" aria-label="' +
        escape(TEXT.worstAria + ' ' + row.ply + ' — ' + TEXT.replayGo) + '">' +
        this.icon('i-replay') + '</button></td></tr>').join('');
      return '<h3 class="analysis-adult-title">' + escape(TEXT.worstTitle) + '</h3>' +
        '<table class="analysis-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
    }

    // --- рисование ---

    paintStatus() {
      if (!this.el.status) return this;
      this.el.status.textContent = this.statusText();
      return this;
    }

    paintCount() {
      if (!this.el.count) return this;
      const text = this.countText();
      this.el.count.textContent = text;
      if (this.el.count.setAttribute) this.el.count.setAttribute('aria-label', text || TEXT.moves);
      return this;
    }

    render() {
      if (this.el.title && 'textContent' in this.el.title) {
        const title = this.record && toText(this.record.title, 40);
        this.el.title.textContent = title || TEXT.title;
      }
      this.paintCount();
      this.paintStatus();
      const cards = kidCards(this.analysis);
      const secret = secretCard(this.analysis);
      const allowed = this.adultAllowed();
      // Взрослые списки рисуем только на готовом разборе: до «ready» показывать нечего.
      const shown = allowed && this.state === STATE.ready;
      const rows = shown ? worstRows(this.analysis) : [];
      const segments = shown ? barSegments(this.analysis ? this.analysis.chances : [], { limit: this.barLimit }) : [];
      if (this.el.kid) this.el.kid.innerHTML = this.kidHtml(cards);
      if (this.el.secret) this.el.secret.innerHTML = this.secretHtml(secret);
      if (this.el.denied) {
        this.el.denied.hidden = allowed;
        if (!allowed && 'textContent' in this.el.denied) this.el.denied.textContent = TEXT.locked;
      }
      if (this.el.adult) this.el.adult.hidden = !allowed;
      if (this.el.bar) this.el.bar.innerHTML = shown ? this.barHtml(segments) : '';
      if (this.el.worst) this.el.worst.innerHTML = shown ? this.worstHtml(rows) : '';
      if (this.el.accuracy) {
        const text = allowed && this.state === STATE.ready ? accuracyText(this.analysis ? this.analysis.accuracy : 0) : '';
        this.el.accuracy.textContent = text;
        if (this.el.accuracy.setAttribute) {
          this.el.accuracy.setAttribute('aria-label', text || TEXT.accuracy);
        }
      }
      const disabled = (node, on) => { if (node) node.disabled = !!on; };
      const ready = this.state === STATE.ready;
      disabled(this.el.retry, !this.retryable || this.state === STATE.running);
      if (this.el.retry && 'hidden' in this.el.retry) this.el.retry.hidden = !this.retryable;
      if (this.el.retry && 'textContent' in this.el.retry) this.el.retry.textContent = TEXT.retry;
      disabled(this.el.pgn, !ready || !allowed);
      disabled(this.el.open, !ready || !allowed || !this.focused);
      return {
        state: this.state, cards: cards.length, secret: secret ? 1 : 0,
        worst: rows.length, bar: segments.length, adult: allowed
      };
    }

    // --- тексты для аудита ---

    childHtml() {
      return [TEXT.title, this.countText(), this.statusText()].concat([
        this.el.kid ? this.el.kid.innerHTML : this.kidHtml(kidCards(this.analysis)),
        this.el.secret ? this.el.secret.innerHTML : this.secretHtml(secretCard(this.analysis))
      ]).join(' ');
    }

    adultHtmlText() {
      const allowed = this.adultAllowed();
      return [
        allowed && this.el.worst ? this.el.worst.innerHTML : this.worstHtml(worstRows(this.analysis)),
        allowed && this.el.bar ? this.el.bar.innerHTML : this.barHtml(barSegments(this.analysis ? this.analysis.chances : [])),
        allowed && this.el.accuracy ? this.el.accuracy.textContent : accuracyText(this.analysis ? this.analysis.accuracy : 0)
      ].join(' ');
    }

    childText() { return stripTags(this.childHtml()); }

    adultText() { return stripTags(this.adultHtmlText()); }

    // Весь видимый текст экрана: детский слой всегда, взрослый — только когда замок открыт.
    visibleText() {
      const parts = [this.childText()];
      parts.push(this.adultAllowed() ? this.adultText() : TEXT.locked);
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    }

    // Что нашёл бы аудит F-6: запрещённые слова в детском слое (всегда) и на всём экране,
    // когда замок закрыт — тогда взрослый слой ребёнку не показан и экран обязан быть чист.
    audit() {
      const parts = [this.childText()];
      if (!this.adultAllowed()) parts.push(this.visibleText());
      return findForbidden(parts.join(' '));
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.AnalysisScreen = AnalysisScreen;
  // Статический метод — список запрещённых слов детского слоя для теста (бриф 4F-2 §1).
  AnalysisScreen.forbiddenWordsAudit = function forbiddenWordsAudit() { return FORBIDDEN.slice(); };
  root.ChessKombat.AnalysisScreenData = {
    TEXT: TEXT, STATE: STATE, DEPTH: DEPTH, WEAK_DEPTH: WEAK_DEPTH, LIMIT_MS: LIMIT_MS, CARD_MAX: CARD_MAX,
    MATE_CP_TEXT: MATE_CP_TEXT, PLY_MAX: PLY_MAX, BAR_MAX: BAR_MAX, FORBIDDEN: FORBIDDEN, CANCELLED: CANCELLED,
    sanList: sanList, normalize: normalize, plyOf: plyOf, phrase: phrase,
    kidCards: kidCards, cardHtml: cardHtml, secretCard: secretCard,
    worstRows: worstRows, cpText: cpText, accuracyText: accuracyText, barSegments: barSegments,
    sampleList: sampleList, stripTags: stripTags, findForbidden: findForbidden, hasForbidden: hasForbidden,
    childSafe: childSafe, escape: escape
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AnalysisScreen;
    const exported = AnalysisScreen;
    exported.DATA = root.ChessKombat.AnalysisScreenData;
    exported.FORBIDDEN = FORBIDDEN;
    exported.TEXT = TEXT;
    exported.STATE = STATE;
    exported.sanList = sanList;
    exported.plyOf = plyOf;
    exported.phrase = phrase;
    exported.normalize = normalize;
    exported.kidCards = kidCards;
    exported.secretCard = secretCard;
    exported.worstRows = worstRows;
    exported.cpText = cpText;
    exported.accuracyText = accuracyText;
    exported.barSegments = barSegments;
    exported.sampleList = sampleList;
    exported.stripTags = stripTags;
    exported.findForbidden = findForbidden;
    exported.hasForbidden = hasForbidden;
    exported.childSafe = childSafe;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
