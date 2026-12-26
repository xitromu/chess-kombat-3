(function(root) {
  'use strict';
  // Сборка приложения — docs/briefs/2s.md (экраны, навигация, настройки) и docs/briefs/2d.md
  // (книга героя, мини-цели, кошелёк, итог, сундук дня, звук).
  // Профиль и деньги — только через Store; награды — только через Session.
  const C = root.ChessKombat;
  const doc = root.document;
  const $ = id => doc.getElementById(id);
  const icon = id => '<svg class="icon" aria-hidden="true"><use href="#' + id + '"/></svg>';

  const TITLES = {
    base: 'Дом друзей', wardrobe: 'Гардероб', shop: 'Магазин', map: 'Карта зоопарка',
    hall: 'Доска славы', zone: 'Загон',
    atlas: 'Атлас начал', album: 'Альбом наклеек', journal: 'Журнал', replay: 'Промотка', lock: 'Взрослый слой',
    analysis: 'Разбор партии',
    faceoff: 'Схватка', game: 'Бой', result: 'Итог', settings: 'Настройки'
  };
  // docs/TZ.md §3: пять героев. Жетоны — спрайты hero-N и boss-species-N из ArtData (этап 3).
  const HEROES = [
    { id: 1, name: 'Жужа Мыльнопуз', color: '#ffb238' },
    { id: 2, name: 'Кряк Бухгалтер', color: '#ff7eb0' },
    { id: 3, name: 'Тимош на валенках', color: '#2f8ff0' },
    { id: 4, name: 'Пыж Ракетой', color: '#27b376' },
    { id: 5, name: 'Плюх Несчастный', color: '#ff5a47' }
  ];
  const events = new C.Events();
  const engine = new C.Engine(events);
  const game = new C.Game({ Chess: C.Chess, Openings: C.Openings, engine, events, HeroBook: C.HeroBook });
  const board = new C.Board($('board'), events, C.Chess);
  const pieces = C.Pieces;
  const renderBoard = board.render.bind(board);
  board.render = function(state) {
    renderBoard(state);
    paintBoard(state);
  };
  const hud = new C.HUD(events, () => game.canUndo(), C.DrawReasons, C.LIMITS,
    C.Economy && typeof C.Economy.undoCost === 'function' ? (tier, used) => C.Economy.undoCost(tier, used) : null);
  const audio = new C.Audio();
  const storage = new C.Storage();
  const screens = new C.Screens(events, { titles: TITLES });
  const store = new C.Store({ storage, events });
  // Комната Базы (2C-1): деньги — через store.buy, профиль — через store.update.
  const base = new C.Base({ store, events, audio, icon, fight: openFight });
  // Доска славы (2I): призы переставляются, раскладка — в profile.hall через store.update.
  const hall = new C.Hall({ store, events, audio, icon });
  const wardrobe = new C.Wardrobe({ store, events, audio, icon, heroes: HEROES, confirm });
  const shopScreen = new C.ShopScreen({ store, events, audio, icon, base, confirm });

  // Тренировочный загон (работа 4E, docs/briefs/4e.md §4): экран задач на своей шине доски.
  // Диалог превращения в приложении один — владелец хода забирает ответ себе, бой не путается.
  let promotionOwner = null;
  const promotionBridge = {
    open(move, onPick) {
      pendingPromotion = move && Number.isInteger(move.from) && Number.isInteger(move.to)
        ? { from: move.from, to: move.to } : null;
      promotionOwner = typeof onPick === 'function' ? onPick : null;
      openDialog($('promotion'));
    }
  };
  const zone = new C.Zone({ store, events, audio, icon, promotion: promotionBridge });

  // Работа 4F-1 (docs/briefs/4f.md ч. 4F-1 п. 2–6): коллекции, взрослый слой за замком, промотка.
  // Состояние замка — только память страницы: после перезагрузки он снова закрыт.
  const lock = new C.Lock({
    store, events, screens, icon, back: () => screens.back(),
    redirect: name => name === 'replay' && !(replay && replay.record) ? 'journal' : name
  });
  const atlas = new C.Atlas({ store, events, icon, heroes: HEROES, back: () => screens.back() });
  const album = new C.Album({ store, events, icon, back: () => screens.back() });
  const journal = new C.Journal({ store, events, icon, lock, heroes: HEROES, back: () => screens.back() });
  const replay = new C.Replay({ store, events, icon, lock, back: () => screens.back() });

  // Работа 4F-2 (docs/briefs/4f.md ч. 2): экран разбора партии. Считает src/analysis.js
  // живым движком (экран сам не пишет в профиль — C-3), валидный результат дозаписываем в журнал здесь.
  let analysisPersisted = false;
  let analysisAutoReturn = false;   // разбор открыт сам после мата: «Пропустить»/«Назад» ведут на итог
  let savedGame = null;             // сохранённая незавершённая партия (отдельный ключ хранилища)
  const AUTO_ANALYSIS_PAUSE_MS = 2200;
  const analysisScreen = C.AnalysisScreen ? new C.AnalysisScreen({
    store, events, icon, lock, back: () => analysisGoBack(),
    analysisRunner: params => {
      if (!C.Analysis || typeof C.Analysis.run !== 'function') return Promise.reject(new Error('Нет модуля разбора.'));
      return C.Analysis.run({
        Chess: C.Chess, engine: engine, san: params.san, playerColor: params.playerColor,
        startFen: params.startFen, depth: params.depth, limit: params.limit,
        onProgress: params.onProgress, signal: params.signal, isCancelled: params.isCancelled
      }).then(result => {
        if (result && params.id && !analysisPersisted) {
          try { analysisPersisted = C.Progress.attachAnalysis(store, String(params.id), result) === true; } catch (error) { /* журнал не должен ломать разбор */ }
        }
        return result;
      });
    }
  }) : null;

  // Работа 4F-2 (E): реплики корпуса ТЗ §9. Голос — speechSynthesis; voice.js появится с записью.
  const dialogue = C.Dialogue ? new C.Dialogue({ events, getSettings: () => loadProfile().settings }) : null;

  // --- голосовые записи: отдельный файл voice.js с GitHub, кэш на устройстве ---
  const VOICE_VER = '2026-12-19b';
  const VOICE_GH_URL = 'https://xitromu.github.io/chess-kombat-3/voice.js';
  let voicePackPromise = null;
  let voicePackState = 'none';

  function voiceSources() {
    const list = [];
    try {
      if (root.location && /^https?:$/.test(root.location.protocol)) {
        list.push(new URL('voice.js', root.location.href).href);
      }
    } catch (error) { /* останется только GitHub */ }
    if (list.indexOf(VOICE_GH_URL) === -1) list.push(VOICE_GH_URL);
    return list;
  }

  function voiceDb() {
    return new Promise((resolve, reject) => {
      const idb = root.indexedDB;
      if (!idb) { reject(new Error('no-indexeddb')); return; }
      const request = idb.open('chess-kombat-3-voice', 1);
      request.onupgradeneeded = () => { try { request.result.createObjectStore('kv'); } catch (error) { /* уже есть */ } };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('idb'));
    });
  }

  function voiceCacheGet() {
    return voiceDb().then(db => new Promise(resolve => {
      try {
        const store = db.transaction('kv', 'readonly').objectStore('kv');
        const query = store.get('voice');
        query.onsuccess = () => {
          const value = query.result;
          resolve(value && value.ver === VOICE_VER && typeof value.text === 'string' ? value.text : null);
        };
        query.onerror = () => resolve(null);
      } catch (error) { resolve(null); }
    })).catch(() => null);
  }

  function voiceCacheSet(text) {
    return voiceDb().then(db => new Promise(resolve => {
      try {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ ver: VOICE_VER, text: text }, 'voice');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (error) { resolve(false); }
    })).catch(() => false);
  }

  function voicePackLoaded() {
    return !!(C.Voice && C.Voice.data && Object.keys(C.Voice.data).length);
  }

  function applyVoicePack(text) {
    if (!text) return false;
    if (voicePackLoaded()) return true;
    try { new Function(text)(); } catch (error) { return false; }
    return voicePackLoaded();
  }

  function updateVoiceNote() {
    if (doc.getElementById('voice-note')) {
      if (voicePackState === 'loading') setNote('voice-note', 'Скачиваю голос с GitHub (18 МБ)…');
      else if (voicePackState === 'ready') setNote('voice-note', 'Голос: записи с GitHub.');
      else if (voicePackState === 'failed') setNote('voice-note', 'Голос: синтезатор (записи не скачались).');
    }
    updateVoiceStatus();
  }

  let voiceStatusTimer = 0;
  function updateVoiceStatus() {
    const node = doc.getElementById('voice-status');
    if (!node) return;
    if (voiceStatusTimer) { root.clearTimeout(voiceStatusTimer); voiceStatusTimer = 0; }
    if (voicePackState === 'loading') {
      node.textContent = 'Голос: скачиваю 18 МБ…';
      node.hidden = false;
    } else if (voicePackState === 'ready') {
      node.textContent = 'Голос: записи готовы.';
      node.hidden = false;
      voiceStatusTimer = root.setTimeout(() => { voiceStatusTimer = 0; node.hidden = true; }, 3500);
    } else if (voicePackState === 'failed') {
      node.textContent = 'Голос: синтезатор.';
      node.hidden = false;
      voiceStatusTimer = root.setTimeout(() => { voiceStatusTimer = 0; node.hidden = true; }, 5000);
    } else {
      node.hidden = true;
    }
  }

  function ensureVoicePack(force) {
    if (voicePackLoaded()) { voicePackState = 'ready'; updateVoiceNote(); return Promise.resolve(true); }
    if (voicePackPromise) return voicePackPromise;
    voicePackState = 'loading';
    updateVoiceNote();
    voicePackPromise = (async () => {
      const cached = await voiceCacheGet();
      if (cached && applyVoicePack(cached)) { voicePackState = 'ready'; updateVoiceNote(); return true; }
      for (const url of voiceSources()) {
        try {
          const response = await root.fetch(url, { cache: force ? 'reload' : 'default' });
          if (!response || !response.ok) continue;
          const text = await response.text();
          if (!applyVoicePack(text)) continue;
          voicePackState = 'ready';
          updateVoiceNote();
          voiceCacheSet(text);
          return true;
        } catch (error) { /* пробуем следующий адрес */ }
      }
      voicePackState = 'failed';
      updateVoiceNote();
      return false;
    })().then(result => { voicePackPromise = null; return result; },
      () => { voicePackPromise = null; voicePackState = 'failed'; updateVoiceNote(); return false; });
    return voicePackPromise;
  }

  function initVoicePack() {
    if (!root.fetch) return;
    voiceCacheGet().then(text => {
      if (text && applyVoicePack(text)) { voicePackState = 'ready'; updateVoiceNote(); return; }
      if (loadProfile().settings.voice) ensureVoicePack();
    }).catch(() => { if (loadProfile().settings.voice) ensureVoicePack(); });
  }

  function dialogCtx(extra) {
    const state = game.state || {};
    const boss = state.boss || null;
    const ctx = {
      heroId: state.heroId || loadProfile().heroId || 1,
      bossId: boss ? boss.speciesId : 0,
      friendId: boss ? Math.ceil((boss.speciesId || 1) / 2) : 0,
      seed: state.seed,
      ply: Array.isArray(state.san) ? state.san.length : 0,
      tier: state.tier || (boss ? boss.tier : 0),
      session: state.seed === undefined ? '' : String(state.seed)
    };
    for (const key in extra) ctx[key] = extra[key];
    return ctx;
  }

  // Очередь реплик: несколько событий подряд (старт боя, каприз, мат, ничья) не обрывают
  // друг друга — каждая фраза договаривается, между ними пауза.
  const speechQueue = [];
  let speechQueueBusy = false;
  let speechQueueToken = 0;
  let speechQueueTimer = 0;
  let speechQueueFallback = 0;
  let lastPhraseKey = '';

  function phraseKeyOf(line) {
    const source = line && typeof line === 'object' ? (line.clean || line.text) : line;
    return String(source === undefined || source === null ? '' : source)
      .replace(/\+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function rememberPhrase(line) {
    const key = phraseKeyOf(line);
    if (!key) return true;
    if (key === lastPhraseKey) return false;
    lastPhraseKey = key;
    return true;
  }

  function clearSpeechQueue() {
    speechQueueToken += 1;
    speechQueue.length = 0;
    speechQueueBusy = false;
    if (speechQueueTimer) { clearTimeout(speechQueueTimer); speechQueueTimer = 0; }
    if (speechQueueFallback) { clearTimeout(speechQueueFallback); speechQueueFallback = 0; }
  }

  function say(kind, extra) {
    if (!dialogue) return null;
    try {
      const ctx = dialogCtx(extra);
      const line = dialogue.pick(kind, ctx);
      if (!line) return null;
      if (!rememberPhrase(line)) return null;
      speechQueue.push({
        kind: kind, ctx: ctx, line: line,
        record: !!game.state && (kind === 'faceoff' || !finishedShown)
      });
      if (!speechQueueBusy) {
        speechQueueBusy = true;
        const token = speechQueueToken;
        speechQueueTimer = setTimeout(() => {
          speechQueueTimer = 0;
          if (token === speechQueueToken) playSpeechQueue(token);
        }, 20);
      }
      return line;
    } catch (error) { return null; }
  }

  function playSpeechQueue(token) {
    if (token !== speechQueueToken) return;
    if (!speechQueue.length) { speechQueueBusy = false; return; }
    const item = speechQueue.shift();
    let line = null;
    let advanced = false;
    let fallback = null;
    const advance = function() {
      if (advanced || token !== speechQueueToken) return;
      advanced = true;
      if (fallback) { clearTimeout(fallback); fallback = null; }
      if (speechQueueFallback) { clearTimeout(speechQueueFallback); speechQueueFallback = 0; }
      speechQueueTimer = setTimeout(() => {
        speechQueueTimer = 0;
        if (token === speechQueueToken) playSpeechQueue(token);
      }, 650);
    };
    try {
      line = dialogue.say(item.kind, item.ctx, { onEnd: advance });
    } catch (error) { line = null; }
    if (!line) { advance(); return; }
    lastSayAt = Date.now();
    try { if (item.record) session.recordDialogue(line); } catch (error) { /* запись необязательна */ }
    const settings = loadProfile().settings || {};
    const estimate = estimateSpeechMs(line);
    if (settings.voice && settings.sound !== false) {
      if (!advanced) {
        fallback = setTimeout(advance, estimate + 1900);
        speechQueueFallback = fallback;
      }
    } else if (!advanced) {
      fallback = setTimeout(advance, estimate + 500);
      speechQueueFallback = fallback;
    }
  }

  // Слой монеток 2B: экземпляр живёт от первого высыпания до ухода с экрана итога,
  // затем создаётся заново (destroy() снимает слушатели и класс coins-layer).
  let coinsLayer = null;
  const coins = {
    burst(options) {
      if (!coinsLayer) coinsLayer = new C.Coins($('coins-canvas'), { audio, events });
      return coinsLayer.burst(options);
    },
    destroy() {
      if (!coinsLayer) return;
      const layer = coinsLayer;
      coinsLayer = null;
      layer.destroy();
    }
  };
  // Слой эффектов 3E: салюты, следы за фигурой и финалы победы (только купленные из настроек).
  // Слушает события игры сам (stateChanged/gameStart/gameResult); при выключенном звуке и
  // prefers-reduced-motion ничего не рисует.
  const fx = new C.Fx($('fx-canvas'), {
    events, audio,
    settings: () => loadProfile().settings,
    sound: () => { const p = loadProfile(); return !!(p && p.settings && p.settings.sound); }
  });
  const victoryFx = C.VictoryFx ? new C.VictoryFx({ fx, document: doc, window: root }) : null;
  const session = new C.Session({ game, store, events, audio, coins, confirm });
  // Сценарий первых пяти минут (2T): подсказки поверх готовых Базы и сессии боя.
  // openFight(boss) — переход на схватку: экран рисует приложение, сценарий его только зовёт.
  const tutorial = new C.Tutorial({ store, events, screens, session, base, openFight, now: () => new Date() });

  const synth = root.speechSynthesis || null;
  const Utterance = root.SpeechSynthesisUtterance || null;

  let selectedSlot = null;      // выбранный на карте слот (объект из bosses.js)
  let finishedShown = false;     // итог уже показан по этому бою
  let resultPending = false;     // эффект после мата ещё играет, итог ждёт
  let resultDelayTimer = 0;
  let soundPly = 0;             // длина партии, для которой уже прозвучал ход
  let moveSignal = false;       // в этом ходу уже прозвучал отдельный сигнал
  let confirmAction = null;
  let pendingPromotion = null;
  // Работа 4F-1 (B-4): распознавание названий дебютов в бою.
  let lastName = null;            // последнее показанное название партии (объект { name, depth })
  let nameShownThisGame = false;  // плашка/реплика — не чаще одного раза за партию
  let outOfBookSaid = false;      // «Босс ушёл из книги!» — один раз за партию
  let nameBadgeTimer = 0;
  let walletShown = null;
  let blockedClick = false;     // клик по заблокированной кнопке: звук отказа даёт событие blocked
  let lastResult = null;        // последний расчёт боя (событие gameResult)
  let lastPgnText = null;       // работа 4F-2: последний экспорт PGN (для проверки и буфера обмена)
  let lastDeviated = false;     // работа 4F-2: флаг «отклонение объявлено» для реплики раз в отклонение
  let lastSayAt = 0;            // работа 4F-2: мгновенная реплика корпуса — чтобы не наложить два голоса
  let resultRendered = false;
  let pendingCapture = null;    // клетка взятой фигуры (move.to): вспышка после ближайшего рендера доски (3D)
  let captureOverlay = null;    // накладка-звёздочка в .board-frame (перерисовка клеток её не рвёт)
  let captureTimer = 0;

  // --- фантастические фигуры и вспышка взятия (работа 3D) ---

  function paintBoard(state) {
    const current = state || game.state;
    const boss = (current && current.boss) || selectedSlot || null;
    const decorated = pieces.applyBoard($('board'), boss ? boss.speciesId : 1);
    if (pendingCapture != null) {
      const square = pendingCapture;
      pendingCapture = null;
      if (current && current.viewPly === current.san.length) flashCapture(square);
    }
    return decorated;
  }

  function clearCaptureFlash() {
    clearTimeout(captureTimer);
    captureTimer = 0;
    if (captureOverlay && captureOverlay.parentNode) captureOverlay.parentNode.removeChild(captureOverlay);
    captureOverlay = null;
  }

  // Вспышка-звёздочка ≤ 400 мс (CSS .capture-flash); при prefers-reduced-motion не показываем.
  // board.render заменяет клетки (ответ босса «busy» и сам ход босса идут сразу после взятия),
  // поэтому накладка ставится в .board-frame поверх клетки взятой фигуры и переживает перерисовку.
  function flashCapture(square) {
    if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const boardEl = $('board');
    const frame = boardEl && boardEl.parentNode;
    const cell = boardEl ? boardEl.querySelector('[data-square="' + square + '"]') : null;
    if (!frame || !cell) return;
    clearCaptureFlash();
    const fr = frame.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    const mark = doc.createElement('span');
    mark.className = 'capture-flash';
    mark.dataset.square = String(square);
    mark.setAttribute('aria-hidden', 'true');
    mark.style.left = (cr.left - fr.left + frame.scrollLeft) + 'px';
    mark.style.top = (cr.top - fr.top + frame.scrollTop) + 'px';
    mark.style.width = cr.width + 'px';
    mark.style.height = cr.height + 'px';
    frame.appendChild(mark);
    captureOverlay = mark;
    captureTimer = setTimeout(clearCaptureFlash, 420);
  }

  // --- профиль: единственное место чтения и записи — Store ---

  function loadProfile() { return store.profile; }

  function saveProfile(next) { return store.update(next); }

  events.on('profileChanged', () => {
    if (!store.saved) setStatus('Хранилище переполнено.');
    renderProfile();
  });
  events.on('walletChanged', payload => setWallet(payload && typeof payload === 'object' ? payload.coins : payload));

  // --- мелкие помощники ---

  const coinIcon = () => '<svg class="coin" aria-hidden="true"><use href="#i-coin"/></svg>';
  const heroSrc = heroId => C.BaseModel.artSrc('hero-' + heroId);
  const bossSrc = boss => (C.BaseModel.bossArtSrc ? C.BaseModel.bossArtSrc(boss) : C.BaseModel.artSrc('boss-species-' + boss.speciesId));
  const prizeSrc = boss => (C.BaseModel.prizeArtSrc ? C.BaseModel.prizeArtSrc(boss) : bossSrc(boss));

  function starIcons(count) {
    let out = '';
    for (let i = 0; i < 3; i++) out += '<svg class="star' + (i < count ? ' on' : '') + '" aria-hidden="true"><use href="#i-star"/></svg>';
    return out;
  }

  function currentHero() {
    return HEROES[loadProfile().heroId - 1] || HEROES[0];
  }

  function setStatus(text) { $('settings-status').textContent = text || ''; }
  function setNote(id, text) { $(id).textContent = text || ''; }

  // --- кошелёк ---

  function setWallet(coins) {
    const value = Math.max(0, Math.trunc(Number(coins) || 0));
    const changed = walletShown !== null && walletShown !== value;
    for (const node of doc.querySelectorAll('[data-wallet]')) {
      const out = node.querySelector('[data-wallet-count]');
      if (out) out.textContent = String(value);
      if (changed) {
        node.classList.remove('pop');
        void node.offsetWidth;
        node.classList.add('pop');
      }
    }
    walletShown = value;
  }

  // --- мини-цели и экран итога ---

  const MINI_GOALS = {
    capture2: { icon: 'i-pawn', label: 'Съесть две фигуры' },
    castle: { icon: 'i-home', label: 'Сделать рокировку' },
    check: { icon: 'i-spark', label: 'Поставить шах' },
    promote: { icon: 'i-promote', label: 'Провести пешку в ферзи' }
  };
  const RESULT_TITLES = { win: 'Победа!', draw: 'Ничья!', loss: 'Ты играл по-настоящему!' };
  const flashedGoals = new Set();

  function renderMiniGoals(state) {
    const box = $('mini-goals');
    const goals = state && Array.isArray(state.mini) ? state.mini : [];
    if (!box || !goals.length) return;
    const fragment = doc.createDocumentFragment();
    for (const goal of goals) {
      const meta = MINI_GOALS[goal.id] || { icon: 'i-star', label: 'Мини-цель' };
      const node = doc.createElement('span');
      node.className = 'mini-goal' + (goal.done ? ' done' : '');
      node.dataset.goal = goal.id;
      node.title = meta.label;
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', 'Мини-цель: ' + meta.label + (goal.done ? ' — выполнено' : ' — ещё не выполнено'));
      node.innerHTML = icon(meta.icon);
      if (flashedGoals.has(goal.id)) {
        node.classList.add('flash');
        // Второй рендер в том же такте заменяет узлы — снимаем вспышку по таймеру, а не вместе с узлом.
        setTimeout(() => {
          flashedGoals.delete(goal.id);
          for (const current of box.querySelectorAll('.mini-goal.flash')) {
            if (current.dataset.goal === goal.id) current.classList.remove('flash');
          }
        }, 300);
      }
      fragment.append(node);
    }
    box.replaceChildren(fragment);
  }

  // Точка элемента в координатах холста монеток.
  function pointOf(element) {
    if (!element) return undefined;
    const box = element.getBoundingClientRect();
    if (!box.width && !box.height) return undefined;
    const layer = $('coins-canvas').getBoundingClientRect();
    return { x: box.left + box.width / 2 - layer.left, y: box.top + box.height / 2 - layer.top };
  }

  function resultTexts(result) {
    const summary = result.summary;
    return {
      title: RESULT_TITLES[summary.result] || 'Итог',
      reason: C.DrawReasons[summary.reason] ||
        (summary.result === 'win' ? 'Мат! Ты победил!' : 'Мат. Ещё раз?')
    };
  }

  // При поражении заголовок — реплика друга с трибуны (ТЗ §9.1); до этапа 4 она без голоса, но с жетоном друга.
  function friendFor(heroId) {
    const fighter = HEROES.find(hero => hero.id === Number(heroId)) || HEROES[0];
    return HEROES[fighter.id % HEROES.length] || HEROES[0];
  }

  function applyResultTexts(result) {
    const texts = resultTexts(result);
    const allWon = result && result.summary && result.summary.result === 'win' && allBossesWon(loadProfile());
    $('result-title').textContent = allWon ? 'Ты чемпион!' : texts.title;
    $('result-reason').textContent = allWon ? 'Все боссы побеждены!' : texts.reason;
    const friend = $('result-friend');
    if (!friend) return;
    const isLoss = result.summary.result === 'loss';
    // У SVG-элемента нет свойства hidden — только атрибут.
    friend.toggleAttribute('hidden', !isLoss);
    if (friend.parentNode) friend.parentNode.classList.toggle('is-friend', isLoss);
    if (isLoss) {
      const own = friendFor(result.summary.heroId);
      friend.dataset.hero = String(own.id);
      friend.src = heroSrc(own.id);
      friend.alt = own.name;
      friend.setAttribute('aria-label', 'Друг ' + own.name + ': ' + texts.title);
    }
  }

  function renderResult(result) {
    if (!result || !result.summary) return;
    const summary = result.summary;
    const award = result.award;
    const stars = award ? award.stars : 0;
    applyResultTexts(result);
    const starBox = $('result-stars');
    starBox.innerHTML = starIcons(stars);
    starBox.setAttribute('aria-label', 'Звёзды: ' + stars + ' из 3');

    const rows = [];
    if (award) {
      const coins = award.coins;
      if (coins.result > 0) rows.push([summary.result === 'win' ? 'За победу' : summary.result === 'draw' ? 'За ничью' : 'За бой', coins.result]);
      if (coins.premium > 0) rows.push(['Дебютная премия', coins.premium]);
      if (coins.confused > 0) rows.push(['Каприз: босс растерялся', coins.confused]);
      if (coins.mini > 0) rows.push(['Задания боя', coins.mini]);
      if (Number(coins.names) > 0) rows.push(['Новые имена', coins.names]);
    }
    if (result.consolation > 0) rows.push(['Утешительный сундук', result.consolation]);
    const box = $('result-breakdown');
    box.replaceChildren();
    if (rows.length) {
      const total = rows.reduce((sum, row) => sum + row[1], 0);
      for (const [name, value] of rows.concat([['Всего', total]])) {
        const row = doc.createElement('div');
        row.className = 'row';
        const label = doc.createElement('span');
        label.className = 'name';
        label.textContent = name;
        const price = doc.createElement('span');
        price.className = 'price';
        price.innerHTML = coinIcon();
        price.append(doc.createTextNode(String(value)));
        row.append(label, price);
        box.append(row);
      }
    }
    if (result.undo) {
      const badge = doc.createElement('p');
      badge.className = 'badge';
      badge.textContent = 'С возвратом';
      box.append(badge);
    }

    const trophyBox = $('result-trophy');
    trophyBox.replaceChildren();
    const boss = award && award.trophy ? C.Bosses.byId(award.trophy) : null;
    if (boss) {
      trophyBox.innerHTML = '<div class="trim"></div><div class="body">' +
        '<img class="token prize-art" alt="" src="' + prizeSrc(boss) + '">' +
        '<div><h2>Новый трофей!</h2><p>' + boss.name + '</p></div></div>';
    }
    // Работа 4F-1 (B-4/B-2): новые названия партии и взрослая кнопка промотки.
    const namesEl = $('result-names');
    const names = Array.isArray(result.newNames) ? result.newNames : [];
    if (namesEl) {
      namesEl.hidden = names.length === 0;
      namesEl.textContent = names.length ? 'Имена: ' + names.slice(0, 3).join(', ') : '';
      namesEl.setAttribute('aria-label', 'Новые названия: ' + (names.join(', ') || 'нет'));
    }
    const replayBtn = $('result-replay');
    if (replayBtn) replayBtn.hidden = !lock.isUnlocked();
    // Работа 4F-2: «Разобрать» — детский экран доступен всегда, нужна запись партии в журнале.
    // Совсем короткие партии не предлагаем разбирать: движку нечего оценивать, а точность 0% пугает.
    const analyzeBtn = $('result-analyze');
    if (analyzeBtn) analyzeBtn.hidden = !resultHasRecord(summary) || !analysisEnough(summary);
    resultRendered = true;
  }

  const MIN_ANALYSIS_PLIES = 4;
  function sanCountOf(value) {
    if (Array.isArray(value)) return value.filter(san => typeof san === 'string' && san).length;
    return String(value || '').trim().split(/\s+/).filter(Boolean).length;
  }
  function analysisEnough(summary) {
    return !!summary && sanCountOf(summary.san) >= MIN_ANALYSIS_PLIES;
  }

  // Работа 4F-2: запись журнала для этой партии (по summary.id), если она уже применена.
  function resultHasRecord(summary) {
    if (!summary || summary.id === undefined || summary.id === null) return false;
    const rows = Array.isArray(loadProfile().journal) ? loadProfile().journal : [];
    return rows.some(row => row && String(row.id) === String(summary.id));
  }

  function recordById(id) {
    const rows = Array.isArray(loadProfile().journal) ? loadProfile().journal : [];
    return rows.filter(row => row && String(row.id) === String(id))[0] || null;
  }

  function resultOrigin() {
    const trophy = $('result-trophy');
    if (trophy && trophy.childElementCount) return pointOf(trophy);
    return pointOf($('result-title'));
  }

  function clearResultDelay() {
    if (resultDelayTimer) { root.clearTimeout(resultDelayTimer); resultDelayTimer = 0; }
    resultPending = false;
  }

  // --- сохранение незавершённой партии и продолжение после выхода ---

  function resumeBoss(snapshot) {
    if (!snapshot || snapshot.v !== 1) return null;
    const id = Number(snapshot.bossId);
    if (!Number.isInteger(id)) return null;
    return C.Bosses && typeof C.Bosses.byId === 'function' ? C.Bosses.byId(id) : null;
  }

  function loadSavedGame() {
    let raw = null;
    try { raw = storage && typeof storage.loadResume === 'function' ? storage.loadResume() : null; } catch (error) { raw = null; }
    if (!raw || raw.v !== 1 || !raw.game || typeof raw.game !== 'object' || raw.game.v !== 1) return null;
    const boss = resumeBoss(raw);
    if (!boss || Number(raw.game.bossId) !== Number(boss.id)) return null;
    if (!Array.isArray(raw.game.san)) return null;
    return raw;
  }

  function writeSavedGame(next) {
    savedGame = next || null;
    try {
      if (savedGame && storage && typeof storage.saveResume === 'function') storage.saveResume(savedGame);
      else if (!savedGame && storage && typeof storage.clearResume === 'function') storage.clearResume();
    } catch (error) { /* хранилище не должно ломать игру */ }
    refreshResumeUi();
    return savedGame;
  }

  function persistCurrentGame() {
    if (!game || !game.state || game.state.phase !== 'playing') return null;
    const gameSnap = typeof game.snapshot === 'function' ? game.snapshot() : null;
    if (!gameSnap || !gameSnap.bossId || !Array.isArray(gameSnap.san) || !gameSnap.san.length) {
      if (savedGame) writeSavedGame(null);
      return null;
    }
    const wrapper = {
      v: 1, savedAt: Date.now(), bossId: gameSnap.bossId, sanCount: gameSnap.san.length,
      game: gameSnap,
      session: session && typeof session.sessionMeta === 'function' ? session.sessionMeta() : {}
    };
    savedGame = wrapper;
    try { if (storage && typeof storage.saveResume === 'function') storage.saveResume(wrapper); } catch (error) { /* не критично */ }
    refreshResumeUi();
    return wrapper;
  }

  function refreshResumeUi() {
    const boss = savedGame ? resumeBoss(savedGame) : null;
    const show = !!(boss && savedGame);
    const button = $('btn-resume');
    if (button) {
      button.hidden = !show;
      if (show) {
        button.setAttribute('aria-label', 'Продолжить бой: ' + boss.name);
        button.title = 'Бой с боссом: ' + boss.name;
      } else {
        button.removeAttribute('aria-label');
        button.removeAttribute('title');
      }
    }
    const fight = $('faceoff-fight');
    if (fight) {
      const same = !!(show && selectedSlot && Number(selectedSlot.id) === Number(savedGame.bossId));
      fight.textContent = same ? 'Продолжить' : 'В бой!';
      fight.setAttribute('aria-label', same && selectedSlot ? 'Продолжить бой: ' + selectedSlot.name : 'В бой!');
    }
  }

  function resumeSavedFight() {
    const saved = savedGame || loadSavedGame();
    if (!saved) { refreshResumeUi(); return false; }
    const boss = resumeBoss(saved);
    if (!boss || !saved.game) { writeSavedGame(null); return false; }
    if (session && typeof session.restoreMeta === 'function') session.restoreMeta(saved.session || {});
    selectedSlot = boss;
    const state = typeof game.restore === 'function' ? game.restore(saved.game, boss) : null;
    if (!state) {
      if (session && typeof session.restoreMeta === 'function') session.restoreMeta({});
      writeSavedGame(null);
      if (base) base.note('Партия не открылась.');
      return false;
    }
    selectedSlot = boss;
    screens.show('game');
    events.emit('message', 'Продолжаем бой!');
    refreshResumeUi();
    return true;
  }

  // «Пропустить» и «Назад» в автоматическом разборе после мата возвращают на итог.
  function analysisGoBack() {
    if (analysisAutoReturn) {
      analysisAutoReturn = false;
      screens.show('result', { push: false });
      if (lastResult) session.celebrate(resultOrigin());
      return;
    }
    screens.back();
  }

  function mateAnalysisRecord(state) {
    if (!state || !state.result || state.result.reason !== 'mate' || !analysisScreen) return null;
    const summary = lastResult && lastResult.summary;
    if (!summary || summary.reason !== 'mate' || !analysisEnough(summary) || !resultHasRecord(summary)) return null;
    return recordById(summary.id) || null;
  }

  // Каждый ход (и пауза «босс думает») сохраняет незавершённую партию; конец партии — очищает.
  events.on('stateChanged', state => {
    if (!state) return;
    if (state.phase === 'playing') persistCurrentGame();
    else if (state.phase === 'finished' && savedGame) writeSavedGame(null);
  });

  // --- отрисовка по профилю ---

  function renderProfile() {
    const p = loadProfile();
    renderHeroes(p);
    hall.render();
    base.render();
    renderMap(p);
    renderFaceoff(p);
    renderSettings(p);
    wardrobe.render();
    shopScreen.render();
    $('board').classList.toggle('fantastic', !!p.settings.uglyPieces);
    // Палитра поля и стиль фигур: настройки → любая доска (бой, загон, просмотр, предпросмотр).
    const BoardStyle = C.BoardStyle;
    const settings = p.settings || {};
    const boardEl = $('board');
    if (boardEl) {
      if (BoardStyle) BoardStyle.applyTo(boardEl, settings.boardTheme);
      else boardEl.dataset.theme = 'confetti';
    }
    if (BoardStyle) BoardStyle.setActiveTheme(settings.boardTheme);
    const styleId = BoardStyle ? BoardStyle.pieceStyle(settings.pieceStyle) : 'classic';
    const styleChanged = C.Pieces && typeof C.Pieces.setStyle === 'function' ? C.Pieces.setStyle(styleId) : false;
    // 3D: переключатель «фантастические фигуры» применяется к уже нарисованной доске без перезагрузки.
    paintBoard(game.state);
    if (styleChanged && game.state && boardEl) {
      if (typeof board.invalidate === 'function') board.invalidate();
      board.render(game.state);
    }
  }

  // Цвет героя (перекраска из гардероба) — hue-rotate через CSS-переменную --hue на жетоне-спрайте.
  function heroHue(p, heroId, baseColor) {
    const outfit = C.BaseModel.getOutfit(p, heroId);
    const item = outfit.color ? C.Shop.byId(outfit.color) : null;
    return C.BaseModel.colorRotation(item, baseColor);
  }

  function renderHeroes(p) {
    const hero = HEROES[p.heroId - 1] || HEROES[0];
    for (const node of doc.querySelectorAll('.token[data-hero]')) {
      const own = HEROES[Number(node.dataset.hero) - 1];
      if (!own) continue;
      node.src = heroSrc(own.id);
      if (node.id !== 'wardrobe-hero') node.style.setProperty('--hue', heroHue(p, own.id, own.color) + 'deg');
    }
    // #wardrobe-hero рисует сам гардероб: там выбранный герой, а не тот, кто идёт в бой.
    for (const id of ['faceoff-hero', 'game-hero']) {
      const node = $(id);
      if (!node) continue;
      node.src = heroSrc(hero.id);
      node.dataset.hero = String(hero.id);
      if (id === 'faceoff-hero') node.alt = hero.name;
      node.setAttribute('aria-label', hero.name);
    }
  }

  function allBossesWon(profile) {
    return !!profile && Array.isArray(profile.trophies) && profile.trophies.length >= C.Bosses.slots.length;
  }

  function mapNextGoal(profile) {
    const totalNames = C.Names && Number(C.Names.count) > 0 ? Number(C.Names.count) : 359;
    const saved = p => (p && p.names && typeof p.names === 'object' ? p.names : {});
    const names = saved(profile);
    const ownedNames = Object.keys(names).filter(name => names[name]).length;
    if (ownedNames < totalNames) {
      return { text: 'Открыть все названия: ' + ownedNames + ' из ' + totalNames + '.', action: 'album', button: 'Альбом' };
    }
    const totalPuzzles = C.ZoneModel && Number(C.ZoneModel.PUZZLE_TOTAL) > 0 ? Number(C.ZoneModel.PUZZLE_TOTAL) : 90;
    const solved = C.ZoneModel && typeof C.ZoneModel.progress === 'function' ? C.ZoneModel.progress(profile).solved : 0;
    if (solved < totalPuzzles) {
      return { text: 'Решить все задачи: ' + solved + ' из ' + totalPuzzles + '.', action: 'zone', button: 'Загон' };
    }
    return { text: 'Все цели пройдены! Можно переиграть любой бой.', action: '', button: '' };
  }

  function renderMap(p) {
    const won = new Set(p.trophies);
    const next = C.Bosses.recommended(p.trophies);
    const allWon = allBossesWon(p);
    const finale = $('map-finale');
    if (finale) {
      finale.hidden = !allWon;
      if (allWon) {
        const stars = Object.keys(p.stars || {}).reduce((sum, id) => sum + Math.max(0, Math.min(3, Number(p.stars[id]) || 0)), 0);
        const goal = mapNextGoal(p);
        $('map-finale-text').textContent = 'Звёзды: ' + stars + ' из 150. ' + goal.text;
        const go = $('map-finale-go');
        go.hidden = !goal.action;
        go.textContent = goal.button;
        if (goal.action) go.dataset.go = goal.action; else delete go.dataset.go;
      }
    }
    $('map-hint').textContent = allWon
      ? 'Все боссы побеждены! Можно переиграть любого или выбрать новую цель.'
      : 'Ярусы идут от простого к сложному. Прыгающий слот с красной точкой — следующий бой, который советует Молотуша.';
    const fragment = doc.createDocumentFragment();
    for (let tier = 1; tier <= 5; tier++) {
      const row = doc.createElement('div');
      row.className = 'tier';
      const name = doc.createElement('div');
      name.className = 'tier-name';
      name.textContent = 'Ярус ' + tier;
      const slots = doc.createElement('div');
      slots.className = 'tier-slots';
      for (let index = 1; index <= 10; index++) {
        const boss = C.Bosses.byId((tier - 1) * 10 + index);
        const beaten = won.has(boss.id);
        const isNext = !!next && next.id === boss.id;
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'slot' + (beaten ? ' beaten' : '') + (isNext ? ' next' : '');
        button.dataset.slotId = String(boss.id);
        button.dataset.bossTier = String(boss.tier);
        button.title = boss.name + ' · ярус ' + boss.tier + (beaten ? ' · побеждён' : isNext ? ' · рекомендую' : '');
        button.setAttribute('aria-label', boss.name + (beaten ? ', побеждён' : isNext ? ', рекомендую' : ''));
        button.innerHTML = '<span class="num">' + String(boss.id).padStart(2, '0') + '</span>' +
          '<img class="token" alt="" src="' + bossSrc(boss) + '">' +
          '<span class="slot-name">' + escHtml(boss.species) + '</span>' +
          '<span class="stars">' + starIcons(p.stars[boss.id] || 0) + '</span>';
        slots.append(button);
      }
      row.append(name, slots);
      fragment.append(row);
    }
    $('map-rows').replaceChildren(fragment);
    $('map-progress').textContent = 'Побеждено: ' + p.trophies.length;
  }

  function renderFaceoff(p) {
    const boss = selectedSlot;
    if (!boss) return;
    $('faceoff-name').textContent = boss.name;
    $('faceoff-tier').textContent = 'Ярус ' + boss.tier;
    $('faceoff-color').textContent = boss.color === 'w' ? 'Белые' : 'Чёрные';
    const opening = C.Openings.lines.find(line => line.id === boss.openingId);
    $('faceoff-opening').textContent = opening ? 'Любимый дебют: ' + opening.name : '';
    $('faceoff-opening-note').textContent = opening && opening.nickname ? opening.nickname : '';
    $('faceoff-temper').textContent = boss.temper;
    $('faceoff-banner').textContent = 'РАУНД ' + boss.tier + ' — БОЙ!';
    $('faceoff-boss').src = bossSrc(boss);
    $('faceoff-boss').dataset.bossTier = String(boss.tier);
    $('faceoff-boss').setAttribute('aria-label', boss.name);
    const stars = p.stars[boss.id] || 0;
    $('faceoff-stars').innerHTML = starIcons(stars);
    $('faceoff-stars').setAttribute('aria-label', 'Звёзды: ' + stars + ' из 3');
    refreshResumeUi();
  }

  // Знакомство перед боем: возглас, выход врага, имя и характер, разбор любимого дебюта.
  const BRIEF_PAUSE_MS = 1060;
  const BRIEF_FALLBACK_MS = 1900;
  const DEMO_START_MS = 1125;
  const DEMO_STEP_MS = 1375;
  let briefTimers = [];
  let briefToken = 0;
  let stopActiveDemo = null;
  let currentStepHold = null;

  function escHtml(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function setHiddenNode(node, hidden) {
    if (!node) return;
    if ('hidden' in node) node.hidden = !!hidden;
    else node.setAttribute('aria-hidden', hidden ? 'true' : 'false');
  }

  function clearFaceoffBrief() {
    briefToken += 1;
    for (const timer of briefTimers) clearTimeout(timer);
    briefTimers = [];
    if (stopActiveDemo) { stopActiveDemo(); stopActiveDemo = null; }
    currentStepHold = null;
    setHiddenNode($('faceoff-next'), true);
    clearSpeechQueue();
    if (dialogue) { try { dialogue.cancelSpeech(); } catch (error) { /* голос не ломает экран */ } }
  }

  function briefLater(ms, action) {
    const token = briefToken;
    const timer = setTimeout(() => {
      briefTimers = briefTimers.filter(item => item !== timer);
      if (token === briefToken) action();
    }, ms);
    briefTimers.push(timer);
  }

  function showFaceoffStage(stage) {
    const boss = selectedSlot;
    const screen = $('faceoff');
    if (!boss || !screen) return;
    screen.dataset.brief = stage;
    const ready = stage === 'ready';
    const openingStage = stage === 'opening' || stage === 'friend-opening';
    const info = screen.querySelector ? screen.querySelector('.foe-info') : null;
    setHiddenNode($('faceoff-hero'), openingStage);
    setHiddenNode($('faceoff-boss'), stage === 'cheer' || openingStage);
    setHiddenNode(screen.querySelector ? screen.querySelector('.versus') : null, stage === 'cheer' || openingStage);
    setHiddenNode(info, stage === 'cheer' || stage === 'enemy' || openingStage);
    setHiddenNode($('faceoff-opening'), stage === 'cheer' || stage === 'enemy' || stage === 'brief');
    setHiddenNode($('faceoff-opening-note'), stage === 'cheer' || stage === 'enemy' || stage === 'brief');
    setHiddenNode($('faceoff-demo'), !openingStage);
    setHiddenNode($('faceoff-brief'), ready);
    setHiddenNode($('faceoff-skip'), ready);
    setHiddenNode($('faceoff-next'), true);
    setHiddenNode($('faceoff-banner'), !ready);
    const fight = $('faceoff-fight');
    setHiddenNode(fight, !ready);
    if (fight) fight.disabled = !ready;
  }

  // Показ реплики в карточке брифа; onEnd зовётся по реальному окончанию речи, если браузер его сообщает.
  function showFaceoffLine(line, onEnd) {
    if (!line) return null;
    if (!rememberPhrase(line)) return null;
    const speaker = line.speaker || ({ host: 'Молотуша', foe: 'Босс', friend: 'Друг', hero: 'Герой' })[line.role] || '';
    const caption = line.clean || String(line.text || '').replace(/\+/g, '');
    if ($('faceoff-brief-speaker')) $('faceoff-brief-speaker').textContent = speaker;
    if ($('faceoff-brief-text')) $('faceoff-brief-text').textContent = caption;
    if ($('faceoff-brief')) $('faceoff-brief').setAttribute('aria-label', [speaker, caption].filter(Boolean).join('. '));
    const settings = loadProfile().settings || {};
    if (settings.sound === false || !settings.voice) return null;
    if (dialogue) {
      try {
        dialogue.cancelSpeech();
        return dialogue.speakLine(line, { onEnd: onEnd });
      } catch (error) { /* голос не ломает бриф */ return null; }
    }
    speak(caption, true);
    return 'speak';
  }

  function faceoffBriefLine(kind, ctx) {
    if (!dialogue) return null;
    try { return dialogue.pick(kind, ctx); } catch (error) { return null; }
  }

  function briefCustomLine(id, speaker, voice, text, role) {
    return { id: id, kind: 'brief', role: role || 'host', speaker: speaker, voice: voice, text: text, clean: text };
  }

  function estimateSpeechMs(line) {
    const text = String((line && (line.clean || line.text)) || '').replace(/\+/g, '').replace(/\s+/g, ' ').trim();
    if (!text) return 1200;
    const key = line && line.voice;
    const voice = C.Lines && typeof C.Lines.voiceFor === 'function' ? C.Lines.voiceFor(key) : null;
    const rate = voice && Number(voice.rate) > 0 ? Number(voice.rate) : 1;
    const pauses = (text.match(/[.,!?;:—–]/g) || []).length * 220;
    return Math.max(1500, Math.round((text.length * 78 + pauses) / Math.max(0.6, rate)));
  }

  function openingMainBranch(opening) {
    if (!opening) return { name: '', moves: [] };
    if (C.AtlasData && typeof C.AtlasData.mainBranch === 'function') {
      try {
        const main = C.AtlasData.mainBranch(opening);
        if (main && Array.isArray(main.moves)) return { name: main.name || '', moves: main.moves.slice(0, 12) };
      } catch (error) { /* фолбэк ниже */ }
    }
    const branches = Array.isArray(opening.branches) ? opening.branches : [];
    let best = null;
    for (const branch of branches) {
      if (!branch) continue;
      if (!best || (Number(branch.weight) || 0) > (Number(best.weight) || 0)) best = branch;
    }
    return {
      name: best && best.name ? best.name : '',
      moves: best && Array.isArray(best.moves) ? best.moves.slice(0, 12) : []
    };
  }

  function hintWord(count) {
    const n = Math.max(0, Math.trunc(Number(count) || 0));
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'подсказку';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'подсказки';
    return 'подсказок';
  }

  function plannedAdviceLimit() {
    const profile = loadProfile() || {};
    const heroId = Number(profile.heroId) || 1;
    const base = C.LIMITS && Number.isFinite(Number(C.LIMITS.advices)) ? Number(C.LIMITS.advices) : 5;
    const slots = Math.max(0, Math.trunc(Number(profile.adviceSlots) || 0));
    const day = session && typeof session.today === 'function' ? session.today() : '';
    const fed = profile.fed && day && profile.fed[heroId] === day ? 1 : 0;
    let bonus = 0;
    if (tutorial && typeof tutorial.fightOptions === 'function') {
      const opts = tutorial.fightOptions();
      const value = opts && Number(opts.adviceBonus);
      if (Number.isFinite(value) && value > 0) bonus = Math.trunc(value);
    }
    return Math.max(0, base + slots + fed + bonus);
  }

  function openingIdea(opening) {
    if (!opening) return null;
    const map = C.AtlasData && C.AtlasData.IDEA ? C.AtlasData.IDEA : null;
    const idea = map ? map[opening.id] : null;
    return idea && typeof idea === 'object' ? idea : null;
  }

  function openingSides(opening) {
    if (!opening) return null;
    const map = C.AtlasData && C.AtlasData.SIDES ? C.AtlasData.SIDES : null;
    const sides = map ? map[opening.id] : null;
    return sides && typeof sides === 'object' ? sides : null;
  }

  function sidesSpeech(sides) {
    if (!sides) return '';
    const parts = [];
    if (sides.pro) parts.push('Сильные стороны: ' + sides.pro);
    if (sides.con) parts.push('Слабые стороны: ' + sides.con);
    return parts.length ? ' ' + parts.join(' ') : '';
  }

  function openingBriefLine(opening, idea, ctx) {
    const corpus = opening ? faceoffBriefLine('opening', ctx) : null;
    const base = corpus ? (corpus.clean || String(corpus.text || '').replace(/\+/g, '')) : '';
    const fallback = opening
      ? 'Любимый дебют: ' + opening.name + (opening.nickname ? ' — ' + opening.nickname : '') + '.'
      : 'Любимый дебют пока неизвестен.';
    const ideaText = idea && idea.full ? ' ' + idea.full : '';
    const demoId = opening ? 'host_opening_demo_' + opening.id : 'host_opening_demo_0';
    return briefCustomLine(demoId, 'Молотуша', 'host', (base || fallback) + ideaText + sidesSpeech(openingSides(opening)));
  }

  function demoLineText(san, ply) {
    const moves = Array.isArray(san) ? san.slice(0, Math.max(0, Math.min(san.length, Number(ply) || 0))) : [];
    let out = '';
    for (let i = 0; i < moves.length; i += 1) {
      if (i % 2 === 0) out += (out ? ' ' : '') + (i / 2 + 1) + '. ' + moves[i];
      else out += ' ' + moves[i];
    }
    return out;
  }

  function startOpeningDemo(demo) {
    const box = $('faceoff-demo');
    const config = demo || {};
    const opening = config.opening;
    const main = config.main || { name: '', moves: [] };
    const idea = config.idea || openingIdea(opening);
    const sides = config.sides || openingSides(opening);
    if (!box || !opening) return;
    if (stopActiveDemo) { stopActiveDemo(); stopActiveDemo = null; }
    const san = Array.isArray(main.moves) ? main.moves.slice(0, 12) : [];
    const orientation = config.orientation || 'w';
    const title = config.title || ('Любимый дебют: ' + opening.name);
    box.innerHTML =
      '<div class="faceoff-demo-stage">' +
        '<div class="faceoff-demo-board" id="faceoff-demo-board"></div>' +
        '<div class="faceoff-demo-controls board-dock" role="group" aria-label="Промотка дебюта">' +
          '<button class="btn round tiny" type="button" data-demo="prev" aria-label="Предыдущий ход"><span aria-hidden="true">‹</span></button>' +
          '<button class="btn tiny" type="button" data-demo="auto" aria-pressed="true">Пауза</button>' +
          '<button class="btn round tiny" type="button" data-demo="next" aria-label="Следующий ход"><span aria-hidden="true">›</span></button>' +
          '<button class="btn tiny" type="button" data-demo="repeat">Повторить</button>' +
          '<span class="pill faceoff-demo-count" id="faceoff-demo-count" role="status"></span>' +
        '</div>' +
      '</div>' +
      '<div class="faceoff-demo-info">' +
        '<h3 class="faceoff-demo-title">' + escHtml(title) + '</h3>' +
        (main && main.name ? '<p class="faceoff-demo-branch">' + escHtml(main.name) + '</p>' : '') +
        '<p class="faceoff-demo-moves" id="faceoff-demo-moves"></p>' +
        (idea && idea.full ? '<p class="faceoff-demo-idea"><b>Идея</b>' + escHtml(idea.full) + '</p>' : '') +
        (sides && sides.pro ? '<p class="faceoff-demo-idea faceoff-demo-pro"><b>Сильные стороны</b>' + escHtml(sides.pro) + '</p>' : '') +
        (sides && sides.con ? '<p class="faceoff-demo-idea faceoff-demo-con"><b>Слабые стороны</b>' + escHtml(sides.con) + '</p>' : '') +
      '</div>';
    const Board = C.ReplayBoard;
    if (!Board || !san.length) return;
    const built = Board.positions(C.Chess, san);
    let ply = 0;
    let auto = true;
    let timer = 0;
    let stopped = false;
    const stopTimer = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    stopActiveDemo = () => {
      stopped = true;
      stopTimer();
      box.onclick = null;
    };
    const holdBrief = () => {
      if (currentStepHold && typeof currentStepHold.hold === 'function') currentStepHold.hold();
    };
    const paint = () => {
      const boardBox = $('faceoff-demo-board');
      const movesBox = $('faceoff-demo-moves');
      const countBox = $('faceoff-demo-count');
      const index = Math.max(0, Math.min(ply, built.list.length - 1));
      const position = built.list[index] || built.list[0];
      if (boardBox && position) {
        const last = index > 0 && built.list[index]
          ? { from: built.list[index].from, to: built.list[index].to } : null;
        const moveText = demoLineText(san, index);
        const label = opening.name + ': ' + (moveText || 'начало') + ', ' + Board.describe(position);
        boardBox.innerHTML = Board.html({
          board: position.board, fen: position.fen, orientation: orientation, last: last, label: label, size: 'md', coords: true
        });
      }
      if (movesBox) movesBox.textContent = demoLineText(san, ply) || 'Начало партии';
      if (countBox) countBox.textContent = ply + ' / ' + san.length;
      const prev = box.querySelector ? box.querySelector('[data-demo="prev"]') : null;
      const next = box.querySelector ? box.querySelector('[data-demo="next"]') : null;
      const autoBtn = box.querySelector ? box.querySelector('[data-demo="auto"]') : null;
      if (prev) prev.disabled = ply <= 0;
      if (next) next.disabled = ply >= san.length;
      if (autoBtn) {
        autoBtn.textContent = auto ? 'Пауза' : 'Само';
        autoBtn.setAttribute('aria-pressed', auto ? 'true' : 'false');
      }
    };
    const schedule = () => {
      stopTimer();
      if (stopped || !auto || ply >= san.length) return;
      const delay = ply === 0 ? DEMO_START_MS : DEMO_STEP_MS;
      timer = setTimeout(() => {
        timer = 0;
        if (stopped) return;
        if (ply < san.length) ply += 1;
        if (ply >= san.length) auto = false;
        paint();
        schedule();
      }, delay);
    };
    box.onclick = event => {
      const target = event && event.target && event.target.closest ? event.target.closest('[data-demo]') : null;
      if (!target || !box.contains(target)) return;
      const action = target.dataset.demo;
      holdBrief();
      if (action === 'prev') {
        auto = false;
        stopTimer();
        ply = Math.max(0, ply - 1);
        paint();
      } else if (action === 'next') {
        auto = false;
        stopTimer();
        ply = Math.min(san.length, ply + 1);
        paint();
      } else if (action === 'auto') {
        auto = !auto;
        if (auto) {
          if (ply >= san.length) ply = 0;
          paint();
          schedule();
        } else {
          stopTimer();
          paint();
        }
      } else if (action === 'repeat') {
        ply = 0;
        auto = true;
        paint();
        schedule();
      }
    };
    paint();
    schedule();
  }

  function briefStep(step) {
    const token = briefToken;
    const started = Date.now();
    showFaceoffStage(step.stage);
    const estimate = estimateSpeechMs(step.line);
    const minMs = Number(step.minMs) || 1400;
    let done = false;
    let held = false;
    let pendingNext = false;
    let fallbackId = null;
    const showNext = on => setHiddenNode($('faceoff-next'), !on);
    const goNext = () => {
      showNext(false);
      if (typeof step.after === 'function') step.after();
      if (step.next) step.next();
    };
    const scheduleNext = wait => {
      briefLater(wait, () => {
        if (token !== briefToken) return;
        if (held) { pendingNext = true; showNext(true); return; }
        goNext();
      });
    };
    const settle = wait => {
      if (held) { pendingNext = true; showNext(true); return; }
      scheduleNext(wait);
    };
    currentStepHold = {
      token: token,
      hold() {
        if (token !== briefToken) return;
        held = true;
        if (done) pendingNext = true;
        showNext(true);
      },
      release() {
        if (token !== briefToken) return;
        if (!held && !pendingNext) return;
        held = false;
        showNext(false);
        if (pendingNext || done) { pendingNext = false; goNext(); }
      }
    };
    if (typeof step.prepare === 'function') step.prepare();
    const finishSpeech = () => {
      if (done || token !== briefToken) return;
      done = true;
      if (fallbackId) {
        clearTimeout(fallbackId);
        briefTimers = briefTimers.filter(item => item !== fallbackId);
        fallbackId = null;
      }
      const elapsed = Date.now() - started;
      settle(Math.max(0, minMs - elapsed) + BRIEF_PAUSE_MS);
    };
    const mode = showFaceoffLine(step.line, finishSpeech);
    const spoken = mode === 'synth' || mode === 'voice' || mode === 'speak';
    if (spoken) {
      fallbackId = setTimeout(() => {
        if (done || token !== briefToken) return;
        done = true;
        briefTimers = briefTimers.filter(item => item !== fallbackId);
        fallbackId = null;
        const elapsed = Date.now() - started;
        settle(Math.max(0, Math.max(minMs, estimate + BRIEF_FALLBACK_MS) - elapsed) + BRIEF_PAUSE_MS);
      }, estimate + BRIEF_FALLBACK_MS);
      briefTimers.push(fallbackId);
    } else {
      done = true;
      settle(estimate + BRIEF_PAUSE_MS);
    }
  }

  function startFaceoffBrief() {
    const boss = selectedSlot;
    const screen = $('faceoff');
    if (!boss || !screen) return;
    clearFaceoffBrief();
    const token = briefToken;
    const hero = currentHero();
    const opening = C.Openings.lines.find(line => line.id === boss.openingId) || null;
    const main = openingMainBranch(opening);
    const idea = openingIdea(opening);
    const ctx = Object.assign(dialogCtx({}), {
      bossId: boss.speciesId, pair: boss.pair, heroId: hero.id, friendId: hero.id,
      temper: boss.temper, vsTemper: boss.temper, openingId: boss.openingId,
      tier: boss.tier, seed: 'brief-' + boss.id, session: 'brief-' + boss.id, ply: 0
    });
    if (dialogue) { try { dialogue.hide(); } catch (error) { /* старый субтитр не мешает */ } }
    let cheer = faceoffBriefLine('cheer', ctx);
    if (!cheer || cheer.id === 'host_mk_power') {
      cheer = briefCustomLine('brief_cheer_hero_' + hero.id, 'Молотуша', 'host', 'Вперёд, ' + hero.name + '! Ты справишься!');
    }
    const enemy = faceoffBriefLine('faceoff', ctx) || briefCustomLine('brief_enemy_' + boss.id, boss.name, 'foe-' + boss.speciesId, boss.name + ' выходит на бой!');
    const about = briefCustomLine('brief_about_' + boss.id, 'Молотуша', 'host',
      'Знакомься: ' + boss.name + '. Характер — ' + boss.temper + '.');
    const hintCount = plannedAdviceLimit();
    const hints = briefCustomLine('brief_hints_' + hintCount, 'Молотуша', 'host',
      'Друзья дадут тебе ' + hintCount + ' ' + hintWord(hintCount) + '.');
    const openingLine = openingBriefLine(opening, idea, ctx);
    const playerColor = boss.color === 'w' ? 'b' : 'w';
    const friendOpeningId = C.HeroBook && typeof C.HeroBook.favoriteLineId === 'function'
      ? C.HeroBook.favoriteLineId(hero.id, playerColor)
      : hero.id + (playerColor === 'b' ? 5 : 0);
    const friendOpening = C.Openings.lines.find(line => line.id === friendOpeningId) || null;
    const friendMain = openingMainBranch(friendOpening);
    const friendIdea = openingIdea(friendOpening);
    const friendSides = openingSides(friendOpening);
    const friendOpeningLine = friendOpening
      ? briefCustomLine('brief_friend_opening_' + hero.id + '_' + friendOpening.id, hero.name, 'hero-' + hero.id,
        'Мой любимый дебют — ' + friendOpening.name + '! ' +
        (friendOpening.nickname ? friendOpening.nickname + '. ' : '') +
        (friendIdea && friendIdea.full ? friendIdea.full : '') +
        sidesSpeech(friendSides), 'friend')
      : null;
    const steps = [
      { stage: 'cheer', line: cheer, minMs: 1700 },
      { stage: 'enemy', line: enemy, minMs: 2100 },
      { stage: 'brief', line: about, minMs: 2400 },
      { stage: 'brief', line: hints, minMs: 1600 },
      {
        stage: 'opening', line: openingLine, minMs: Math.max(5250, main.moves.length * DEMO_STEP_MS + DEMO_START_MS),
        prepare: () => startOpeningDemo({ opening: opening, main: main, idea: idea, sides: openingSides(opening), orientation: boss.color })
      }
    ];
    if (friendOpening && friendOpeningLine) {
      steps.push({
        stage: 'friend-opening', line: friendOpeningLine,
        minMs: Math.max(5250, friendMain.moves.length * DEMO_STEP_MS + DEMO_START_MS),
        prepare: () => startOpeningDemo({
          opening: friendOpening, main: friendMain, idea: friendIdea, sides: friendSides, orientation: playerColor,
          title: 'Любимый дебют друга: ' + friendOpening.name
        })
      });
    }
    const run = index => {
      if (token !== briefToken) return;
      if (index >= steps.length) {
        if (stopActiveDemo) { stopActiveDemo(); stopActiveDemo = null; }
        currentStepHold = null;
        showFaceoffStage('ready');
        return;
      }
      const step = Object.assign({}, steps[index]);
      step.next = () => run(index + 1);
      briefStep(step);
    };
    run(0);
  }

  function finishFaceoffBrief() {
    clearFaceoffBrief();
    showFaceoffStage('ready');
  }

  const DIFF_LEVELS_FALLBACK = [null,
    { skill: 5, depth: 6, miss: 0.10 }, { skill: 10, depth: 8, miss: 0.06 },
    { skill: 14, depth: 10, miss: 0.03 }, { skill: 18, depth: 13, miss: 0.01 }, { skill: 20, depth: 15, miss: 0 }];
  const DIFF_FIELDS = [
    { key: 'skill', label: 'Ум', title: 'Ум босса', min: 0, max: 20 },
    { key: 'depth', label: 'Глубина', title: 'Глубина расчёта', min: 1, max: 20 },
    { key: 'miss', label: 'Ошибки', title: 'Ошибки босса, %', min: 0, max: 30 }
  ];

  function difficultyLevel(tier) {
    const levels = (C && C.LEVELS) || (root.ChessKombat && root.ChessKombat.LEVELS) || DIFF_LEVELS_FALLBACK;
    return levels[tier] || DIFF_LEVELS_FALLBACK[tier] || DIFF_LEVELS_FALLBACK[1];
  }

  function difficultyDefaults(tier) {
    const level = difficultyLevel(tier);
    return { skill: level.skill, depth: level.depth, miss: Math.round((Number(level.miss) || 0) * 100) };
  }

  function difficultyClamp(value, min, max, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function bossDifficultyValues(p, boss) {
    const def = difficultyDefaults(boss && boss.tier);
    const d = p && p.settings && p.settings.difficulty;
    const row = d && d.bosses && typeof d.bosses === 'object' && boss ? d.bosses[String(boss.id)] : null;
    return {
      skill: difficultyClamp(row && row.skill, 0, 20, def.skill),
      depth: difficultyClamp(row && row.depth, 1, 20, def.depth),
      miss: difficultyClamp(row && row.miss, 0, 30, def.miss)
    };
  }

  function changedDifficultyCount(p) {
    const slots = C.Bosses && Array.isArray(C.Bosses.slots) ? C.Bosses.slots : [];
    const d = p && p.settings && p.settings.difficulty;
    if (!d || !d.bosses || typeof d.bosses !== 'object') return 0;
    let count = 0;
    for (const boss of slots) {
      if (!d.bosses[String(boss.id)]) continue;
      const def = difficultyDefaults(boss.tier);
      const values = bossDifficultyValues(p, boss);
      if (values.skill !== def.skill || values.depth !== def.depth || values.miss !== def.miss) count += 1;
    }
    return count;
  }

  function renderDifficultyMatrix(p) {
    const box = $('difficulty-matrix');
    if (!box) return;
    const slots = C.Bosses && Array.isArray(C.Bosses.slots) ? C.Bosses.slots : [];
    if (!slots.length) {
      box.innerHTML = '<p class="note">Список боссов пока недоступен.</p>';
      return;
    }
    const custom = !!(p.settings && p.settings.difficulty && p.settings.difficulty.enabled);
    let body = '';
    for (let tier = 1; tier <= 5; tier += 1) {
      const def = difficultyDefaults(tier);
      const group = slots.filter(slot => Number(slot.tier) === tier);
      if (!group.length) continue;
      body += '<tr class="difficulty-tier-row"><th colspan="4" scope="rowgroup">Ярус ' + tier +
        ' <span>по умолчанию: ум ' + def.skill + ' · глубина ' + def.depth + ' · ошибки ' + def.miss + '%</span></th></tr>';
      for (const boss of group) {
        const values = custom ? bossDifficultyValues(p, boss) : def;
        body += '<tr data-diff-boss="' + boss.id + '"><th scope="row">' + escHtml(boss.name) + '</th>';
        for (const field of DIFF_FIELDS) {
          body += '<td class="diff-cell"><input class="diff-input" type="number" inputmode="numeric" pattern="[0-9]*" step="1" min="' +
            field.min + '" max="' + field.max + '" value="' + values[field.key] + '" data-boss="' + boss.id +
            '" data-field="' + field.key + '" aria-label="' + escHtml(field.title + ': ' + boss.name) + '"' +
            (custom ? '' : ' disabled') + '></td>';
        }
        body += '</tr>';
      }
    }
    box.innerHTML = '<div class="difficulty-table-wrap"><table class="difficulty-table"><thead><tr><th scope="col">Босс</th>' +
      DIFF_FIELDS.map(field => '<th scope="col" title="' + escHtml(field.title + ' (' + field.min + '–' + field.max + ')') + '">' +
        escHtml(field.label) + '</th>').join('') +
      '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderDifficultySummary(p) {
    const d = p && p.settings && p.settings.difficulty;
    const custom = !!(d && d.enabled);
    const changed = changedDifficultyCount(p);
    if ($('difficulty-summary')) {
      $('difficulty-summary').textContent = custom
        ? (changed
          ? 'Сейчас: своя матрица — изменено боссов: ' + changed + ' из 50.'
          : 'Сейчас: своя матрица — все значения как по умолчанию.')
        : 'Сейчас: обычная, по ярусам — ум 5→20, глубина 6→15, ошибки 10%→0%.';
    }
    if ($('difficulty-reset')) $('difficulty-reset').disabled = changed === 0;
  }

  function renderSettings(p) {
    const versionNode = $('settings-version');
    if (versionNode) versionNode.textContent = 'Версия ' + (C.Version || '');
    $('set-voice').setAttribute('aria-checked', p.settings.voice ? 'true' : 'false');
    $('set-sound').setAttribute('aria-checked', p.settings.sound ? 'true' : 'false');
    const volume = Math.round((p.settings.volume === undefined ? 1 : p.settings.volume) * 100);
    const volumeInput = $('set-volume');
    volumeInput.value = String(volume);
    volumeInput.disabled = !p.settings.sound;
    $('set-volume-value').textContent = volume + '%';
    $('set-ugly').setAttribute('aria-checked', p.settings.uglyPieces ? 'true' : 'false');
    $('game-pieces').checked = !!p.settings.uglyPieces;
    $('set-backdrops').setAttribute('aria-checked', p.settings.randomBackdrops ? 'true' : 'false');
    if ($('set-eval')) $('set-eval').setAttribute('aria-checked', p.settings.showEval !== false ? 'true' : 'false');
    const d = Object.assign({ enabled: false, bosses: {} }, p.settings.difficulty || {});
    const custom = !!d.enabled;
    if ($('set-custom-diff')) $('set-custom-diff').setAttribute('aria-checked', custom ? 'true' : 'false');
    const matrix = $('difficulty-matrix');
    const active = doc.activeElement;
    const editing = matrix && active && typeof matrix.contains === 'function' && matrix.contains(active);
    if (matrix && !editing) renderDifficultyMatrix(p);
    renderDifficultySummary(p);
    renderBoardStyleSettings(p);
  }

  // Настройки → «Доска и фигуры»: свободные спокойные палитры, купленные темы магазина,
  // три набора фигур и живой предпросмотр, который меняется сразу по нажатию.
  function renderBoardStyleSettings(p) {
    const BoardStyle = C.BoardStyle;
    const themesBox = $('board-theme-options');
    const piecesBox = $('piece-style-options');
    const preview = $('board-style-preview');
    if (!BoardStyle || !themesBox || !piecesBox) return;
    const settings = p && p.settings ? p.settings : {};
    const current = BoardStyle.resolveTheme(settings.boardTheme);
    const styleId = BoardStyle.pieceStyle(settings.pieceStyle);

    const options = BoardStyle.THEMES.map(theme => {
      const resolved = BoardStyle.resolveTheme(theme.id);
      return { value: theme.id, name: theme.name, light: resolved.light, dark: resolved.dark, lightBg: resolved.lightBg, darkBg: resolved.darkBg };
    });
    const shopItems = C.Shop && Array.isArray(C.Shop.items) ? C.Shop.items : [];
    const owned = p && p.owned ? p.owned : {};
    for (const item of shopItems) {
      if (!item || item.cat !== 'theme') continue;
      if (!C.BaseModel || C.BaseModel.ownedCount(owned, item.id) <= 0) continue;
      const resolved = BoardStyle.resolveTheme(item.id);
      options.push({ value: item.id, name: item.name, light: resolved.light, dark: resolved.dark, lightBg: resolved.lightBg, darkBg: resolved.darkBg });
    }
    themesBox.innerHTML = options.map(opt =>
      '<button class="style-option theme-option" type="button" data-board-theme="' + escHtml(opt.value) + '" aria-pressed="' + (opt.value === current.value) + '" aria-label="Поле: ' + escHtml(opt.name) + '">' +
      '<span class="theme-swatch" style="--sw-light:' + escHtml(opt.light) + ';--sw-dark:' + escHtml(opt.dark) +
      ';--sw-light-bg:' + escHtml(opt.lightBg) + ';--sw-dark-bg:' + escHtml(opt.darkBg) + '" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
      '<span class="style-name">' + escHtml(opt.name) + '</span></button>'
    ).join('');

    piecesBox.innerHTML = BoardStyle.PIECE_STYLES.map(style =>
      '<button class="style-option piece-option" type="button" data-piece-style="' + escHtml(style.id) + '" aria-pressed="' + (style.id === styleId) + '" aria-label="Фигуры: ' + escHtml(style.name) + '">' +
      '<span class="piece-swatch" aria-hidden="true">' + C.Pieces.standardHtml('♞', 'b', style.id) + C.Pieces.standardHtml('♚', 'w', style.id) + '</span>' +
      '<span class="style-name">' + escHtml(style.name) + '</span></button>'
    ).join('');

    if (preview) {
      BoardStyle.applyTo(preview, settings.boardTheme);
      const rows = [['r', 'n', 'b', 'q'], ['p', 'p', 'p', 'p'], ['P', 'P', 'P', 'P'], ['R', 'N', 'B', 'Q']];
      const glyphs = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
      let html = '';
      for (let row = 0; row < 4; row += 1) {
        for (let col = 0; col < 4; col += 1) {
          const piece = rows[row][col];
          const white = piece === piece.toUpperCase();
          html += '<span class="preview-cell' + ((row + col) % 2 === 1 ? ' is-dark' : '') + '">' +
            C.Pieces.standardHtml(glyphs[piece.toLowerCase()], white ? 'w' : 'b', styleId) + '</span>';
        }
      }
      preview.innerHTML = html;
      preview.setAttribute('aria-label', 'Предпросмотр: поле «' + current.name + '», фигуры «' + BoardStyle.pieceStyleName(styleId) + '»');
    }
    const note = $('board-style-note');
    if (note) note.textContent = current.name + ' · ' + BoardStyle.pieceStyleName(styleId);
  }

  // --- фоны экранов (работа 3B-2): арены по ярусу, База, «разные фоны» из шести ---
  // Спрайты фонов — data URI из ArtData; случайный выбор — только по показу экрана (screenChanged),
  // prefers-reduced-motion не затрагивается: фон статичен.
  const BACKDROP_KEYS = ['arena-1', 'arena-2', 'arena-3', 'arena-4', 'arena-5', 'base-bg'];

  function applyBackdrop(name) {
    const section = doc.querySelector('[data-screen="' + name + '"]');
    if (!section) return '';
    const p = loadProfile();
    let key = '';
    if (name === 'base') key = 'base-bg';
    else if (name === 'game') {
      const boss = (game.state && game.state.boss) || selectedSlot;
      const tier = Math.min(5, Math.max(1, Math.trunc(Number(boss && boss.tier) || 1)));
      key = 'arena-' + tier;
    } else return '';
    if (p && p.settings && p.settings.randomBackdrops) {
      key = BACKDROP_KEYS[Math.floor(Math.random() * BACKDROP_KEYS.length)];
    }
    const src = C.BaseModel.artSrc(key);
    section.style.backgroundImage = src ? 'url("' + src + '")' : '';
    return key;
  }

  // --- диалоги ---

  function openDialog(dialog) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  function confirm(title, text, action, noLabel) {
    confirmAction = action;
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    $('confirm-no').textContent = noLabel || 'Продолжить бой';
    openDialog($('confirmation'));
  }

  $('confirm-no').addEventListener('click', () => { confirmAction = null; closeDialog($('confirmation')); });
  $('confirm-yes').addEventListener('click', () => {
    const action = confirmAction;
    confirmAction = null;
    closeDialog($('confirmation'));
    if (action) action();
  });
  $('confirmation').addEventListener('cancel', () => { confirmAction = null; });

  // --- навигация ---

  // «В бой!» ведёт на схватку с рекомендованным боссом; когда взяты все 50 слотов — на карту.
  // Кнопку слушает Base (src/base/base.js) и зовёт openFight(boss).
  function openFight(boss) {
    if (!boss) { screens.show('map'); return; }
    selectedSlot = boss;
    renderFaceoff(loadProfile());
    screens.show('faceoff');
  }

  if ($('btn-resume')) $('btn-resume').addEventListener('click', () => { resumeSavedFight(); });

  $('nav-back').addEventListener('click', () => {
    if (screens.current === 'analysis' && analysisAutoReturn) { analysisGoBack(); return; }
    if (screens.current === 'result') {
      session.leaveResult();
      screens.reset('map');
      return;
    }
    screens.back();
  });
  $('nav-settings').addEventListener('click', () => { screens.show('settings'); });
  // Работа 2H: на карту можно попасть с Базы отдельной кнопкой; «В бой!» по-прежнему ведёт на схватку.
  $('btn-map').addEventListener('click', () => { screens.show('map'); });
  // Работа 2I: доска славы открывается кнопкой «Призы» в доке, кнопкой в шапке полки
  // и тапом по полосе-превью (её пустая область или шапка; тап по пьедесталу — реакция, как раньше).
  $('shelf-open').addEventListener('click', () => { screens.show('hall'); });
  const shelfBlock = $('shelf-strip') && $('shelf-strip').closest ? $('shelf-strip').closest('.shelf') : null;
  if (shelfBlock) {
    shelfBlock.addEventListener('click', event => {
      if (event.target && event.target.closest && (event.target.closest('.pedestal') || event.target.closest('#shelf-open'))) return;
      screens.show('hall');
    });
  }

  for (const button of doc.querySelectorAll('.dock [data-go]')) {
    button.addEventListener('click', () => {
      const target = button.dataset.go;
      screens.show(target);
    });
  }
  if ($('map-finale-go')) $('map-finale-go').addEventListener('click', () => {
    const target = $('map-finale-go').dataset.go;
    if (target) screens.show(target);
  });

  $('map-rows').addEventListener('click', event => {    const button = event.target.closest ? event.target.closest('[data-slot-id]') : null;
    if (!button) return;
    const boss = C.Bosses.byId(Number(button.dataset.slotId));
    if (!boss) return;
    selectedSlot = boss;
    renderFaceoff(loadProfile());
    screens.show('faceoff');
  });

  $('faceoff-skip').addEventListener('click', () => { finishFaceoffBrief(); });
  $('faceoff-next').addEventListener('click', () => {
    if (currentStepHold && typeof currentStepHold.release === 'function') currentStepHold.release();
  });

  $('faceoff-fight').addEventListener('click', () => {
    const boss = selectedSlot;
    if (!boss || $('faceoff-fight').disabled) return;
    // Есть сохранённая партия с этим боссом — «В бой!» превращается в «Продолжить».
    if (savedGame && Number(savedGame.bossId) === Number(boss.id)) {
      resumeSavedFight();
      return;
    }
    const begin = () => {
      writeSavedGame(null);
      session.startFight(boss, tutorial.fightOptions());
      screens.show('game');
    };
    const state = game.state;
    if (savedGame && Number(savedGame.bossId) !== Number(boss.id)) {
      confirm('Начать новый бой?', 'Старая партия пропадёт.', begin, 'Остаться');
      return;
    }
    if (state && state.phase === 'playing' && state.san.length) {
      confirm('Начать новый бой?', 'Бой закончится.', begin);
    } else begin();
  });

  $('game-back').addEventListener('click', () => {
    const state = game.state;
    const leave = () => {
      if (state && state.phase === 'playing') {
        if (state.san.length) persistCurrentGame();
        else if (savedGame) writeSavedGame(null);
        game.abandon();
      }
      screens.back();
    };
    if (state && state.phase === 'playing' && state.san.length) {
      confirm('Выйти из боя?', 'Партия сохранится.', leave, 'Остаться');
    } else leave();
  });

  $('restart').addEventListener('click', () => {
    const state = game.state;
    if (!state) return;
    selectedSlot = state.boss;
    session.startFight(state.boss, tutorial.fightOptions());
  });

  $('result-home').addEventListener('click', () => { session.leaveResult(); screens.reset('base'); });
  $('result-again').addEventListener('click', () => {
    const boss = (game.state && game.state.boss) || selectedSlot;
    session.leaveResult();
    if (!boss) { screens.reset('map'); return; }
    selectedSlot = boss;
    renderFaceoff(loadProfile());
    screens.reset('map');
    screens.show('faceoff');
  });

  // Работа 4F-1 (B-2): промотка только что сыгранной партии (видна, когда взрослый слой открыт).
  $('result-replay').addEventListener('click', () => {
    const summary = lastResult && lastResult.summary;
    const rows = Array.isArray(loadProfile().journal) ? loadProfile().journal : [];
    const record = summary ? rows.filter(row => row && String(row.id) === String(summary.id))[0] : null;
    replay.open(record || {
      san: game.state && Array.isArray(game.state.san) ? game.state.san.join(' ') : '',
      linesByPly: session.dialogueLines
    });
    screens.show('replay');
  });

  // Работа 4F-2: «Разобрать» на итоге — открываем экран разбора на записи этой партии.
  const analyzeButton = $('result-analyze');
  if (analyzeButton) analyzeButton.addEventListener('click', () => {
    if (!analysisScreen) return;
    const summary = lastResult && lastResult.summary;
    const record = summary ? recordById(summary.id) : null;
    const short = record ? sanCountOf(record.san) < MIN_ANALYSIS_PLIES
      : !analysisEnough({ san: game.state && game.state.san });
    if (short) return;
    analysisPersisted = false;
    screens.show('analysis');
    if (record) analysisScreen.open(record);
    else if (game.state && Array.isArray(game.state.san)) {
      analysisScreen.open({ san: game.state.san.slice(), playerColor: (game.state && game.state.playerColor) || 'w', id: summary && summary.id });
    }
  });

  // Сундук дня открывается при входе на базу; уход с итога всегда собирает монетки.
  events.on('screenChanged', info => {
    if (!info) return;
    if (info.from === 'game' && info.name !== 'result') {
      clearResultDelay();
      if (victoryFx) victoryFx.clear();
    }
    if (info.from === 'result') session.leaveResult();
    if (info.name === 'result') {
      // Старую реплику боя прячем, но только что поставленные итоговые фразы (мат/ничья) не выбрасываем.
      if (dialogue) {
        try { dialogue.hide(); dialogue.cancelSpeech(); } catch (error) { /* субтитр не ломает переход */ }
      }
    } else if (info.name !== 'game') {
      clearSpeechQueue();
      if (dialogue) {
        try { dialogue.hide(); dialogue.cancelSpeech(); } catch (error) { /* субтитр не ломает переход */ }
      }
    }
    if (info.name === 'base') session.openDailyChest();
    if (info.name === 'base' || info.name === 'game') applyBackdrop(info.name);
    if (info.name === 'game') schedulePositionEval();
    else stopPositionEval();
    if (dialogue) {
      dialogue.ensureText();
      const host = info.name === 'game' ? $('game-dialogue') : doc.body;
      if (dialogue.layerEl && dialogue.layerEl.parentNode !== host) host.appendChild(dialogue.layerEl);
    }
    // Работа 4F-2: на новом входе в разбор разрешаем одну дозапись анализа в журнал.
    if (info.name === 'analysis') analysisPersisted = false;
    // Знакомство перед боем запускается при входе на схватку, а не при возврате из боя.
    if (info.name === 'faceoff') {
      if (selectedSlot && info.from !== 'game') startFaceoffBrief();
      else if (selectedSlot) { clearFaceoffBrief(); showFaceoffStage('ready'); }
    } else if (info.name !== 'result') {
      clearFaceoffBrief();
    }
    if (['base', 'map', 'faceoff', 'game', 'result'].indexOf(info.name) >= 0) analysisAutoReturn = false;
    refreshResumeUi();
  });

  // Работа 4F-1 (п. 6): замок на кнопке настроек, после разблокировки — экран взрослого слоя;
  // ссылки замка и клик по строке журнала открывают экраны через приложение.
  function syncLockUi() {
    const button = $('settings-lock');
    if (!button) return;
    const open = lock.isUnlocked();
    button.setAttribute('aria-label', open ? 'Взрослый слой открыт: открыть' : 'Взрослый слой: держать 1,5 секунды');
    const label = button.querySelector('.label');
    if (label) label.textContent = open ? 'Открыть' : 'Держи 1,5 с';
  }
  lock.bind($('settings-lock'));
  lock.bind($('analysis-unlock'));
  events.on('screenChanged', info => { lock.onScreen(info); syncLockUi(); });
  events.on('locked', syncLockUi);
  events.on('unlocked', () => {
    syncLockUi();
    if (screens.current === 'settings') screens.show('lock');
  });
  events.on('screenRequest', info => { if (info && TITLES[info.name]) screens.show(info.name); });
  events.on('openShop', info => {
    const item = info && C.Shop.byId(info.itemId);
    if (item && C.Shop.TABS.some(tab => tab.id === item.tab)) shopScreen.tab = item.tab;
    shopScreen.render();
    screens.show('shop');
    if (item) {
      shopScreen.note('Вот твоя мечта!');
      const card = doc.querySelector('#shop-grid [data-item-id="' + item.id + '"]');
      if (card && typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'center' });
    }
  });
  events.on('journalReplay', payload => {
    const id = payload && payload.id ? String(payload.id) : '';
    const rows = Array.isArray(loadProfile().journal) ? loadProfile().journal : [];
    const record = rows.filter(row => row && String(row.id) === id)[0];
    if (!record) return;
    replay.open(record);
    screens.show('replay');
  });
  events.on('journalAnalyze', payload => {
    const record = recordById(payload && payload.id);
    if (!record || !analysisScreen) return;
    analysisPersisted = false;
    screens.show('analysis');
    analysisScreen.open(record);
  });

  // Работа 4F-2: карточка разбора ведёт в промотку на свой полуход; PGN — скачивание текста партии.
  events.on('analysisReplay', info => {
    if (!info) return;
    const record = recordById(info.id);
    if (!record) return;
    replay.open(record, Number.isInteger(info.ply) ? { ply: info.ply } : undefined);
    screens.show('replay');
  });
  events.on('albumOpen', info => {
    const dialog = $('album-detail');
    if (!dialog || !info) return;
    const entry = C.Names && typeof C.Names.all === 'function'
      ? C.Names.all().find(item => item && item.name === info.name) : null;
    const moves = entry && Array.isArray(entry.moves) ? entry.moves : [];
    const art = $('album-detail-art');
    if (art) art.src = C.BaseModel.artSrc('boss-species-' + info.species) || '';
    $('album-detail-eco').textContent = (entry && entry.eco) || info.eco || '';
    $('album-detail-title').textContent = info.name;
    const movesNode = $('album-detail-moves');
    const plain = moves.map(san => C.ReplayBoard && typeof C.ReplayBoard.plainMove === 'function' ? C.ReplayBoard.plainMove(san) : san)
      .filter(Boolean).join('; ');
    movesNode.textContent = moves.length ? 'Ходы: ' + moves.join(' · ') : '';
    if (plain && moves.length) movesNode.setAttribute('aria-label', 'Ходы: ' + moves.join(' · ') + '. ' + plain);
    else movesNode.removeAttribute('aria-label');
    openDialog(dialog);
  });
  if ($('album-detail-close')) $('album-detail-close').addEventListener('click', () => closeDialog($('album-detail')));
  if ($('album-detail')) $('album-detail').addEventListener('click', event => {
    if (event.target === $('album-detail')) closeDialog($('album-detail'));
  });
  events.on('atlasOpen', info => {
    if (!info) return;
    const boss = C.Bosses.slots.find(slot => slot.tier === 1 && slot.pair === info.pair && slot.color === info.color);
    if (!boss) return;
    selectedSlot = boss;
    renderFaceoff(loadProfile());
    screens.show('faceoff');
  });
  events.on('atlasExplain', info => {
    if (info && loadProfile().settings.sound) speak(info.text);
  });

  events.on('analysisPgn', info => {
    const record = recordById(info && info.id);
    if (!record || !C.Pgn) return;
    const hero = HEROES[record.heroId - 1] || currentHero();
    const boss = record.bossId ? C.Bosses.byId(record.bossId) : null;
    lastPgnText = C.Pgn.toPgn(record, { names: { player: hero ? hero.name : 'Игрок', boss: boss ? boss.name : 'Босс' } });
    try {
      const blob = new Blob([lastPgnText], { type: 'text/plain;charset=utf-8' });
      const url = root.URL.createObjectURL(blob);
      const link = doc.createElement('a');
      link.href = url;
      link.download = 'chess-kombat-' + String(record.id || 'game') + '.pgn';
      link.click();
      root.setTimeout(() => root.URL.revokeObjectURL(url), 2000);
    } catch (error) { /* скачивание не должно ломать экран */ }
    setNote('analysis-status', lastPgnText ? 'PGN скачан.' : '');
  });

  events.on('dailyChest', payload => {
    const amount = payload && Number(payload.amount) > 0 ? Math.trunc(Number(payload.amount)) : 0;
    if (amount <= 0) return;
    setNote('base-note', 'Сундук дня: +' + amount);
    coins.burst({ amount: amount, origin: pointOf($('base-note')) });
  });

  // --- настройки ---

  $('set-voice').addEventListener('click', () => {
    const p = loadProfile();
    if (!synth || !Utterance) {
      setNote('voice-note', 'Голос недоступен.');
      return;
    }
    p.settings.voice = !p.settings.voice;
    saveProfile(p);
    setNote('voice-note', '');
    if (p.settings.voice) {
      speak('Привет! Я Молотуша.');
      ensureVoicePack();
    } else synth.cancel();
  });

  $('set-sound').addEventListener('click', () => {
    const p = loadProfile();
    p.settings.sound = !p.settings.sound;
    saveProfile(p);
    // Общий «Звук» глушит сигналы.
    audio.setEnabled(p.settings.sound);
    renderSettings(p);
    if (p.settings.sound) audio.play('tap');
  });

  // Громкость сигналов (0…100 %): влияет и на уже созданный общий регулятор.
  $('set-volume').addEventListener('input', () => {
    const p = loadProfile();
    p.settings.volume = Math.min(1, Math.max(0, Number($('set-volume').value) / 100));
    saveProfile(p);
    audio.setVolume(p.settings.volume);
    $('set-volume-value').textContent = Math.round(p.settings.volume * 100) + '%';
  });

  $('set-ugly').addEventListener('click', () => {
    const p = loadProfile();
    p.settings.uglyPieces = !p.settings.uglyPieces;
    saveProfile(p);
  });
  $('game-pieces').addEventListener('change', () => {
    const p = loadProfile();
    p.settings.uglyPieces = $('game-pieces').checked;
    saveProfile(p);
  });

  $('set-backdrops').addEventListener('click', () => {
    const p = loadProfile();
    p.settings.randomBackdrops = !p.settings.randomBackdrops;
    saveProfile(p);
  });

  // Настройки → «Доска и фигуры»: выбор палитры поля и набора фигур с живым предпросмотром.
  const boardThemeBox = $('board-theme-options');
  if (boardThemeBox) boardThemeBox.addEventListener('click', event => {
    const button = event.target && event.target.closest ? event.target.closest('[data-board-theme]') : null;
    if (!button || !boardThemeBox.contains(button) || !C.BoardStyle) return;
    const p = loadProfile();
    if (!p || !p.settings) return;
    const resolved = C.BoardStyle.resolveTheme(button.dataset.boardTheme);
    if (resolved.value === C.BoardStyle.resolveTheme(p.settings.boardTheme).value) return;
    p.settings.boardTheme = resolved.value;
    saveProfile(p);
    const next = doc.querySelector('#board-theme-options [data-board-theme="' + resolved.value + '"]');
    if (next && typeof next.focus === 'function') { try { next.focus({ preventScroll: true }); } catch (error) { /* фокус не обязателен */ } }
  });

  const pieceStyleBox = $('piece-style-options');
  if (pieceStyleBox) pieceStyleBox.addEventListener('click', event => {
    const button = event.target && event.target.closest ? event.target.closest('[data-piece-style]') : null;
    if (!button || !pieceStyleBox.contains(button) || !C.BoardStyle) return;
    const p = loadProfile();
    if (!p || !p.settings) return;
    const style = C.BoardStyle.pieceStyle(button.dataset.pieceStyle);
    if (C.BoardStyle.pieceStyle(p.settings.pieceStyle) === style) return;
    p.settings.pieceStyle = style;
    saveProfile(p);
    const next = doc.querySelector('#piece-style-options [data-piece-style="' + style + '"]');
    if (next && typeof next.focus === 'function') { try { next.focus({ preventScroll: true }); } catch (error) { /* фокус не обязателен */ } }
  });

  if ($('set-eval')) $('set-eval').addEventListener('click', () => {
    const p = loadProfile();
    p.settings.showEval = p.settings.showEval === false;
    saveProfile(p);
    if (p.settings.showEval) {
      if (screens.current === 'game') schedulePositionEval();
    } else {
      stopPositionEval();
      const line = $('eval-line');
      if (line) line.hidden = true;
    }
  });

  // Своя сложность: матрица по боссам. Выключено — действует обычная таблица по ярусам;
  // включено — для каждого босса можно поправить ум, глубину и ошибки (остальные поля — по умолчанию).
  function saveBossDifficulty(bossId, field, value) {
    const p = loadProfile();
    const boss = C.Bosses && typeof C.Bosses.byId === 'function' ? C.Bosses.byId(Number(bossId)) : null;
    if (!boss) return null;
    const current = bossDifficultyValues(p, boss);
    if (current[field] === value) return current;
    const next = Object.assign({}, current, { [field]: value });
    const def = difficultyDefaults(boss.tier);
    const bosses = Object.assign({}, (p.settings.difficulty && p.settings.difficulty.bosses) || {});
    if (next.skill === def.skill && next.depth === def.depth && next.miss === def.miss) delete bosses[String(boss.id)];
    else bosses[String(boss.id)] = next;
    p.settings.difficulty = Object.assign({}, p.settings.difficulty || {}, { bosses: bosses });
    saveProfile(p);
    return next;
  }
  if ($('set-custom-diff')) $('set-custom-diff').addEventListener('click', () => {
    const p = loadProfile();
    const d = Object.assign({ enabled: false, bosses: {} }, p.settings.difficulty || {});
    p.settings.difficulty = Object.assign({}, d, { enabled: !d.enabled });
    saveProfile(p);
    renderSettings(loadProfile());
  });
  if ($('difficulty-reset')) $('difficulty-reset').addEventListener('click', () => {
    const p = loadProfile();
    p.settings.difficulty = Object.assign({}, p.settings.difficulty || {}, { bosses: {} });
    saveProfile(p);
    renderSettings(loadProfile());
  });
  const diffMatrix = $('difficulty-matrix');
  if (diffMatrix) {
    const readDiffInput = target => {
      const input = target && typeof target.closest === 'function' ? target.closest('.diff-input') : null;
      if (!input || !input.dataset) return null;
      const field = DIFF_FIELDS.find(item => item.key === input.dataset.field);
      const bossId = Number(input.dataset.boss);
      return field && bossId ? { input: input, field: field, bossId: bossId } : null;
    };
    diffMatrix.addEventListener('input', event => {
      const info = readDiffInput(event.target);
      if (!info) return;
      if (String(info.input.value).trim() === '') return;
      let number = Number(info.input.value);
      if (!Number.isFinite(number)) return;
      number = Math.min(info.field.max, Math.max(info.field.min, Math.trunc(number)));
      if (String(number) !== info.input.value) info.input.value = String(number);
      saveBossDifficulty(info.bossId, info.field.key, number);
      renderDifficultySummary(loadProfile());
    });
    diffMatrix.addEventListener('change', event => {
      const info = readDiffInput(event.target);
      if (!info) return;
      const p = loadProfile();
      const boss = C.Bosses && typeof C.Bosses.byId === 'function' ? C.Bosses.byId(info.bossId) : null;
      const current = boss ? bossDifficultyValues(p, boss) : null;
      let number = Number(info.input.value);
      if (String(info.input.value).trim() === '' || !Number.isFinite(number)) {
        number = current ? current[info.field.key] : info.field.min;
      }
      number = Math.min(info.field.max, Math.max(info.field.min, Math.trunc(number)));
      info.input.value = String(number);
      if (current && current[info.field.key] === number) return;
      saveBossDifficulty(info.bossId, info.field.key, number);
      renderDifficultySummary(loadProfile());
    });
  }

  function applyProfileRuntime() {
    clearSpeechQueue();
    if (synth) { try { synth.cancel(); } catch (error) { /* синтезатор не мешает */ } }
    if (dialogue) { try { dialogue.hide(); dialogue.cancelSpeech(); } catch (error) { /* старый субтитр не мешает */ } }
    for (const dialog of doc.querySelectorAll('dialog[open]')) closeDialog(dialog);
    clearResultDelay();
    analysisAutoReturn = false;
    writeSavedGame(null);
    if (victoryFx) victoryFx.clear();
    stopPositionEval();
    if (game.state && game.state.phase === 'playing') game.abandon();
    session.leaveResult();
    lastResult = null;
    finishedShown = false;
    resultRendered = false;
    selectedSlot = null;
    lastName = null;
    lastDeviated = false;
    lastSayAt = 0;
    soundPly = 0;
    moveSignal = false;
    nameShownThisGame = false;
    outOfBookSaid = false;
    lastPhraseKey = '';
    pendingPromotion = null;
    promotionOwner = null;
    lock.lock();
    syncLockUi();
    wardrobe.picked = null;
    wardrobe.tryItem = null;
    wardrobe.tryColor = null;
    wardrobe.slot = 'head';
    wardrobe.note('');
    shopScreen.tab = 'hero';
    shopScreen.note('');
    atlas.close();
    album.hide();
    replay.close();
    journal.hide();
    zone.close();
    tutorial.reset();
    const profile = loadProfile();
    audio.setEnabled(profile.settings.sound !== false);
    audio.setVolume(profile.settings.volume === undefined ? 1 : profile.settings.volume);
    renderProfile();
    applyBackdrop('base');
    screens.reset('base');
    tutorial.start();
  }

  $('settings-export').addEventListener('click', () => {
    try {
      const code = storage.export(loadProfile());
      const field = $('settings-code');
      field.value = code;
      field.select();
      setStatus('Код готов.');
    } catch (error) {
      setStatus(error && error.message ? error.message : 'Код не собран.');
    }
  });

  $('settings-import').addEventListener('click', () => {
    let imported = null;
    try {
      imported = storage.import($('settings-code').value);
    } catch (error) {
      setStatus(error && error.message ? error.message : 'Код не подошёл.');
      return;
    }
    confirm('Загрузить сохранение?', 'Текущий прогресс заменится.', () => {
      tutorial.reset();
      saveProfile(imported);
      applyProfileRuntime();
      setStatus('Сохранение загружено.');
      base.note('Сохранение загружено.');
    }, 'Отмена');
  });

  $('settings-reset').addEventListener('click', () => {
    confirm('Сбросить прогресс?', 'Стереть всё.', () => {
      tutorial.reset();
      saveProfile(C.State.defaults());
      $('settings-code').value = '';
      applyProfileRuntime();
      setStatus('Прогресс сброшен.');
      base.note('Прогресс сброшен.');
    }, 'Отмена');
  });

  // --- звук и голос ---

  function unlockAudio() {
    if (!audio.unlock()) return;
    doc.removeEventListener('pointerdown', unlockAudio, true);
    doc.removeEventListener('keydown', unlockAudio, true);
  }
  doc.addEventListener('pointerdown', unlockAudio, true);
  doc.addEventListener('keydown', unlockAudio, true);

  // Клавиатура (работа 2H): Enter и Пробел на элементе с role="button" работают как тап.
  // У мечты и флажка-подарка свои обработчики клавиш — их не трогаем.
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!target || typeof target.click !== 'function' || !target.matches) return;
    if (target.tagName === 'BUTTON' || target.tagName === 'A' || target.closest('#board')) return;
    if (!target.matches('[role="button"]') || target.id === 'dream' || target.classList.contains('tutorial-gift')) return;
    event.preventDefault();
    target.click();
  });

  // Клик по кнопке: обычной — «tap»; заблокированной — звук отказа даёт событие blocked
  // (если игра отказа не опубликовала, звучит здесь). Клетки доски озвучивает squareTap.
  // Ревью 2F-B (F-2): событие blocked играет звук всегда, а таймер остаётся запасным —
  // иначе отказы, которые публикует игра, были немыми. Двойного звука нет: событие снимает флаг.
  doc.addEventListener('click', event => {
    const button = event.target.closest ? event.target.closest('button') : null;
    if (!button || button.disabled || button.closest('#board')) return;
    if (!button.classList.contains('blocked')) { audio.play('tap'); return; }
    blockedClick = true;
    setTimeout(() => { if (blockedClick) { blockedClick = false; audio.play('blocked'); } }, 0);
  }, true);

  // Звук: только 15 имён 2E, только по событиям (docs/briefs/2d.md).
  function wireAudio(bus, sound) {
    bus.on('squareTap', () => { sound.play('tap'); });
    bus.on('myCapture', () => { moveSignal = true; sound.play('capture'); });
    bus.on('theirCapture', () => { moveSignal = true; sound.play('capture'); });
    bus.on('castling', () => { moveSignal = true; sound.play('castle'); });
    bus.on('check', () => { moveSignal = true; sound.play('check'); });
    bus.on('confused', () => { sound.play('confused'); });
    bus.on('adviceUsed', () => { sound.play('advice'); });
    bus.on('undoUsed', () => { sound.play('undo'); });
    bus.on('blocked', () => { blockedClick = false; sound.play('blocked'); });
    bus.on('miniGoal', () => { sound.play('purchase'); });
    bus.on('purchase', () => { sound.play('purchase'); });
    bus.on('trophy', () => { sound.play('trophy'); });
    bus.on('gameResult', result => {
      const outcome = result && result.summary ? result.summary.result : '';
      sound.play(outcome === 'win' ? 'win' : outcome === 'draw' ? 'draw' : 'lose');
    });
  }
  wireAudio(events, audio);

  function speak(text, force) {
    if (!synth || !Utterance || !text || !loadProfile().settings.voice) return;
    if (!force && !rememberPhrase(text)) return;
    try {
      synth.cancel();
      const speech = new Utterance(text);
      speech.lang = 'ru-RU';
      if (dialogue && typeof dialogue.tuneSpeech === 'function') dialogue.tuneSpeech(speech, 'host', 1, 1);
      else { speech.rate = 1; speech.pitch = 1; }
      synth.speak(speech);
    } catch (error) { /* голос не должен ломать игру */ }
  }
  events.on('message', text => {
    // Работа 4F-2: только что прозвучала реплика корпуса — не накладываем служебное сообщение тем же синтезатором.
    if (dialogue && lastSayAt && Date.now() - lastSayAt < 1500) return;
    speak(text);
  });

  // --- бой ---

  events.on('playRequested', move => { game.play(move.from, move.to, move.promotion); });
  events.on('adviceRequested', () => { session.requestAdvice(); });
  events.on('undoRequested', () => { session.requestUndo(); });
  events.on('viewRequested', ply => { game.view(ply); });
  events.on('drawRequested', () => { game.offerDraw(); });
  events.on('resignRequested', () => {
    const state = game.state;
    if (!state || state.phase !== 'playing') { game.resign(); return; }
    // В прерванном бою сдаться нельзя: отвечаем одним сообщением, диалог не открываем.
    if (state.stuck) { events.emit('message', C.STUCK_TEXT); return; }
    confirm('Закончить бой?', 'Выбери другого соперника.', () => { game.resign(); });
  });
  events.on('promotionRequested', move => { pendingPromotion = move; openDialog($('promotion')); });
  for (const button of doc.querySelectorAll('[data-promotion]')) {
    button.addEventListener('click', () => {
      const move = pendingPromotion;
      const owner = promotionOwner;
      pendingPromotion = null;
      promotionOwner = null;
      closeDialog($('promotion'));
      if (!move) return;
      // Ход задачи отдаём её владельцу; бой играет сам.
      if (owner) { owner(move.from, move.to, button.dataset.promotion); return; }
      game.play(move.from, move.to, button.dataset.promotion);
    });
  }
  $('promotion').addEventListener('cancel', () => { pendingPromotion = null; promotionOwner = null; });

  // --- сила позиции: быстрая оценка движком после ответа босса, переключается в настройках ---
  let evalTimer = 0;
  let evalToken = 0;
  const EVAL_DEPTH = 10;
  const EVAL_LIMIT_MS = 150;
  const EVAL_DEBOUNCE_MS = 110;

  function stopPositionEval() {
    evalToken += 1;
    if (evalTimer) { clearTimeout(evalTimer); evalTimer = 0; }
  }

  function setEvalDisplay(text, share, tone) {
    const line = $('eval-line');
    if (!line) return;
    const enabled = loadProfile().settings.showEval !== false;
    line.hidden = !enabled;
    if (!enabled) return;
    const fill = $('eval-fill');
    if (fill) fill.style.width = Math.max(2, Math.min(98, Math.round(share))) + '%';
    const out = $('eval-text');
    if (out) {
      out.textContent = text;
      out.className = 'position-diff' + (tone ? ' is-' + tone : '');
    }
    line.setAttribute('aria-label', 'Сила позиции: ' + text);
  }

  function evalView(cp, mate) {
    if (Number.isFinite(mate) && mate !== 0) {
      const ahead = mate > 0;
      return { text: ahead ? 'Мат у тебя' : 'Мат у босса', share: ahead ? 98 : 2, tone: ahead ? 'ahead' : 'behind' };
    }
    if (!Number.isFinite(cp)) return { text: '—', share: 50, tone: 'even' };
    const pawns = cp / 100;
    const share = 100 / (1 + Math.exp(-cp / 300));
    if (cp >= 100) return { text: 'Ты лучше +' + pawns.toFixed(1), share: share, tone: 'ahead' };
    if (cp <= -100) return { text: 'Босс лучше −' + Math.abs(pawns).toFixed(1), share: share, tone: 'behind' };
    return { text: 'Ровно', share: share, tone: 'even' };
  }

  function applyEvalResult(result) {
    const lines = Array.isArray(result && result.lines) ? result.lines : [];
    let cp = Number.isFinite(Number(result && result.cp)) ? Number(result.cp) : null;
    let mate = Number.isFinite(Number(result && result.mate)) && Number(result.mate) !== 0 ? Number(result.mate) : null;
    if (cp === null && mate === null && lines[0]) {
      cp = Number.isFinite(Number(lines[0].cp)) ? Number(lines[0].cp) : null;
      mate = Number.isFinite(Number(lines[0].mate)) && Number(lines[0].mate) !== 0 ? Number(lines[0].mate) : null;
    }
    if (cp === null && mate === null) { setEvalDisplay('—', 50, 'even'); return; }
    const view = evalView(cp, mate);
    setEvalDisplay(view.text, view.share, view.tone);
  }

  function schedulePositionEval(state) {
    stopPositionEval();
    const line = $('eval-line');
    if (!line) return;
    if (loadProfile().settings.showEval === false) { line.hidden = true; return; }
    line.hidden = false;
    const s = state || game.state;
    if (!s || s.phase !== 'playing') { setEvalDisplay('—', 50, 'even'); return; }
    if (s.busy || s.stuck || s.chess.turn !== s.playerColor || s.viewPly !== s.san.length) {
      const word = s.chess && s.chess.turn !== s.playerColor ? 'Ход босса' : s.viewPly !== s.san.length ? 'Просмотр' : '—';
      setEvalDisplay(word, 50, 'even');
      return;
    }
    const token = ++evalToken;
    const fen = s.chess.fen();
    const legal = s.chess.moves().map(move => move.uci);
    const seed = (Number(s.seed) || 0) + s.san.length;
    setEvalDisplay('Считаю…', 50, 'even');
    evalTimer = setTimeout(() => {
      evalTimer = 0;
      if (token !== evalToken) return;
      engine.go(fen, { analysis: true, depth: EVAL_DEPTH, limit: EVAL_LIMIT_MS, legalMoves: legal, seed: seed })
        .then(result => {
          if (token !== evalToken) return;
          const current = game.state;
          if (!current || current.phase !== 'playing' || current.chess.fen() !== fen) return;
          applyEvalResult(result);
        })
        .catch(() => {
          if (token !== evalToken) return;
          setEvalDisplay('—', 50, 'even');
        });
    }, EVAL_DEBOUNCE_MS);
  }

  events.on('gameStart', state => {
    stopPositionEval();
    clearResultDelay();
    analysisAutoReturn = false;
    if (victoryFx) victoryFx.clear();
    finishedShown = false;
    resultRendered = false;
    lastResult = null;
    soundPly = 0;
    moveSignal = false;
    lastName = null;
    nameShownThisGame = false;
    outOfBookSaid = false;
    lastPhraseKey = '';
    hideNameBadge();
    pendingCapture = null;
    clearCaptureFlash();
    lastDeviated = false;
    selectedSlot = state.boss;
    const gameHero = HEROES.find(entry => entry.id === Number(state.heroId)) || currentHero();
    $('player-name').textContent = gameHero.name;
    $('game-boss').src = bossSrc(state.boss);
    $('game-boss').dataset.bossTier = String(state.boss.tier);
    $('game-boss').setAttribute('aria-label', state.boss.name);
    // Работа 4F-2/4G: именная арена яруса и первая реплика босса при старте.
    renderArenaChip(state);
    if (dialogue) { try { dialogue.reset(String(state.seed)); } catch (error) { /* реплики не ломают бой */ } }
    if (!state.resumed) say('gift');
  });

  function renderArenaChip(state) {
    const chip = $('game-arena');
    if (!chip) return;
    const tier = state && state.boss ? state.boss.tier : 0;
    const line = tier >= 1 && tier <= 5 && C.Lines && C.Lines.byId ? C.Lines.byId('host_arena_' + tier) : null;
    if (!line || !line.text) { chip.hidden = true; chip.textContent = ''; return; }
    const name = line.text.replace(/\+/g, '');
    chip.textContent = /^арен[аы]/i.test(name) ? name : 'Арена: ' + name;
    chip.setAttribute('aria-label', 'Арена боя: ' + name);
    chip.hidden = false;
  }

  // 3D: взятие — событие несёт ход (move.to — клетка взятой фигуры); вспышку показываем после рендера.
  events.on('myCapture', move => { if (move && Number.isInteger(move.to) && move.to >= 0 && move.to < 64) pendingCapture = move.to; });
  events.on('theirCapture', move => { if (move && Number.isInteger(move.to) && move.to >= 0 && move.to < 64) pendingCapture = move.to; });

  events.on('miniGoal', info => { if (info && info.id) flashedGoals.add(info.id); });
  events.on('gameResult', result => { lastResult = result; renderResult(result); });
  function beginResultSpeech() {
    clearSpeechQueue();
    if (dialogue) {
      try { dialogue.hide(); dialogue.cancelSpeech(); } catch (error) { /* старая реплика не мешает итогу */ }
    }
  }

  // Работа 4F-2 (E): реплики корпуса на события боя (маппинг kind → id — в e-report.md).
  events.on('faceoff', () => { say('faceoff'); });
  events.on('confused', () => { say('confused'); say('caprice'); });
  events.on('outOfBook', () => {
    if (outOfBookSaid) return;
    outOfBookSaid = true;
    say('outOfBook');
  });
  events.on('undoUsed', () => { say('undoUsed'); });
  events.on('adviceUsed', info => { say('adviceUsed', { source: info && info.source ? String(info.source) : 'friend' }); });
  events.on('equalExchange', () => { say('equalExchange'); });
  events.on('purchase', info => { say('purchase', { item: 'bought', itemId: info && info.itemId ? String(info.itemId) : '' }); });
  events.on('trophy', () => { say('trophy'); });
  events.on('mate', res => {
    const won = !!(res && res.result === 'win');
    beginResultSpeech();
    say('mate', { won: won });
    say('mateHost', { won: won });
    say(won ? 'friendWin' : 'support');
  });
  events.on('draw', res => {
    beginResultSpeech();
    say('draw', { reason: res && res.reason ? String(res.reason) : 'agreement' });
    say('drawBoss');
  });

  events.on('stateChanged', state => {
    board.render(state);
    renderMiniGoals(state);
    schedulePositionEval(state);
    $('actions').classList.toggle('is-stuck', !!state.stuck);
    playMoveSound(state);
    recognizeName(state);
    // Работа 4F-2: реплика Молотуши на отклонение от своей книги — один раз на отклонение.
    const deviated = !!(state.deviated && state.deviationAnnounced);
    if (deviated && !lastDeviated) say('deviation');
    lastDeviated = deviated;
    if (state.phase === 'finished' && state.result) {
      // HUD переписывает заголовок и причину на каждом stateChanged — возвращаем тексты 2D.
      if (lastResult) {
        if (!resultRendered) renderResult(lastResult);
        else applyResultTexts(lastResult);
      }
      if (!finishedShown) {
        finishedShown = true;
        const profile = loadProfile();
        const heroId = state.heroId || profile.heroId || 1;
        const effectId = state.result.result === 'win' && C.BaseModel
          ? C.BaseModel.getVictory(profile, heroId)
          : '';
        const hero = HEROES.find(entry => entry.id === Number(heroId)) || HEROES[0];
        const delay = effectId && victoryFx
          ? victoryFx.play(effectId, { boardEl: $('board'), color: hero.color })
          : 0;
        // После мата — пауза на последней позиции (с эффектом победы, если он есть) и переход в разбор.
        const record = mateAnalysisRecord(state);
        const wait = (delay > 0 ? delay : 0) + (record ? AUTO_ANALYSIS_PAUSE_MS : 0);
        const afterFinish = () => {
          if (screens.current !== 'game' || game.state !== state || state.phase !== 'finished') return;
          if (record) {
            analysisAutoReturn = true;
            analysisPersisted = false;
            screens.show('analysis');
            analysisScreen.open(record);
            return;
          }
          screens.show('result');
          session.celebrate(resultOrigin());
        };
        if (wait > 0) {
          resultPending = true;
          resultDelayTimer = root.setTimeout(() => {
            resultDelayTimer = 0;
            if (!resultPending) return;
            resultPending = false;
            afterFinish();
          }, wait);
        } else {
          afterFinish();
        }
      }
    }
  });

  function playMoveSound(state) {
    const ply = state.san.length;
    if (ply > soundPly && state.viewPly === ply) {
      soundPly = ply;
      if (!moveSignal) audio.play('move');
    } else if (ply < soundPly) soundPly = ply;
    moveSignal = false;
  }

  // --- работа 4F-1 (B-4): книга названий в бою ---

  function hideNameBadge() {
    const badge = $('name-badge');
    if (!badge) return;
    if (nameBadgeTimer) { root.clearTimeout(nameBadgeTimer); nameBadgeTimer = 0; }
    badge.hidden = true;
    badge.textContent = '';
  }

  function announceOpeningName(name) {
    if (!dialogue || !name) return;
    const settings = loadProfile().settings || {};
    if (settings.sound === false) return;
    const text = 'Новое имя в книге: ' + name + '!';
    const line = {
      id: 'dynamic_name_opening', kind: 'name_opening', role: 'host',
      speaker: 'Молотуша', voice: 'host', text: text, clean: text
    };
    if (!rememberPhrase(line)) return;
    try { dialogue.show(line); } catch (error) { /* субтитр не ломает бой */ }
    if (settings.voice) {
      try { dialogue.cancelSpeech(); dialogue.speakLine(line); } catch (error) { /* голос не ломает бой */ }
    }
    lastSayAt = Date.now();
    try { session.recordDialogue(line); } catch (error) { /* запись реплики необязательна */ }
  }

  function showNameBadge(hit) {
    const badge = $('name-badge');
    const name = hit && typeof hit.name === 'string' ? hit.name : '';
    if (!badge) return;
    badge.textContent = name || 'Новое имя!';
    badge.setAttribute('aria-label', 'Новое название: ' + name);
    badge.title = name;
    badge.hidden = false;
    if (nameBadgeTimer) root.clearTimeout(nameBadgeTimer);
    nameBadgeTimer = root.setTimeout(() => { nameBadgeTimer = 0; if (badge && !badge.hidden) hideNameBadge(); }, 4200);
    // Молотуша называет вслух именно тот дебют, который получился у игрока (раз за партию).
    if (name) announceOpeningName(name);
    else say('name_opening');
  }

  function recognizeName(state) {
    if (!state || !Array.isArray(state.san) || !C.NamesBook) return;
    const hit = C.NamesBook.recognize(state.san, lastName);
    if (!hit) return;
    lastName = hit;
    session.addRecognizedName(hit.name);
    if (!nameShownThisGame) {
      nameShownThisGame = true;
      showNameBadge(hit);
    }
  }

  // Game.finish() эмитит mate/draw до финального stateChanged — успеваем добрать
  // название последнего полухода до settle() (отчёт 4F-1 A, п. 3).
  const collectGameNames = () => session.collectNamesFromSan();
  events.on('mate', collectGameNames);
  events.on('draw', collectGameNames);

  // --- полный экран (планшет/телефон) ---
  const fsButtons = Array.from(doc.querySelectorAll('[data-fs-toggle]'));
  let pseudoFs = false;

  function fsElement() { return doc.documentElement; }

  function fsNative() {
    return doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement || null;
  }

  function fsSupported() {
    const el = fsElement();
    return !!(el && (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen || el.mozRequestFullScreen));
  }

  function enterFullscreen() {
    const el = fsElement();
    const fn = el && (el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen || el.mozRequestFullScreen);
    if (!fn) return false;
    try {
      const result = fn.call(el);
      if (result && typeof result.catch === 'function') result.catch(function() { /* браузер не разрешил */ });
    } catch (error) { /* полный экран не обязателен */ }
    return true;
  }

  function exitFullscreen() {
    const fn = doc.exitFullscreen || doc.webkitExitFullscreen || doc.msExitFullscreen || doc.mozCancelFullScreen;
    if (!fn) return false;
    try {
      const result = fn.call(doc);
      if (result && typeof result.catch === 'function') result.catch(function() {});
    } catch (error) { /* уже вышли */ }
    return true;
  }

  function syncFullscreenButtons() {
    const on = !!fsNative() || pseudoFs;
    const label = on ? 'Свернуть с полного экрана' : 'Развернуть на весь экран';
    for (const button of fsButtons) {
      button.setAttribute('aria-label', label);
      button.title = label;
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      const use = button.querySelector ? button.querySelector('use') : null;
      if (use) use.setAttribute('href', on ? '#i-collapse' : '#i-expand');
      button.hidden = false;
    }
  }

  function toggleFullscreen() {
    if (fsNative()) { exitFullscreen(); return; }
    if (pseudoFs) {
      pseudoFs = false;
      const app = doc.querySelector ? doc.querySelector('.app') : null;
      if (app && app.classList) app.classList.remove('pseudo-fs');
      syncFullscreenButtons();
      return;
    }
    if (fsSupported() && enterFullscreen()) return;
    // Запасной режим для браузеров без Fullscreen API (например, iPhone): игра на весь экран страницы.
    pseudoFs = true;
    const app = doc.querySelector ? doc.querySelector('.app') : null;
    if (app && app.classList) app.classList.add('pseudo-fs');
    syncFullscreenButtons();
  }

  if (fsButtons.length) {
    for (const button of fsButtons) {
      button.addEventListener('click', toggleFullscreen);
    }
    doc.addEventListener('fullscreenchange', syncFullscreenButtons);
    doc.addEventListener('webkitfullscreenchange', syncFullscreenButtons);
    syncFullscreenButtons();
  }

  // --- запуск ---

  const startSettings = loadProfile().settings || {};
  audio.setEnabled(startSettings.sound !== false);
  audio.setVolume(startSettings.volume === undefined ? 1 : startSettings.volume);
  savedGame = loadSavedGame();
  renderProfile();
  refreshResumeUi();
  applyBackdrop('base');
  initVoicePack();
  events.emit('walletChanged', { coins: loadProfile().coins });
  session.openDailyChest();
  tutorial.start();
  for (const id of ['advice', 'undo', 'draw', 'resign']) $(id).classList.add('blocked');
  for (const id of ['first', 'prev', 'next', 'last']) $(id).disabled = true;
  engine.init().catch(error => { events.emit('engineStatus', error && error.message ? error.message : 'Движок не ответил.'); });
  root.addEventListener('pagehide', () => {
    if (game.state && game.state.phase === 'playing' && game.state.san.length) persistCurrentGame();
    fx.destroy(); engine.dispose();
  });
  // Работа 5A: офлайн по HTTP/HTTPS через sw.js. При file:// (основной запуск) — молча пропускаем.
  if ((root.location.protocol === 'http:' || root.location.protocol === 'https:') &&
      root.navigator && root.navigator.serviceWorker) {
    const registerSw = () => { try { root.navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (error) {} };
    if (document.readyState === 'complete') registerSw();
    else root.addEventListener('load', registerSw, { once: true });
  }
  root.ChessKombat.app = { game, engine, events, board, hud, screens, audio, storage, store, session, coins, fx, victoryFx, base, hall, wardrobe, shop: shopScreen, zone, atlas, album, journal, replay, lock, tutorial, loadProfile, saveProfile, analysis: analysisScreen, dialogue: dialogue, get lastPgn() { return lastPgnText; } };
})(globalThis);
