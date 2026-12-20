(function(root) {
  'use strict';
  // Сценарий первых пяти минут — docs/briefs/2t.md, docs/ARCH-2.md §10, docs/TZ.md §2.1.
  // Сценарий только подсказывает: панель живёт в потоке экрана и не перекрывает ввод,
  // шаг и флаг «пройдено» лежат в profile.tutorial и переживают перезагрузку.

  const STEPS = Object.freeze(['hello', 'flag', 'arena', 'result', 'home']);
  const FLAG_ID = 'decor-1';
  const DREAM_ID = 'wardrobe-neck-1';
  const ARENA_DELAY = 1200;   // мс до перехода на схватку
  const HOME_DELAY = 4000;    // мс до конца сценария на Базе
  const DRAG_THRESHOLD = 8;   // px: дальше касание считается перетаскиванием
  const LAST_STEP = STEPS.length - 1;

  const TEXT = Object.freeze({
    hello: 'Привет! Выбери героя и жми «В бой!».',
    flag: 'Вот флажок. Перетащи его в любое свободное место.',
    arena: 'На арену! Жми «В бой!».',
    win: 'Собирай монетки — нажимай на них!',
    loss: 'Ещё раз? Жми «Ещё раз».',
    noDream: 'Выбери мечту.',
    enough: 'Хватает! В магазин.'
  });

  // Флажок-подарок: собственный встроенный значок, без системных эмодзи.
  const GIFT_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">' +
    '<path d="M14 44V7" fill="none" stroke="#1d2b3a" stroke-width="3.6" stroke-linecap="round"/>' +
    '<path d="M14 11h24l-6.5 8 6.5 8H14z" fill="#ff5a47" stroke="#1d2b3a" stroke-width="3" stroke-linejoin="round"/>' +
    '<path d="M14 8c-3.6-5.4-9.6-3.6-9.6.6 0 3.6 6 3.6 9.6-.6z" fill="#ffc23c" stroke="#1d2b3a" stroke-width="2.4" stroke-linejoin="round"/>' +
    '<path d="M14 8c3.6-5.4 9.6-3.6 9.6.6 0 3.6-6 3.6-9.6-.6z" fill="#ffc23c" stroke="#1d2b3a" stroke-width="2.4" stroke-linejoin="round"/>' +
    '<circle cx="14" cy="8.4" r="2.6" fill="#1d2b3a"/>' +
    '</svg>';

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

  function clampStep(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.min(LAST_STEP, Math.max(0, Math.trunc(number)));
  }

  class Tutorial {
    constructor(options) {
      const opts = options || {};
      this.store = opts.store || null;
      this.events = opts.events || null;
      this.screens = opts.screens || null;
      this.session = opts.session || null;
      this.base = opts.base || null;
      // openFight(boss) — переход на схватку: экран рисует приложение, сценарий только зовёт.
      this.openFight = typeof opts.openFight === 'function' ? opts.openFight : null;
      this.now = typeof opts.now === 'function' ? opts.now : function() { return Date.now(); };
      this.doc = opts.doc || root.document || null;
      this.shop = opts.shop || null;
      this.bosses = opts.bosses || null;
      this.model = opts.model || null;

      this.step = 0;
      this.done = false;
      this.started = false;
      this.active = false;
      this.text = '';
      this.outcome = '';        // результат последнего боя: win | draw | loss
      this.buying = false;      // сценарий сам покупает флажок: событие purchase дождётся placeItem
      this.saving = false;      // сценарий сам пишет шаг: событие profileChanged не двигает его
      this.arenaDone = false;   // автопереход на схватку уже случился
      this.arenaTimer = null;
      this.homeTimer = null;
      this.unsubscribers = [];
      this.panel = null;
      this.textNode = null;
      this.gift = null;
      this.drag = null;
      this.highlighted = [];
    }

    // --- зависимости и профиль ---

    rules() { return this.model || dependency('BaseModel', './base/model.js'); }

    shopItems() { return this.shop || dependency('Shop', '../shop.js'); }

    bossList() { return this.bosses || dependency('Bosses', '../bosses.js'); }

    profile() { return this.store ? this.store.profile : null; }

    currentScreen() {
      const screens = this.screens;
      if (!screens) return 'base';
      const name = typeof screens.current === 'string' ? screens.current : '';
      return name || 'base';
    }

    ownsFlag() {
      const profile = this.profile();
      return !!profile && this.rules().ownedCount(profile.owned, FLAG_ID) > 0;
    }

    freeSpots() {
      const profile = this.profile();
      if (!profile) return [];
      const map = this.rules().spotMap(this.rules().roomPlaced(profile));
      const out = [];
      for (let index = 0; index < map.length; index++) if (!map[index]) out.push(index);
      return out;
    }

    spotNodes() {
      if (this.base && typeof this.base.spots === 'function') {
        const nodes = this.base.spots();
        if (Array.isArray(nodes) && nodes.length) return nodes;
      }
      const doc = this.doc;
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      return Array.from(doc.querySelectorAll('#room .spot[data-spot]'));
    }

    // --- запуск и подписка ---

    // Зовётся при старте приложения. После «пройдено» сценарий не запускается и ничего не показывает.
    start() {
      if (this.started) return this;
      const profile = this.profile();
      if (!profile) return this;
      const saved = profile.tutorial || {};
      this.started = true;
      this.step = clampStep(saved.step);
      if (saved.done === true) {
        this.done = true;
        return this;
      }
      this.active = true;
      this.subscribe();
      this.enter();
      return this;
    }

    subscribe() {
      const events = this.events;
      const on = (name, handler) => {
        if (events && typeof events.on === 'function') this.unsubscribers.push(events.on(name, handler));
      };
      on('heroReaction', () => { if (this.step === 0) this.setStep(1); });
      on('heroChosen', () => { if (this.step === 0) this.setStep(1); });
      on('purchase', info => {
        if (this.buying) return;
        if (this.step === 1 && info && info.itemId === FLAG_ID) this.setStep(2);
      });
      on('profileChanged', () => this.onProfile());
      on('dreamChanged', () => this.onProfile());
      on('gameStart', () => {
        this.arenaDone = true;
        this.clearArenaTimer();
        if (this.step === 0) this.setStep(1);
      });
      on('gameResult', result => this.onGameResult(result));
      on('screenChanged', info => this.onScreen(info));

      // Шаг 4 заканчивается первым действием ребёнка на Базе.
      const section = this.baseSection();
      if (section && typeof section.addEventListener === 'function') {
        const act = () => { if (this.active && this.step === 4 && this.currentScreen() === 'base') this.finish(); };
        section.addEventListener('pointerdown', act, true);
        section.addEventListener('keydown', act, true);
        this.unsubscribers.push(() => {
          if (typeof section.removeEventListener !== 'function') return;
          section.removeEventListener('pointerdown', act, true);
          section.removeEventListener('keydown', act, true);
        });
      }
    }

    unsubscribe() {
      for (const off of this.unsubscribers) {
        try { off(); } catch (error) { /* отписка не должна ломать игру */ }
      }
      this.unsubscribers = [];
    }

    // --- переходы шагов ---

    save() {
      if (!this.store || typeof this.store.update !== 'function') return;
      const profile = this.store.profile;
      const tutorial = Object.assign({}, profile.tutorial || {}, { step: this.step, done: this.done });
      // Пока пишем свой шаг, событие profileChanged не должно двигать сценарий раньше времени.
      this.saving = true;
      try { this.store.update(Object.assign({}, profile, { tutorial: tutorial })); } finally { this.saving = false; }
    }

    setStep(next) {
      if (!this.active || this.done) return;
      const target = clampStep(next);
      if (target <= this.step) return;
      this.step = target;
      this.save();
      if (this.events && typeof this.events.emit === 'function') this.events.emit('tutorialStep', { step: target });
      this.enter();
    }

    reset() {
      this.clearTimers();
      this.unsubscribe();
      this.clearHighlights();
      this.removePanel();
      this.glowHeroes(false);
      this.step = 0;
      this.done = false;
      this.started = false;
      this.active = false;
      this.text = '';
      this.outcome = '';
      this.buying = false;
      this.saving = false;
      this.arenaDone = false;
      this.drag = null;
      return this;
    }

    restart() {
      return this.reset().start();
    }

    finish() {
      if (!this.active || this.done) return;
      this.done = true;
      this.active = false;
      this.clearTimers();
      this.clearHighlights();
      this.removePanel();
      this.unsubscribe();
      this.save();
      if (this.events && typeof this.events.emit === 'function') this.events.emit('tutorialStep', { step: this.step, done: true });
    }

    // Что показывает текущий шаг.
    enter() {
      if (!this.active) return;
      this.clearTimers();
      this.clearHighlights();
      if (this.step === 0) {
        this.showHint(TEXT.hello, false);
        this.glowHeroes(true);
      } else if (this.step === 1) {
        if (this.ownsFlag()) { this.setStep(2); return; }
        if (!this.freeSpots().length) { this.placeInTray(); return; }
        this.showHint(TEXT.flag, true);
        this.highlightSpots();
      } else if (this.step === 2) {
        this.showHint(TEXT.arena, false);
        if (this.currentScreen() === 'base') this.armArena();
      } else if (this.step === 3) {
        // Экран итога после перезагрузки не восстанавливается: с Базой шаг сразу считается пройденным.
        if (this.currentScreen() === 'base') { this.setStep(4); return; }
        this.showHint(this.outcome === 'loss' ? TEXT.loss : TEXT.win, false);
      } else {
        this.enterHome();
      }
    }

    enterHome() {
      const profile = this.profile();
      if (profile && !profile.dream) {
        this.store.update(Object.assign({}, profile, { dream: DREAM_ID }));
        if (this.events && typeof this.events.emit === 'function') this.events.emit('dreamChanged', { itemId: DREAM_ID });
      }
      this.showHint(this.homeText(), false);
      this.glowDream(true);
      if (this.currentScreen() === 'base') this.armHome();
    }

    homeText() {
      const profile = this.profile();
      const item = profile && profile.dream ? this.shopItems().byId(profile.dream) : null;
      if (!item) return TEXT.noDream;
      const coins = Math.max(0, Math.trunc(Number(profile.coins) || 0));
      const left = Math.max(0, Math.floor(Number(item.price) || 0) - coins);
      if (left === 0) return TEXT.enough;
      return 'Ещё ' + left + ' ' + this.rules().coinsWord(left) + '.';
    }

    onProfile() {
      if (!this.active || this.buying || this.saving) return;
      if (this.step === 1) {
        if (this.ownsFlag()) { this.setStep(2); return; }
        this.highlightSpots();
      } else if (this.step === 4) {
        this.showHint(this.homeText(), false);
      }
    }

    onGameResult(result) {
      if (!this.active) return;
      const summary = result && result.summary;
      this.outcome = summary && typeof summary.result === 'string' ? summary.result : 'win';
      if (this.step === 2) this.setStep(3);
      else if (this.step === 3) this.showHint(this.outcome === 'loss' ? TEXT.loss : TEXT.win, false);
    }

    onScreen(info) {
      if (!this.active) return;
      const name = info && typeof info.name === 'string' ? info.name : this.currentScreen();
      if (this.step === 2) {
        // Сценарий не перекрывает ввод: ушёл с Базы — автопереход отменён, вернулся — шаг продолжается.
        if (name === 'base') this.armArena();
        else this.clearArenaTimer();
      } else if (this.step === 3 && name === 'base') {
        this.setStep(4);
        return;
      }
      this.attach();
    }

    // --- шаг 2: схватка и бой ---

    armArena() {
      if (!this.active || this.step !== 2 || this.arenaDone || this.arenaTimer) return;
      this.arenaTimer = setTimeout(() => {
        this.arenaTimer = null;
        this.goArena();
      }, ARENA_DELAY);
    }

    clearArenaTimer() {
      if (!this.arenaTimer) return;
      clearTimeout(this.arenaTimer);
      this.arenaTimer = null;
    }

    goArena() {
      if (!this.active || this.step !== 2 || this.arenaDone) return;
      if (this.currentScreen() !== 'base') return;
      this.arenaDone = true;
      const profile = this.profile();
      const boss = this.bossList().recommended(profile ? profile.trophies : []);
      if (this.openFight) { this.openFight(boss); return; }
      if (this.screens && typeof this.screens.show === 'function') this.screens.show('faceoff');
    }

    // Что передать в session.startFight: в первом бою сценария — два совета сверх лимита.
    fightOptions() {
      return this.active && this.step === 2 ? { adviceBonus: 2 } : undefined;
    }

    // --- шаг 1: флажок-подарок ---

    buyFlag() {
      if (this.ownsFlag()) return true;
      const item = this.shopItems().byId(FLAG_ID);
      if (!item || !this.store || typeof this.store.buy !== 'function') return false;
      this.buying = true;
      let result = null;
      try { result = this.store.buy(item); } finally { this.buying = false; }
      return !!(result && result.ok);
    }

    placeItem(index) {
      if (!this.base || typeof this.base.placeItem !== 'function') return true;
      const placed = this.base.placeItem(FLAG_ID, index);
      return !(placed && placed.ok === false);
    }

    // Бросок флажка на точку index. Точка занята или её нет — флажок возвращается в панель.
    dropFlag(index) {
      if (!this.active || this.step !== 1) return false;
      const target = Number(index);
      const count = this.rules().SPOT_COUNT;
      if (!Number.isInteger(target) || target < 0 || target >= count) return false;
      const profile = this.profile();
      if (!profile || this.rules().itemAtSpot(this.rules().roomPlaced(profile), target) !== null) return false;
      if (!this.buyFlag()) return false;
      if (!this.placeItem(target)) return false;
      this.setStep(2);
      return true;
    }

    // Свободных точек нет — флажок покупается и ждёт в лотке, шаг всё равно пройден.
    placeInTray() {
      if (!this.buyFlag()) return;
      this.placeItem(null);
      this.setStep(2);
    }

    // --- шаг 4: копилка ---

    armHome() {
      if (!this.active || this.step !== 4 || this.homeTimer) return;
      this.homeTimer = setTimeout(() => {
        this.homeTimer = null;
        this.finish();
      }, HOME_DELAY);
    }

    clearTimers() {
      this.clearArenaTimer();
      if (this.homeTimer) {
        clearTimeout(this.homeTimer);
        this.homeTimer = null;
      }
    }

    // --- панель подсказки ---

    baseSection() {
      const doc = this.doc;
      if (!doc || typeof doc.querySelector !== 'function') return null;
      return doc.querySelector('[data-screen="base"]');
    }

    // Где живёт панель: шаг 3 — на экране итога, остальные шаги — на Базе.
    hostFor(step) {
      const doc = this.doc;
      if (!doc || typeof doc.querySelector !== 'function') return null;
      const section = doc.querySelector('[data-screen="' + (step === 3 ? 'result' : 'base') + '"]');
      if (!section) return null;
      if (step === 3) return { node: section, before: section.firstChild || null };
      const side = typeof section.querySelector === 'function' ? section.querySelector('.side') : null;
      const host = side || section;
      return { node: host, before: host.firstChild || null };
    }

    attach() {
      const panel = this.panel;
      if (!panel) return;
      const host = this.hostFor(this.step);
      if (!host || typeof host.node.insertBefore !== 'function') return;
      if (panel.parentNode === host.node) return;
      host.node.insertBefore(panel, host.before);
    }

    showHint(text, withGift) {
      this.text = text;
      const doc = this.doc;
      if (!doc || typeof doc.createElement !== 'function') return;
      if (!this.panel) this.buildPanel();
      if (!this.panel) return;
      this.textNode.textContent = text;
      if (this.gift) this.gift.hidden = !withGift;
      this.panel.hidden = false;
      this.attach();
    }

    buildPanel() {
      const doc = this.doc;
      if (!doc || typeof doc.createElement !== 'function') return;
      const panel = doc.createElement('div');
      panel.className = 'tutorial-hint';
      panel.id = 'tutorial-hint';
      panel.setAttribute('role', 'status');
      panel.setAttribute('aria-live', 'polite');
      const text = doc.createElement('span');
      text.className = 'tutorial-text';
      const gift = doc.createElement('span');
      gift.className = 'tutorial-gift';
      gift.setAttribute('role', 'button');
      gift.setAttribute('tabindex', '0');
      gift.setAttribute('aria-label', 'Флажок-подарок: перетащи его на свободное место в комнате');
      gift.hidden = true;
      gift.innerHTML = GIFT_SVG;
      panel.append(text, gift);
      this.panel = panel;
      this.textNode = text;
      this.gift = gift;
      this.bindGift();
    }

    removePanel() {
      if (this.drag) this.stopDrag(this.drag);
      const panel = this.panel;
      if (panel && panel.parentNode && typeof panel.parentNode.removeChild === 'function') {
        panel.parentNode.removeChild(panel);
      }
      this.panel = null;
      this.textNode = null;
      this.gift = null;
    }

    // --- подсветка ---

    clearHighlights() {
      const doc = this.doc;
      this.highlighted = [];
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      for (const node of doc.querySelectorAll('.tutorial-spot, .tutorial-dim, .tutorial-over, .tutorial-glow')) {
        if (node && node.classList && typeof node.classList.remove === 'function') {
          node.classList.remove('tutorial-spot', 'tutorial-dim', 'tutorial-over', 'tutorial-glow');
        }
      }
    }

    glowHeroes(on) {
      const doc = this.doc;
      const box = doc && typeof doc.querySelector === 'function' ? doc.querySelector('#heroes') : null;
      if (box && box.classList && typeof box.classList.toggle === 'function') box.classList.toggle('tutorial-glow', !!on);
    }

    glowDream(on) {
      const doc = this.doc;
      const node = doc && typeof doc.querySelector === 'function' ? doc.querySelector('#dream') : null;
      if (node && node.classList && typeof node.classList.toggle === 'function') node.classList.toggle('tutorial-glow', !!on);
    }

    // Все свободные точки подсвечены одинаково: флажок можно положить в любую из них.
    highlightSpots() {
      this.clearHighlights();
      const picks = this.freeSpots();
      this.highlighted = picks;
      const nodes = this.spotNodes();
      for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index];
        if (!node || !node.classList || typeof node.classList.add !== 'function') continue;
        if (picks.indexOf(index) >= 0) node.classList.add('tutorial-spot');
      }
    }

    markOver(index, on) {
      if (index < 0) return;
      const node = this.spotNodes()[index];
      if (node && node.classList && typeof node.classList.toggle === 'function') node.classList.toggle('tutorial-over', on);
    }

    // --- перетаскивание флажка указателем ---

    bindGift() {
      const gift = this.gift;
      if (!gift || typeof gift.addEventListener !== 'function') return;
      gift.addEventListener('pointerdown', event => this.onPointerDown(event));
      gift.addEventListener('pointermove', event => this.onPointerMove(event));
      gift.addEventListener('pointerup', event => this.onPointerUp(event));
      gift.addEventListener('pointercancel', event => this.onPointerCancel(event));
      // Клавиатура: флажок встаёт на первую подсвеченную точку.
      gift.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        const picks = this.highlighted.length ? this.highlighted : this.freeSpots();
        if (picks.length) this.dropFlag(picks[0]);
      });
    }

    onPointerDown(event) {
      if (this.drag || this.step !== 1 || !this.gift) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      this.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        ghost: null,
        over: -1
      };
      try { this.gift.setPointerCapture(event.pointerId); } catch (error) { /* указатель мог уже уйти */ }
      if (this.gift.classList) this.gift.classList.add('is-dragging');
    }

    onPointerMove(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
        drag.moved = true;
        drag.ghost = this.makeGhost();
      }
      if (drag.ghost && drag.ghost.style) drag.ghost.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)';
      const index = this.spotAt(event.clientX, event.clientY);
      if (index !== drag.over) {
        this.markOver(drag.over, false);
        drag.over = index;
        this.markOver(index, true);
      }
    }

    onPointerUp(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const moved = drag.moved;
      const index = moved ? this.spotAt(event.clientX, event.clientY) : -1;
      this.stopDrag(drag);
      if (!moved) return;          // тап по флажку — он остаётся в панели
      if (index >= 0) this.dropFlag(index);   // мимо точек — флажок возвращается в панель
    }

    onPointerCancel(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      this.stopDrag(drag);
    }

    stopDrag(drag) {
      this.markOver(drag.over, false);
      drag.over = -1;
      if (drag.ghost && drag.ghost.parentNode && typeof drag.ghost.parentNode.removeChild === 'function') {
        drag.ghost.parentNode.removeChild(drag.ghost);
      }
      if (this.gift) {
        try { this.gift.releasePointerCapture(drag.pointerId); } catch (error) { /* указатель уже отпущен */ }
        if (this.gift.classList) this.gift.classList.remove('is-dragging');
      }
      this.drag = null;
    }

    makeGhost() {
      const doc = this.doc;
      if (!doc || typeof doc.createElement !== 'function') return null;
      const ghost = doc.createElement('div');
      ghost.className = 'tutorial-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.innerHTML = GIFT_SVG;
      const host = doc.body || this.panel;
      if (host && typeof host.append === 'function') host.append(ghost);
      return ghost;
    }

    // Что под указателем: индекс точки комнаты или -1.
    spotAt(x, y) {
      const doc = this.doc;
      if (!doc || typeof doc.elementFromPoint !== 'function') return -1;
      const under = doc.elementFromPoint(x, y);
      const spot = under && typeof under.closest === 'function' ? under.closest('#room .spot[data-spot]') : null;
      if (!spot) return -1;
      const index = Number(spot.dataset && spot.dataset.spot);
      return Number.isInteger(index) ? index : -1;
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.Tutorial = Tutorial;
  root.ChessKombat.TutorialSteps = STEPS;
  if (typeof module !== 'undefined') {
    module.exports = { Tutorial: Tutorial, STEPS: STEPS, FLAG_ID: FLAG_ID, DREAM_ID: DREAM_ID, TEXT: TEXT };
  }
})(globalThis);
