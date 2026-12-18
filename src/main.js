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
  const hud = new C.HUD(events, () => game.canUndo(), C.DrawReasons, C.LIMITS);
  const audio = new C.Audio();
  const storage = new C.Storage();
  const screens = new C.Screens(events, { titles: TITLES });
  const store = new C.Store({ storage, events });
  // Комната Базы (2C-1): деньги — через store.buy, профиль — через store.update.
  const base = new C.Base({ store, events, audio, icon, fight: openFight });
  // Доска славы (2I): призы переставляются, раскладка — в profile.hall через store.update.
  const hall = new C.Hall({ store, events, audio, icon });
  const wardrobe = new C.Wardrobe({ store, events, audio, icon, heroes: HEROES });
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
  const lock = new C.Lock({ store, events, screens, icon, back: () => screens.back() });
  const atlas = new C.Atlas({ store, events, icon, heroes: HEROES, back: () => screens.back() });
  const album = new C.Album({ store, events, icon, back: () => screens.back() });
  const journal = new C.Journal({ store, events, icon, lock, heroes: HEROES, back: () => screens.back() });
  const replay = new C.Replay({ store, events, icon, lock, back: () => screens.back() });

  // Работа 4F-2 (docs/briefs/4f.md ч. 2): экран разбора партии. Считает src/analysis.js
  // живым движком (экран сам не пишет в профиль — C-3), валидный результат дозаписываем в журнал здесь.
  let analysisPersisted = false;
  const analysisScreen = C.AnalysisScreen ? new C.AnalysisScreen({
    store, events, icon, lock, back: () => screens.back(),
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

  function say(kind, extra) {
    if (!dialogue) return null;
    try {
      const line = dialogue.say(kind, dialogCtx(extra));
      if (line) {
        lastSayAt = Date.now();
        if (game.state && (kind === 'faceoff' || !finishedShown)) {
          session.recordDialogue(line);
        }
      }
      return line;
    } catch (error) { return null; }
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
  const session = new C.Session({ game, store, events, audio, coins, confirm });
  // Сценарий первых пяти минут (2T): подсказки поверх готовых Базы и сессии боя.
  // openFight(boss) — переход на схватку: экран рисует приложение, сценарий его только зовёт.
  const tutorial = new C.Tutorial({ store, events, screens, session, base, openFight, now: () => new Date() });

  const synth = root.speechSynthesis || null;
  const Utterance = root.SpeechSynthesisUtterance || null;

  let selectedSlot = null;      // выбранный на карте слот (объект из bosses.js)
  let finishedShown = false;     // итог уже показан по этому бою
  let soundPly = 0;             // длина партии, для которой уже прозвучал ход
  let moveSignal = false;       // в этом ходу уже прозвучал отдельный сигнал
  let confirmAction = null;
  let pendingPromotion = null;
  // Работа 4F-1 (B-4): распознавание названий дебютов в бою.
  let lastName = null;            // последнее показанное название партии (объект { name, depth })
  let nameShownThisGame = false;  // плашка/реплика — не чаще одного раза за партию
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
  const bossSrc = boss => C.BaseModel.artSrc('boss-species-' + boss.speciesId);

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
    $('result-title').textContent = texts.title;
    $('result-reason').textContent = texts.reason;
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
      if (coins.confused > 0) rows.push(['Каприз', coins.confused]);
      if (coins.mini > 0) rows.push(['Мини-цели', coins.mini]);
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
        '<img class="token" alt="" src="' + bossSrc(boss) + '">' +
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
    const analyzeBtn = $('result-analyze');
    if (analyzeBtn) analyzeBtn.hidden = !resultHasRecord(summary);
    resultRendered = true;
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
    // 3C: тема доски из настроек (купленная в магазине), по умолчанию «конфетти».
    // В настройках лежит id позиции магазина («theme-space»), ключ темы — без приставки («space»).
    const theme = String((p.settings && p.settings.boardTheme) || '').replace(/^theme-/, '');
    $('board').dataset.theme = C.Shop.THEME_COLORS[theme] ? theme : 'confetti';
    // 3D: переключатель «фантастические фигуры» применяется к уже нарисованной доске без перезагрузки.
    paintBoard(game.state);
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

  function renderMap(p) {
    const won = new Set(p.trophies);
    const next = C.Bosses.recommended(p.trophies);
    const fragment = doc.createDocumentFragment();
    for (let tier = 5; tier >= 1; tier--) {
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
        button.setAttribute('aria-label', boss.name + (beaten ? ', побеждён' : isNext ? ', рекомендую' : ''));
        button.innerHTML = '<span class="num">' + String(boss.id).padStart(2, '0') + '</span>' +
          '<img class="token" alt="" src="' + bossSrc(boss) + '">' +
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
    $('faceoff-boss').setAttribute('aria-label', boss.name);
    const stars = p.stars[boss.id] || 0;
    $('faceoff-stars').innerHTML = starIcons(stars);
    $('faceoff-stars').setAttribute('aria-label', 'Звёзды: ' + stars + ' из 3');
  }

  // Знакомство перед боем: возглас, выход врага, имя и характер, любимый дебют.
  const BRIEF_STEP_MS = 1500;
  let briefTimers = [];
  let briefToken = 0;

  function setHiddenNode(node, hidden) {
    if (!node) return;
    if ('hidden' in node) node.hidden = !!hidden;
    else node.setAttribute('aria-hidden', hidden ? 'true' : 'false');
  }

  function clearFaceoffBrief() {
    briefToken += 1;
    for (const timer of briefTimers) clearTimeout(timer);
    briefTimers = [];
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
    const info = screen.querySelector ? screen.querySelector('.foe-info') : null;
    setHiddenNode($('faceoff-boss'), stage === 'cheer');
    setHiddenNode(screen.querySelector ? screen.querySelector('.versus') : null, stage === 'cheer');
    setHiddenNode(info, stage === 'cheer' || stage === 'enemy');
    setHiddenNode($('faceoff-opening'), stage === 'cheer' || stage === 'enemy' || stage === 'brief');
    setHiddenNode($('faceoff-opening-note'), stage === 'cheer' || stage === 'enemy' || stage === 'brief');
    setHiddenNode($('faceoff-brief'), ready);
    setHiddenNode($('faceoff-skip'), ready);
    setHiddenNode($('faceoff-banner'), !ready);
    const fight = $('faceoff-fight');
    setHiddenNode(fight, !ready);
    if (fight) fight.disabled = !ready;
  }

  function showFaceoffLine(line) {
    if (!line) return;
    const speaker = line.speaker || ({ host: 'Молотуша', foe: 'Босс', friend: 'Друг', hero: 'Герой' })[line.role] || '';
    const caption = line.clean || String(line.text || '').replace(/\+/g, '');
    if ($('faceoff-brief-speaker')) $('faceoff-brief-speaker').textContent = speaker;
    if ($('faceoff-brief-text')) $('faceoff-brief-text').textContent = caption;
    if ($('faceoff-brief')) $('faceoff-brief').setAttribute('aria-label', [speaker, caption].filter(Boolean).join('. '));
    const settings = loadProfile().settings || {};
    if (settings.sound === false || !settings.voice) return;
    if (dialogue) {
      try {
        dialogue.cancelSpeech();
        dialogue.speakLine(line);
      } catch (error) { /* голос не ломает бриф */ }
    } else speak(caption);
  }

  function faceoffBriefLine(kind, ctx) {
    if (!dialogue) return null;
    try { return dialogue.pick(kind, ctx); } catch (error) { return null; }
  }

  function briefCustomLine(id, speaker, voice, text) {
    return { id: id, kind: 'brief', role: 'host', speaker: speaker, voice: voice, text: text, clean: text };
  }

  function startFaceoffBrief() {
    const boss = selectedSlot;
    const screen = $('faceoff');
    if (!boss || !screen) return;
    clearFaceoffBrief();
    const token = briefToken;
    const hero = currentHero();
    const opening = C.Openings.lines.find(line => line.id === boss.openingId) || null;
    const ctx = Object.assign(dialogCtx({}), {
      bossId: boss.speciesId, pair: boss.pair, heroId: hero.id, friendId: hero.id,
      temper: boss.temper, vsTemper: boss.temper, openingId: boss.openingId,
      tier: boss.tier, seed: 'brief-' + boss.id, session: 'brief-' + boss.id, ply: 0
    });
    if (dialogue) { try { dialogue.hide(); } catch (error) { /* старый субтитр не мешает */ } }
    showFaceoffStage('cheer');
    let cheer = faceoffBriefLine('cheer', ctx);
    if (!cheer || cheer.id === 'host_mk_power') {
      cheer = briefCustomLine('brief_cheer', 'Молотуша', 'host', 'Вперёд, ' + hero.name + '! Ты справишься!');
    }
    showFaceoffLine(cheer);
    briefLater(BRIEF_STEP_MS, () => {
      showFaceoffStage('enemy');
      const line = faceoffBriefLine('faceoff', ctx) || briefCustomLine('brief_enemy', boss.name, 'foe-' + boss.speciesId, boss.name + ' выходит на бой!');
      showFaceoffLine(line);
    });
    briefLater(BRIEF_STEP_MS * 2, () => {
      showFaceoffStage('brief');
      showFaceoffLine(briefCustomLine('brief_about', 'Молотуша', 'host',
        'Знакомься: ' + boss.name + '. Характер — ' + boss.temper + '.'));
    });
    briefLater(BRIEF_STEP_MS * 3, () => {
      showFaceoffStage('opening');
      const fallback = opening
        ? 'Любимый дебют: ' + opening.name + (opening.nickname ? ' — ' + opening.nickname + '.' : '.')
        : 'Любимый дебют пока неизвестен.';
      const line = (opening ? faceoffBriefLine('opening', ctx) : null) || briefCustomLine('brief_opening', 'Молотуша', 'host', fallback);
      showFaceoffLine(line);
    });
    briefLater(BRIEF_STEP_MS * 4, () => { if (token === briefToken) showFaceoffStage('ready'); });
  }

  function finishFaceoffBrief() {
    clearFaceoffBrief();
    showFaceoffStage('ready');
  }

  function renderSettings(p) {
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

  $('nav-back').addEventListener('click', () => { screens.back(); });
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

  $('map-rows').addEventListener('click', event => {
    const button = event.target.closest ? event.target.closest('[data-slot-id]') : null;
    if (!button) return;
    const boss = C.Bosses.byId(Number(button.dataset.slotId));
    if (!boss) return;
    selectedSlot = boss;
    renderFaceoff(loadProfile());
    screens.show('faceoff');
  });

  $('faceoff-skip').addEventListener('click', () => { finishFaceoffBrief(); });

  $('faceoff-fight').addEventListener('click', () => {
    const boss = selectedSlot;
    if (!boss || $('faceoff-fight').disabled) return;
    const begin = () => {
      session.startFight(boss, tutorial.fightOptions());
      screens.show('game');
    };
    const state = game.state;
    if (state && state.phase === 'playing' && state.san.length) {
      confirm('Начать новый бой?', 'Бой закончится.', begin);
    } else begin();
  });

  $('game-back').addEventListener('click', () => {
    const state = game.state;
    if (state && state.phase === 'playing' && state.san.length) {
      confirm('Выйти из боя?', 'Бой будет брошен.', () => { screens.back(); });
    } else screens.back();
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
    if (info.from === 'result') session.leaveResult();
    if (info.name === 'base') session.openDailyChest();
    if (info.name === 'base' || info.name === 'game') applyBackdrop(info.name);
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
    } else {
      clearFaceoffBrief();
    }
  });

  // Работа 4F-1 (п. 6): замок на кнопке настроек, после разблокировки — экран взрослого слоя;
  // ссылки замка и клик по строке журнала открывают экраны через приложение.
  lock.bind($('settings-lock'));
  events.on('unlocked', () => { screens.show('lock'); });
  events.on('screenRequest', info => { if (info && TITLES[info.name]) screens.show(info.name); });
  events.on('journalReplay', payload => {
    const id = payload && payload.id ? String(payload.id) : '';
    const rows = Array.isArray(loadProfile().journal) ? loadProfile().journal : [];
    const record = rows.filter(row => row && String(row.id) === id)[0];
    if (!record) return;
    replay.open(record);
    screens.show('replay');
  });

  // Работа 4F-2: карточка разбора ведёт в промотку на свой полуход; PGN — скачивание текста партии.
  events.on('analysisReplay', info => {
    if (!info) return;
    const record = recordById(info.id);
    if (!record) return;
    replay.open(record, Number.isInteger(info.ply) ? { ply: info.ply } : undefined);
    screens.show('replay');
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
    if (p.settings.voice) speak('Привет! Я Молотуша.');
    else synth.cancel();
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
    try {
      saveProfile(storage.import($('settings-code').value));
      setStatus('Сохранение загружено.');
    } catch (error) {
      setStatus(error && error.message ? error.message : 'Код не подошёл.');
    }
  });

  $('settings-reset').addEventListener('click', () => {
    confirm('Сбросить прогресс?', 'Стереть всё.', () => {
      saveProfile(C.State.defaults());
      $('settings-code').value = '';
      setStatus('Прогресс сброшен.');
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

  function speak(text) {
    if (!synth || !Utterance || !text || !loadProfile().settings.voice) return;
    try {
      synth.cancel();
      const speech = new Utterance(text);
      speech.lang = 'ru-RU';
      speech.rate = 1;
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

  events.on('gameStart', state => {
    finishedShown = false;
    resultRendered = false;
    lastResult = null;
    soundPly = 0;
    moveSignal = false;
    lastName = null;
    nameShownThisGame = false;
    hideNameBadge();
    pendingCapture = null;
    clearCaptureFlash();
    lastDeviated = false;
    selectedSlot = state.boss;
    $('player-name').textContent = currentHero().name;
    $('game-boss').src = bossSrc(state.boss);
    $('game-boss').setAttribute('aria-label', state.boss.name);
    // Работа 4F-2/4G: именная арена яруса и первая реплика босса при старте.
    renderArenaChip(state);
    if (dialogue) { try { dialogue.reset(String(state.seed)); } catch (error) { /* реплики не ломают бой */ } }
    say('gift');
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

  // Работа 4F-2 (E): реплики корпуса на события боя (маппинг kind → id — в e-report.md).
  events.on('faceoff', () => { say('faceoff'); });
  events.on('confused', () => { say('confused'); say('caprice'); });
  events.on('outOfBook', () => { say('outOfBook'); });
  events.on('undoUsed', () => { say('undoUsed'); });
  events.on('adviceUsed', info => { say('adviceUsed', { source: info && info.source ? String(info.source) : 'friend' }); });
  events.on('equalExchange', () => { say('equalExchange'); });
  events.on('purchase', info => { say('purchase', { item: 'bought', itemId: info && info.itemId ? String(info.itemId) : '' }); });
  events.on('trophy', () => { say('trophy'); });
  events.on('mate', res => {
    const won = !!(res && res.result === 'win');
    say('mate', { won: won });
    say('mateHost', { won: won });
    say(won ? 'friendWin' : 'support');
  });
  events.on('draw', res => {
    say('draw', { reason: res && res.reason ? String(res.reason) : 'agreement' });
    say('drawBoss');
  });

  events.on('stateChanged', state => {
    board.render(state);
    renderMiniGoals(state);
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
        screens.show('result');
        session.celebrate(resultOrigin());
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

  function showNameBadge(hit) {
    const badge = $('name-badge');
    if (!badge) return;
    badge.textContent = 'Новое имя!';
    badge.setAttribute('aria-label', 'Новое название: ' + hit.name);
    badge.title = hit.name;
    badge.hidden = false;
    if (nameBadgeTimer) root.clearTimeout(nameBadgeTimer);
    nameBadgeTimer = root.setTimeout(() => { nameBadgeTimer = 0; if (badge && !badge.hidden) hideNameBadge(); }, 2600);
    // Работа 4F-2 (E): Молотуша комментирует новое имя — модуль сам ограничивает частоту (раз за партию).
    say('name_opening');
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

  // --- запуск ---

  const startSettings = loadProfile().settings || {};
  audio.setEnabled(startSettings.sound !== false);
  audio.setVolume(startSettings.volume === undefined ? 1 : startSettings.volume);
  renderProfile();
  applyBackdrop('base');
  events.emit('walletChanged', { coins: loadProfile().coins });
  session.openDailyChest();
  tutorial.start();
  for (const id of ['advice', 'undo', 'draw', 'resign']) $(id).classList.add('blocked');
  for (const id of ['first', 'prev', 'next', 'last']) $(id).disabled = true;
  engine.init().catch(error => { events.emit('engineStatus', error && error.message ? error.message : 'Движок не ответил.'); });
  root.addEventListener('pagehide', () => { fx.destroy(); engine.dispose(); });
  // Работа 5A: офлайн по HTTP/HTTPS через sw.js. При file:// (основной запуск) — молча пропускаем.
  if ((root.location.protocol === 'http:' || root.location.protocol === 'https:') &&
      root.navigator && root.navigator.serviceWorker) {
    const registerSw = () => { try { root.navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (error) {} };
    if (document.readyState === 'complete') registerSw();
    else root.addEventListener('load', registerSw, { once: true });
  }
  root.ChessKombat.app = { game, engine, events, board, hud, screens, audio, storage, store, session, coins, fx, base, hall, wardrobe, shop: shopScreen, zone, atlas, album, journal, replay, lock, tutorial, loadProfile, saveProfile, analysis: analysisScreen, dialogue: dialogue, get lastPgn() { return lastPgnText; } };
})(globalThis);
