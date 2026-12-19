(function(root) {
  'use strict';
  // Реплики корпуса и голос — работа 4F-2-E (docs/briefs/4f.md §5, docs/TZ.md §9, §12 E-2, E-3, F-6).
  // ChessKombat.Dialogue: детерминированный выбор реплики по событию (kind) и контексте партии,
  // вывод полной реплики и озвучка (voice.js по id, иначе speechSynthesis через forTts/voiceFor).
  // Источник реплик — root.ChessKombat.Lines (lines.js, НЕ менять). Формат voice.js —
  // ChessKombat.Voice = { data: { id: 'data:audio/...;base64,...' } } (tools/build_lines.py).
  // Видимый DOM-слой субтитров модуль создаёт сам (append в document.body): #dialogue-layer,
  // #dialogue-text, aria-live=polite. Никаких правок src/shell.html — секции принадлежат интегратору.
  // Стиль — как src/lock.js: IIFE, чистые функции наружу, node-совместимость через module.exports.

  // --- константы ---

  const SUB_MAX_WORDS = 3;
  const HOLD_MS_DEFAULT = 6000;   // мс, сколько держим субтитр перед автоскрытием
  const FADE_MS = 400;            // мс «затухания» (для CSS-перехода; модуль лишь ставит класс)

  // Известные русские голоса: у браузера нет поля «пол», поэтому выбираем по имени.
  const FEMALE_VOICE = /irina|svetlana|milena|elena|alena|tatiana|tatyana|anna|daria|dariya|oksana|marina|natalia|natalya|katerina|viktoria|victoria|yulia|julia|ekaterina|olga|masha|female|женск/i;
  const MALE_VOICE = /dmitry|dmitri|pavel|yuri|yuriy|ivan|alexey|aleksey|maxim|sergey|andrey|vladimir|nikolai|oleg|artem|anton|igor|denis|roman|male|мужск/i;

  function russianVoices(synth) {
    if (!synth || typeof synth.getVoices !== 'function') return null;
    let list = null;
    try { list = synth.getVoices(); } catch (error) { return []; }
    if (!Array.isArray(list)) return [];
    return list.filter(function(voice) {
      if (!voice) return false;
      const lang = String(voice.lang || '').toLowerCase();
      const name = String(voice.name || '');
      return /^ru(\b|-|_)/.test(lang) || /russian|русск/i.test(name);
    });
  }

  function assignVoice(speech, voice) {
    if (!speech || !voice) return false;
    try { speech.voice = voice; return true; } catch (error) { return false; }
  }

  // Причины ничьей (TZ §9.2, §12 A-5): у Молотуши есть ровно по одной реплике на причину.
  const DRAW_REASONS = Object.freeze(['stalemate', 'material', 'repetition', 'seventyfive', 'agreement']);

  // id корпуса для purchase (role=host, event=purchase) — 7 штук; item → конкретный id.
  const PURCHASE_ITEMS = Object.freeze({
    flag: 'host_flag', bought: 'host_bought', chest: 'host_chest',
    food: 'host_food', dream: 'host_dream', gift: 'host_gift', extra: 'host_extra_10'
  });
  const PURCHASE_IDS = Object.freeze(['host_flag', 'host_bought', 'host_chest',
    'host_food', 'host_dream', 'host_gift', 'host_extra_10']);

  // Каприз (TZ §5.2): реплики host_confused_1..5 привязаны к видам чёрного босса
  // (чётные speciesId: 2,4,6,8,10 → k=1..5). Отдельных foe_*_confused в корпусе нет (см. отчёт).
  const CONFUSE_K = Object.freeze({ 2: 1, 4: 2, 6: 3, 8: 4, 10: 5 });

  // Kinds, произносимые не чаще одного раза за партию (счётчик по session внутри модуля).
  const ONCE_KINDS = Object.freeze(['name_opening']);

  // Мягкие формулировки поверх корпуса (сам lines.js не меняем).
  const TEXT_OVERRIDES = Object.freeze({
    host_out_of_book: 'Босс не смог сыграть свой любимый дебют!'
  });

  // Полное имя kind → короткое описание источника id (для отчёта/справки/теста).
  const KIND_DOC = Object.freeze({
    faceoff: 'Босс: foe_{slug}_faceoff_1..3 (без босса — host_pair_{pair})',
    gift: 'Босс при старте: foe_{slug}_start_1..3 (без босса — faceoff/host_pair)',
    mate: 'Итог мата: foe_{slug}_mate_1..3 (фильтр по ctx.won); без босса — host_win/host_loss',
    draw: 'Ничья: host draw_{reason}; при ctx.role=foe — foe_{slug}_draw_1..3',
    confused: 'Каприз чёрного босса: host_confused_k (k по speciesId)',
    outOfBook: 'host_out_of_book',
    deviation: 'host_deviation',
    undoUsed: 'host_undo',
    adviceUsed: 'Друг: friend_{n}_advice_1..2 (n=friendId/pair/heroId); host — host_advice_book/friend',
    purchase: 'host purchase: host_flag/bought/chest/food/dream/gift/extra_10 (по ctx.item)',
    trophy: 'host_trophy',
    name_opening: 'host_name_opening (не чаще раза за партию)',
    equalExchange: 'Босс: foe_{slug}_exchange_1..3 (Спорщик/Бука — цитаты ТЗ); без босса — host_extra_6',
    support: 'Друг при поражении: friend_{n}_mate_2',
    // Доп. kind (используются §5 брифа 4F-2, не обязательны):
    pair: 'Молотуша анонс пары: host_pair_{pair}',
    opening: 'Молотуша объясняет дебют: host_opening_{openingId}',
    foeIntro: 'Молотуша «кто какой дебют любит»: host_foe_{speciesId}',
    arena: 'host_arena',
    caprice: 'Реакция босса на каприз/подарок: foe_{slug}_gift_1..3',
    drawBoss: 'Реплика босса на ничью: foe_{slug}_draw_1..3',
    mateHost: 'Итог Молотуши: host_win / host_loss (по ctx.won)',
    consolation: 'Утешение Молотуши: host_consolation',
    friendWin: 'Радость друга при победе: friend_{n}_mate_1',
    cheer: 'Друг подбадривает перед боем: friend_{n}_vs_{temper}_cheer_1 (4 темперамента)',
    newName: 'Коллекция названий: name_1..25'
  });

  // --- чистые функции ---

  function isPlain(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function clampNum(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  // FNV-1a 32-бит: стабилен между запусками и средами (только целые charCode, без unicode-нормализации).
  function hash32(str) {
    const source = typeof str === 'string' ? str : String(str === undefined || str === null ? '' : str);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < source.length; i += 1) {
      h ^= source.charCodeAt(i) & 0xffff;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  // Индекс варианта внутри набора из count штук: hash(seed|kind|ply) % count. count<=1 → 0.
  function variantIndex(seed, kind, ply, count) {
    const total = Math.floor(Number(count));
    if (!(total > 1)) return 0;
    const key = stringifySeed(seed) + '|' + String(kind == null ? '' : kind) +
      '|' + stringifyPly(ply);
    return hash32(key) % total;
  }

  // Фиксированная формула брифа: выбор из 3 вариантов. choiceIndex = hash32(seed|kind|ply) mod 3.
  function choiceIndex(seed, kind, ply) {
    return variantIndex(seed, kind, ply, 3);
  }

  function stringifySeed(seed) {
    if (seed === undefined || seed === null) return '';
    return String(seed);
  }

  function stringifyPly(ply) {
    if (ply === undefined || ply === null || ply === '') return '';
    return String(ply);
  }

  function short(text, maxWords) {
    const source = typeof text === 'string' ? text.replace(/\+/g, '') : '';
    const limit = Math.max(1, Math.floor(Number(maxWords) || SUB_MAX_WORDS));
    const words = source.split(/\s+/).filter(function(word) { return word.length > 0; });
    if (words.length <= limit) return words.join(' ');
    return words.slice(0, limit).join(' ');
  }

  // Убрать ударные метки `+` и применить авто-ё для чистого текста (для aria/синтеза).
  function forTtsSafe(Lines, text) {
    if (Lines && typeof Lines.forTts === 'function') {
      try { return Lines.forTts(text); } catch (error) { /* используем сырую строку */ }
    }
    return String(text || '').replace(/\+(?=е)/g, 'ё').replace(/\+(?=Е)/g, 'Ё').replace(/\+/g, '');
  }

  function countWords(text) {
    return String(text || '').split(/\s+/).filter(function(word) { return word.length > 0; }).length;
  }

  // --- разбор slug вида босса по корпусу (синхронизируется с lines.js автоматически) ---

  function makeCorpusIndex(Lines) {
    const state = { bySpecies: {}, byTemper: {}, slugVoice: {}, cheers: {}, ready: false };
    if (!Lines || !Array.isArray(Lines.lines)) return state;
    for (const line of Lines.lines) {
      if (!isPlain(line) || typeof line.id !== 'string') continue;
      if (line.role === 'friend' && line.event === 'faceoff' && line.vsTemper &&
          /^friend_\d+_vs_[a-z]+_cheer_1$/.test(line.id)) {
        const friendId = toFriendId(line.friendId);
        if (friendId) {
          const key = friendId + '|' + String(line.vsTemper);
          if (!state.cheers[key]) state.cheers[key] = [];
          state.cheers[key].push(line.id);
        }
        continue;
      }
      if (line.role !== 'foe') continue;
      const match = /^foe_([a-z0-9]+)_[a-z]+_\d+$/.exec(line.id);
      if (!match) continue;
      const slug = match[1];
      if (line.speciesId != null && !state.bySpecies[line.speciesId]) {
        state.bySpecies[line.speciesId] = slug;
        state.slugVoice[slug] = line.voice;
      }
      if (line.temper && !state.byTemper[line.temper]) state.byTemper[line.temper] = slug;
    }
    state.ready = true;
    return state;
  }

  function toSpeciesId(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 1 && n <= 10 ? n : null;
  }

  function toFriendId(value) {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
  }

  // --- класс ---

  class Dialogue {
    constructor(options) {
      const opts = options || {};
      this.opts = opts;
      this.doc = opts.doc !== undefined ? opts.doc : (root.document || null);
      this.C = opts.C || root.ChessKombat || {};
      this.getSettings = typeof opts.getSettings === 'function' ? opts.getSettings
        : () => (opts.settings && isPlain(opts.settings)) ? opts.settings : {};
      this.Lines = opts.Lines || this.C.Lines || null;
      this._index = makeCorpusIndex(this.Lines);
      this.synth = opts.synth !== undefined ? opts.synth : (root.speechSynthesis || null);
      this.Utterance = opts.Utterance !== undefined ? opts.Utterance : (root.SpeechSynthesisUtterance || null);
      this.AudioCtor = opts.Audio !== undefined ? opts.Audio : (root.Audio || null);
      this.events = opts.events || null;
      this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
      this.timers = opts.timers || root;
      this.holdMs = clampNum(opts.holdMs, 300, 60000, HOLD_MS_DEFAULT);
      // Явные слои (опция) — если переданы, модуль не строит свои #dialogue-*.
      this.layerEl = opts.layer || null;
      this.textEl = opts.el || null;
      this.hideTimer = null;
      this.currentAudio = null;      // проигрываемая запись voice.js
      this.spokenOnce = new Set();   // ключи kind+\0+session для ONCE_KINDS
      this.muted = opts.muted === true;
      this._ownsLayer = false;
    }

    // Голосовые записи (voice.js) ищем на месте вызова: модуль может подключиться позже.
    voiceStore() {
      if (this.opts.Voice) return this.opts.Voice;
      const live = root.ChessKombat && root.ChessKombat.Voice;
      if (live) return live;
      return this.C.Voice || null;
    }

    lines() {
      // Всегда перечитываем Lines — он мог подключиться после создания объекта или в раннем тесте.
      if (!this.Lines || !Array.isArray(this.Lines.lines)) {
        this.Lines = (root.ChessKombat && root.ChessKombat.Lines) || this.Lines || null;
        if (this.Lines && !this._index.ready) this._index = makeCorpusIndex(this.Lines);
      }
      return this.Lines;
    }

    byId(id) {
      const Lines = this.lines();
      if (!Lines || typeof Lines.byId !== 'function' || !id) return null;
      return Lines.byId(id) || null;
    }

    // --- выбор реплик (чистая часть) ---

    slugForSpecies(speciesId) {
      return this._index.bySpecies[speciesId] || null;
    }

    slugFor(ctx) {
      const species = toSpeciesId(ctx.bossId != null ? ctx.bossId : ctx.speciesId);
      if (species && this._index.bySpecies[species]) return this._index.bySpecies[species];
      const temper = ctx.temper || ctx.temperament || ctx.bossTemper;
      if (temper && this._index.byTemper[temper]) return this._index.byTemper[temper];
      return null;
    }

    // Друг на трибуне: специалист дебюта (pair/friendId), иначе боец игрока (heroId).
    friendFor(ctx) {
      const byOpen = toFriendId(ctx.friendId != null ? ctx.friendId : ctx.pair);
      if (byOpen) return byOpen;
      return toFriendId(ctx.heroId) || 1;
    }

    confusedK(ctx) {
      if (ctx.confusedK != null) {
        const given = Math.floor(Number(ctx.confusedK));
        if (given >= 1 && given <= 5) return given;
      }
      const species = toSpeciesId(ctx.bossId != null ? ctx.bossId : ctx.speciesId);
      if (species && CONFUSE_K[species]) return CONFUSE_K[species];
      // Детерминированный фолбэк, если вид не задан/нечётный: k из hash(bossId|seed).
      const fallbackSeed = (ctx.bossId != null ? String(ctx.bossId) : '') + (ctx.seed != null ? String(ctx.seed) : '');
      return (hash32('confuse|' + fallbackSeed) % 5) + 1;
    }

    // Кандидаты id для kind (только реально существующие в корпусе).
    candidates(kind, ctx) {
      const context = isPlain(ctx) ? ctx : {};
      const Lines = this.lines();
      const exists = id => (Lines && typeof Lines.byId === 'function' ? !!Lines.byId(id) : false);
      const keep = list => list.filter(id => !!id && exists(id));
      const slug = this.slugFor(context);
      const foeSet = (token) => {
        if (!slug) return [];
        return keep([1, 2, 3].map(i => 'foe_' + slug + '_' + token + '_' + i));
      };
      const friendSet = (token) => {
        const n = this.friendFor(context);
        return keep([1, 2].map(i => 'friend_' + n + '_' + token + '_' + i));
      };

      switch (kind) {
        case 'faceoff': {
          const foe = foeSet('faceoff');
          if (foe.length) return foe;
          return keep(['host_pair_' + pairOf(context), 'host_arena']);
        }
        case 'gift': {
          const foe = foeSet('start');
          if (foe.length) return foe;
          const fallback = foeSet('faceoff');
          if (fallback.length) return fallback;
          return keep(['host_pair_' + pairOf(context)]);
        }
        case 'mate': {
          const foe = foeSet('mate');
          if (foe.length) {
            // Победа/поражение босса: фильтруем набор по исходу, если он известен.
            const won = context.won;
            if (typeof won === 'boolean') {
              const filtered = foe.filter(id => {
                const line = Lines.byId(id);
                const text = forTtsSafe(Lines, line && line.text);
                const bossLost = /проиг|сда|убег|удер|прости|торт достался|тебе/.test(text);
                return won ? bossLost : !bossLost;
              });
              if (filtered.length) return filtered;
            }
            return foe;
          }
          return keep([context.won === false ? 'host_loss' : 'host_win']);
        }
        case 'draw': {
          if (context.role === 'foe') {
            const foe = foeSet('draw');
            if (foe.length) return foe;
          }
          const reason = String(context.reason || '').toLowerCase();
          const reasonId = DRAW_REASONS.indexOf(reason) !== -1 ? 'draw_' + reason : null;
          const reasonLines = keep([reasonId]);
          return reasonLines.length ? reasonLines : keep(['host_draw']);
        }
        case 'drawBoss':
          return foeSet('draw');
        case 'confused':
          return keep(['host_confused_' + this.confusedK(context)]);
        case 'caprice':
          return foeSet('gift');
        case 'outOfBook':
          return keep(['host_out_of_book']);
        case 'deviation':
          return keep(['host_deviation']);
        case 'undoUsed':
          return keep(['host_undo']);
        case 'trophy':
          return keep(['host_trophy']);
        case 'consolation':
          return keep(['host_consolation']);
        case 'mateHost':
          return keep([context.won === false ? 'host_loss' : 'host_win']);
        case 'name_opening':
          return keep(['host_name_opening']);
        case 'newName':
          return keep([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
            16, 17, 18, 19, 20, 21, 22, 23, 24, 25].map(i => 'name_' + i));
        case 'purchase': {
          const item = String(context.item || '').toLowerCase();
          if (PURCHASE_ITEMS[item]) return keep([PURCHASE_ITEMS[item]]);
          return keep(PURCHASE_IDS);
        }
        case 'equalExchange': {
          const foe = foeSet('exchange');
          if (foe.length) return foe;
          return keep(['host_extra_6']);
        }
        case 'adviceUsed': {
          // Совет из дебютной книги — отдельная реплика Молотуши.
          if (context.source === 'book') return keep(['host_advice_book']);
          // Молотуша объявляет, что подсказал друг.
          if (context.role === 'host') return keep(['host_advice_friend']);
          // По умолчанию советует друг на трибуне: специалист дебюта (pair/friendId), иначе heroId.
          const friend = friendSet('advice');
          if (friend.length) return friend;
          return keep(['host_advice_friend']);
        }
        case 'support': {
          // Поддержка при поражении (4b.md: у каждого героя в mate есть линия поддержки).
          const support = friendSet('mate');
          if (support.length) return keep([support[support.length - 1]]);
          return keep(['host_loss']);
        }
        case 'friendWin':
          return friendSet('mate');
        case 'pair':
          return keep(['host_pair_' + pairOf(context)]);
        case 'opening':
          return keep(['host_opening_' + openingOf(context)]);
        case 'foeIntro': {
          const species = toSpeciesId(context.bossId != null ? context.bossId : context.speciesId);
          return species ? keep(['host_foe_' + species]) : keep([]);
        }
        case 'cheer': {
          const friend = toFriendId(context.friendId != null ? context.friendId : context.heroId) || 1;
          const temper = String(context.vsTemper || context.temper || '');
          const cheers = keep((this._index.cheers || {})[friend + '|' + temper] || []);
          return cheers.length ? cheers : keep(['host_mk_power']);
        }
        case 'arena':
          return keep(['host_arena']);
        default:
          return [];
      }
    }

    // pick(kind, ctx) → { id, text, clean, short, variants, role, voice } | null. Чисто, без DOM/голоса.
    pick(kind, ctx) {
      const context = isPlain(ctx) ? ctx : {};
      const Lines = this.lines();
      if (!Lines) return null;
      const list = this.candidates(kind, context);
      if (!list.length) return null;
      const index = variantIndex(context.seed, kind, context.ply, list.length);
      const id = list[index];
      const line = this.byId(id);
      if (!line) return null;
      const raw = typeof line.text === 'string' ? line.text : '';
      const text = Object.prototype.hasOwnProperty.call(TEXT_OVERRIDES, id) ? TEXT_OVERRIDES[id] : raw;
      return {
        id: id,
        kind: kind,
        text: text,
        clean: forTtsSafe(Lines, text),
        short: short(text),
        variants: list.slice(),
        role: line.role || null,
        voice: line.voice || null,
        speaker: line.speaker || null
      };
    }

    // --- счётчик «раз за партию» ---

    sessionKey(ctx) {
      const context = isPlain(ctx) ? ctx : {};
      if (context.session != null) return String(context.session);
      if (context.seed != null) return 'seed:' + String(context.seed);
      return 'default';
    }

    hasSpoken(kind, ctx) {
      return this.spokenOnce.has(String(kind) + ':' + this.sessionKey(ctx));
    }

    markSpoken(kind, ctx) {
      this.spokenOnce.add(String(kind) + ':' + this.sessionKey(ctx));
      return true;
    }

    // Сброс для новой партии (по session; без аргумента — все сессии).
    reset(session) {
      if (session === undefined || session === null) { this.spokenOnce.clear(); return true; }
      const suffix = ':' + String(session);
      for (const key of Array.from(this.spokenOnce)) {
        if (key.endsWith(suffix)) this.spokenOnce.delete(key);
      }
      return true;
    }

    // --- показ субтитра ---

    ensureText() {
      if (this.textEl) return this.textEl;
      const doc = this.doc;
      if (!doc) return null;
      const get = id => (typeof doc.getElementById === 'function' ? doc.getElementById(id) : null);
      let layer = get('dialogue-layer');
      let text = get('dialogue-text');
      if (!text && layer && typeof layer.querySelector === 'function') text = layer.querySelector('#dialogue-text');
      if (!layer && typeof doc.createElement === 'function' && doc.body && typeof doc.body.appendChild === 'function') {
        layer = doc.createElement('div');
        if (layer) {
          layer.id = 'dialogue-layer';
          if (layer.setAttribute) {
            layer.setAttribute('role', 'status');
            layer.setAttribute('aria-live', 'polite');
            layer.setAttribute('aria-atomic', 'true');
          }
          if ('hidden' in layer) layer.hidden = true;
          text = doc.createElement('div');
          if (text) {
            text.id = 'dialogue-text';
            if (layer.appendChild) layer.appendChild(text);
          }
          doc.body.appendChild(layer);
          this._ownsLayer = true;
        }
      }
      if (!text) return null;
      this.layerEl = layer || this.layerEl;
      this.textEl = text;
      return text;
    }

    show(line) {
      if (!isPlain(line)) return false;
      const text = this.ensureText();
      if (!text) return false;
      const caption = line.clean || forTtsSafe(this.lines(), line.text);
      const speaker = line.speaker || ({ host: 'Молотуша', foe: 'Босс', friend: 'Друг', hero: 'Герой' })[line.role] || '';
      const explanation = line.id === 'host_out_of_book' ? 'Теперь босс выбирает ходы сам.' : '';
      if ('textContent' in text) text.textContent = caption;
      if (text.setAttribute) text.setAttribute('aria-label', [speaker, caption, explanation].filter(Boolean).join('. '));
      const dataset = text.dataset;
      if (dataset) {
        dataset.lineId = line.id; dataset.role = line.role || '';
        dataset.speaker = speaker; dataset.explanation = explanation;
      }
      if (text.classList && text.classList.remove) text.classList.remove('is-fading');
      const layer = this.layerEl;
      if (layer && 'hidden' in layer) layer.hidden = false;
      this.scheduleHide();
      return true;
    }

    hide() {
      const layer = this.layerEl;
      if (this.textEl && this.textEl.classList && this.textEl.classList.add) this.textEl.classList.add('is-fading');
      if (layer && 'hidden' in layer) layer.hidden = true;
      this.clearHideTimer();
      return true;
    }

    scheduleHide() {
      this.clearHideTimer();
      const timers = this.timers;
      if (timers && typeof timers.setTimeout === 'function') {
        this.hideTimer = timers.setTimeout(() => { this.hideTimer = null; this.hide(); }, this.holdMs);
      }
      return this.hideTimer;
    }

    clearHideTimer() {
      const timers = this.timers;
      if (this.hideTimer != null && timers && typeof timers.clearTimeout === 'function') {
        timers.clearTimeout(this.hideTimer);
      }
      this.hideTimer = null;
    }

    // --- озвучка ---

    // Подбор голоса: Молотуша должна звучать женским голосом. Если в системе есть русский
    // женский голос — берём его; если только мужской/безымянный — поднимаем высоту тона.
    tuneSpeech(speech, voiceKey, rate, pitch) {
      if (!speech) return speech;
      const baseRate = clampNum(rate, 0.1, 10, 1);
      const basePitch = clampNum(pitch, 0, 2, 1);
      const voices = russianVoices(this.synth);
      if (voices === null) {
        speech.rate = baseRate;
        speech.pitch = basePitch;
        return speech;
      }
      if (voiceKey === 'host') {
        const female = voices.find(function(voice) {
          const name = String(voice.name || '');
          return FEMALE_VOICE.test(name) && !MALE_VOICE.test(name);
        });
        if (female) {
          assignVoice(speech, female);
          speech.rate = baseRate;
          speech.pitch = basePitch;
          return speech;
        }
        const nonMale = voices.find(function(voice) { return !MALE_VOICE.test(String(voice.name || '')); });
        if (nonMale) assignVoice(speech, nonMale);
        speech.rate = baseRate;
        speech.pitch = clampNum(basePitch * 1.32, 0, 2, 1.3);
        return speech;
      }
      speech.rate = baseRate;
      speech.pitch = basePitch;
      return speech;
    }

    speakLine(line, options) {
      if (!isPlain(line)) return null;
      const opts = isPlain(options) ? options : {};
      const onEnd = typeof options === 'function' ? options : (typeof opts.onEnd === 'function' ? opts.onEnd : null);
      let finished = false;
      const finish = function() {
        if (finished) return;
        finished = true;
        if (onEnd) { try { onEnd(); } catch (error) { /* обработчик не ломает голос */ } }
      };
      const Lines = this.lines();
      try {
        const Voice = this.voiceStore();
        const uri = Voice && Voice.data ? Voice.data[line.id] : null;
        if (uri && this.AudioCtor) {
          const self = this;
          const audio = new this.AudioCtor(uri);
          if (audio) {
            this.stopAudio();
            this.currentAudio = audio;
            const done = function() {
              if (self.currentAudio === audio) self.currentAudio = null;
              finish();
            };
            try { audio.onended = done; audio.onerror = done; } catch (error) { /* без событий */ }
            if (typeof audio.play === 'function') {
              const result = audio.play();
              if (result && typeof result.catch === 'function') result.catch(function() { /* автоплей заблокирован */ });
            }
          }
          return 'voice';
        }
        const utter = line.clean || forTtsSafe(Lines, line.text);
        if (this.synth && this.Utterance && utter) {
          const speech = new this.Utterance(utter);
          speech.lang = 'ru-RU';
          const voiceKey = line.voice || (line.role === 'host' ? 'host' : '');
          const voice = Lines && typeof Lines.voiceFor === 'function' ? Lines.voiceFor(voiceKey) : null;
          this.tuneSpeech(speech, voiceKey, voice ? voice.rate : 1, voice ? voice.pitch : 1);
          if (onEnd) {
            try { speech.onend = finish; speech.onerror = finish; } catch (error) { /* без событий */ }
          }
          this.synth.speak(speech);
          return 'synth';
        }
      } catch (error) {
        // Ошибки синтеза не должны ломать игру (E-2/E-3).
        return 'error';
      }
      return null;
    }

    stopAudio() {
      const audio = this.currentAudio;
      this.currentAudio = null;
      if (!audio) return;
      try {
        if (typeof audio.pause === 'function') audio.pause();
        audio.currentTime = 0;
      } catch (error) { /* запись уже остановлена */ }
    }

    cancelSpeech() {
      this.stopAudio();
      try {
        if (this.synth && typeof this.synth.cancel === 'function') this.synth.cancel();
      } catch (error) { /* синтезатор может быть недоступен */ }
      return true;
    }

    // --- публичный вызов события ---

    // say(kind, ctx): показать субтитр и произнести. Возвращает выбранную реплику или null.
    // settings.sound === false → полная тишина: ни голоса, ни субтитра (фиксированное поведение).
    say(kind, ctx, options) {
      if (this.muted) return null;
      const settings = (typeof this.getSettings === 'function' ? (this.getSettings() || {}) : {});
      if (settings.sound === false) return null;
      const context = isPlain(ctx) ? Object.assign({}, ctx) : {};
      const opts = isPlain(options) ? options : {};
      if (ONCE_KINDS.indexOf(kind) !== -1 && this.hasSpoken(kind, context)) return null;
      const line = this.pick(kind, context);
      if (!line) return null;
      this.show(line);
      if (settings.voice) {
        this.cancelSpeech();
        this.speakLine(line, typeof opts.onEnd === 'function' ? { onEnd: opts.onEnd } : undefined);
      }
      if (ONCE_KINDS.indexOf(kind) !== -1) this.markSpoken(kind, context);
      if (this.events && typeof this.events.emit === 'function') {
        try { this.events.emit('dialogue', { kind: kind, id: line.id, text: line.text, short: line.short, role: line.role }); }
        catch (error) { /* шина не обязана быть */ }
      }
      return line;
    }

    // removeLayer — снять DOM-слой (dispose без падения при отсутствии DOM).
    dispose() {
      this.clearHideTimer();
      this.cancelSpeech();
      const layer = this.layerEl;
      if (this._ownsLayer && layer) {
        const parent = layer.parentNode;
        try {
          if (parent && typeof parent.removeChild === 'function') parent.removeChild(layer);
          else if (this.doc && this.doc.body && typeof this.doc.body.removeChild === 'function') this.doc.body.removeChild(layer);
        } catch (error) { /* слой уже снят */ }
        if ('hidden' in layer) layer.hidden = true;
      }
      this.layerEl = null;
      this.textEl = null;
      this._ownsLayer = false;
      return true;
    }
  }

  function pairOf(ctx) {
    // pair уже задан (1..5) — берём как есть; иначе выводим из вида босса (ceil(species/2)).
    const direct = Math.floor(Number(ctx.pair));
    if (Number.isFinite(direct) && direct >= 1 && direct <= 5) return direct;
    const boss = Math.floor(Number(ctx.bossId));
    if (Number.isFinite(boss) && boss >= 1) return Math.min(5, Math.max(1, Math.ceil(boss / 2)));
    return 1;
  }

  function openingOf(ctx) {
    const n = Math.floor(Number(ctx.openingId != null ? ctx.openingId : ctx.opening));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(10, Math.max(1, n));
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Dialogue = Dialogue;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Dialogue;
    module.exports.Dialogue = Dialogue;
    module.exports.SUB_MAX_WORDS = SUB_MAX_WORDS;
    module.exports.HOLD_MS_DEFAULT = HOLD_MS_DEFAULT;
    module.exports.FADE_MS = FADE_MS;
    module.exports.DRAW_REASONS = DRAW_REASONS;
    module.exports.PURCHASE_ITEMS = PURCHASE_ITEMS;
    module.exports.PURCHASE_IDS = PURCHASE_IDS;
    module.exports.CONFUSE_K = CONFUSE_K;
    module.exports.ONCE_KINDS = ONCE_KINDS;
    module.exports.KIND_DOC = KIND_DOC;
    module.exports.KINDS = Object.freeze(Object.keys(KIND_DOC));
    module.exports.hash32 = hash32;
    module.exports.choiceIndex = choiceIndex;
    module.exports.variantIndex = variantIndex;
    module.exports.short = short;
    module.exports.countWords = countWords;
    module.exports.pairOf = pairOf;
    module.exports.openingOf = openingOf;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
