(function(root) {
  'use strict';
  // Живой корм — работа 2I (docs/briefs/2i.md, MVP): один базовый вид на все позиции еды.
  // Правила (кто ест, «уже сыт», лимит трёх) — в model.js; здесь движение, узлы и таймеры.
  // Живой корм в профиле не хранится: уход с Базы и перезагрузка возвращают его в лоток без списания.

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

  const Model = dependency('BaseModel', './model.js');

  const FOOD_SIZE = 48;
  const HALF = FOOD_SIZE / 2;
  const DRAG_THRESHOLD = 8;   // px: дальше касание считается перетаскиванием
  const FLIGHT_MS = 300;      // корм летит к герою около 0,3 с
  const SPEED = 34;           // px/s — небольшая скорость, ребёнок успевает схватить
  const TURN_MIN = 900;       // мс до смены направления
  const TURN_MAX = 2200;
  const EAT_TEXT = 'Покушал: +1 совет.';
  const FULL_TEXT = 'Уже сыт сегодня.';
  const NO_FOOD_TEXT = 'Такой еды нет.';

  function clamp(value, min, max) {
    if (min > max) return (min + max) / 2;
    return Math.min(max, Math.max(min, value));
  }

  class LiveFood {
    constructor(options) {
      const opts = options || {};
      this.base = opts.base || null;
      this.store = opts.store || (this.base && this.base.store) || null;
      this.events = opts.events || (this.base && this.base.events) || null;
      this.audio = opts.audio || (this.base && this.base.audio) || null;
      this.doc = opts.doc || (this.base && this.base.doc) || root.document || null;
      this.icon = typeof opts.icon === 'function' ? opts.icon : (this.base && this.base.icon) || Model.icon;
      this.shop = opts.shop || dependency('Shop', '../../shop.js');
      this.now = typeof opts.now === 'function' ? opts.now : function() { return new Date(); };
      this.random = typeof opts.random === 'function' ? opts.random : Math.random;

      this.live = [];
      this.seq = 0;
      this.drag = null;
      this.clickGuard = false;
      this.frame = null;
      this.lastTick = 0;
      this.mq = null;

      this.bind();
      this.watchMotion();
    }

    // --- разметка и слушатели ---

    bind() {
      const doc = this.doc;
      if (!doc || typeof doc.getElementById !== 'function') return;
      this.section = doc.querySelector('[data-screen="base"]');
      this.room = doc.getElementById('room');
      this.layer = doc.getElementById('food-live');
      this.foodBox = doc.getElementById('food-items');

      if (this.section) {
        this.section.addEventListener('pointerdown', event => this.onPointerDown(event));
        this.section.addEventListener('pointermove', event => this.onPointerMove(event));
        this.section.addEventListener('pointerup', event => this.onPointerUp(event));
        this.section.addEventListener('pointercancel', event => this.onPointerCancel(event));
      }
      if (this.layer) this.layer.addEventListener('click', event => this.onLayerClick(event));
      if (typeof doc.addEventListener === 'function') {
        const outside = handler => event => {
          if (this.section && event.target && this.section.contains(event.target)) return;
          handler.call(this, event);
        };
        doc.addEventListener('pointermove', outside(this.onPointerMove));
        doc.addEventListener('pointerup', outside(this.onPointerUp));
        doc.addEventListener('pointercancel', outside(this.onPointerCancel));
      }
    }

    watchMotion() {
      const doc = this.doc;
      const view = doc && doc.defaultView;
      if (!view || typeof view.matchMedia !== 'function') return;
      this.mq = view.matchMedia('(prefers-reduced-motion: reduce)');
      if (typeof this.mq.addEventListener === 'function') {
        this.mq.addEventListener('change', () => {
          if (this.reduced()) this.stopLoop();
          else this.startLoop();
        });
      }
    }

    reduced() {
      if (!this.mq) {
        const view = this.doc && this.doc.defaultView;
        if (view && typeof view.matchMedia === 'function') this.mq = view.matchMedia('(prefers-reduced-motion: reduce)');
      }
      return !!(this.mq && this.mq.matches);
    }

    // --- мелкие помощники ---

    profile() {
      if (this.base && typeof this.base.profile === 'function') return this.base.profile();
      return this.store ? this.store.profile : null;
    }

    say(text, sound) {
      if (!this.base) return;
      if (typeof this.base.note === 'function') this.base.note(text || '');
      if (sound && typeof this.base.play === 'function') this.base.play(sound);
    }

    ignoreClick() { return this.clickGuard; }

    // Границы комнаты в её координатах; корм не выходит за них.
    bounds() {
      const room = this.room;
      let width = 0;
      let height = 0;
      if (room) {
        width = typeof room.clientWidth === 'number' ? room.clientWidth : 0;
        height = typeof room.clientHeight === 'number' ? room.clientHeight : 0;
        if ((!width || !height) && typeof room.getBoundingClientRect === 'function') {
          const rect = room.getBoundingClientRect();
          width = width || rect.width;
          height = height || rect.height;
        }
      }
      width = width || 320;
      height = height || 300;
      // Живой корм гуляет над рядом героев, а не по нему: иначе он перехватывает тап по герою (D-3).
      let floor = height;
      const heroes = this.doc && typeof this.doc.querySelector === 'function' ? this.doc.querySelector('#heroes') : null;
      if (room && heroes && typeof room.getBoundingClientRect === 'function' && typeof heroes.getBoundingClientRect === 'function') {
        const roomBox = room.getBoundingClientRect();
        const heroesBox = heroes.getBoundingClientRect();
        const above = heroesBox.top - roomBox.top;
        if (roomBox.height > 0 && heroesBox.height > 0 && above > HALF * 2 + 8) floor = above;
      }
      return {
        width: width,
        height: height,
        minX: HALF + 4,
        maxX: width - HALF - 4,
        minY: HALF + 4,
        maxY: Math.max(HALF + 4, floor - HALF - 4)
      };
    }

    roomRect() {
      const room = this.room;
      if (!room || typeof room.getBoundingClientRect !== 'function') return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
      const r = room.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    }

    heroUnder(x, y) {
      if (!this.doc) return 0;
      const pick = under => {
        if (!under || !under.closest) return 0;
        if (under.closest('.live-food')) return 0;
        const hero = under.closest('.hero[data-hero-card]');
        if (!hero) return 0;
        const id = Number(hero.dataset.heroCard);
        return id >= 1 && id <= Model.HERO_COUNT ? id : 0;
      };
      // Под указателем может лежать сам перетаскиваемый корм — пропускаем его и смотрим глубже.
      if (typeof this.doc.elementsFromPoint === 'function') {
        const list = this.doc.elementsFromPoint(x, y);
        for (const under of list) {
          const id = pick(under);
          if (id) return id;
        }
        return 0;
      }
      if (typeof this.doc.elementFromPoint !== 'function') return 0;
      return pick(this.doc.elementFromPoint(x, y));
    }

    heroPoint(heroId) {
      const cards = this.base && this.base.heroCards;
      const card = cards ? cards.get(Number(heroId)) : null;
      if (!card || !this.room || typeof card.getBoundingClientRect !== 'function') return null;
      const token = (typeof card.querySelector === 'function' && card.querySelector('.hero-token')) || card;
      const box = token.getBoundingClientRect();
      const room = this.roomRect();
      if (!box.width && !box.height) return null;
      const limits = this.bounds();
      return {
        x: clamp(box.left + box.width / 2 - room.left, limits.minX, limits.maxX),
        y: clamp(box.top + box.height / 2 - room.top, limits.minY, limits.maxY)
      };
    }

    // --- узлы и движение ---

    makeNode(entry) {
      const doc = this.doc;
      const node = doc.createElement('div');
      node.className = 'live-food';
      node.dataset.foodId = entry.foodId;
      node.dataset.liveId = String(entry.id);
      node.setAttribute('role', 'button');
      node.setAttribute('tabindex', '0');
      node.setAttribute('aria-label', 'Корм: ' + entry.item.name);
      const body = doc.createElement('span');
      body.className = 'live-food-body';
      body.innerHTML = Model.artHtml(entry.item, this.icon);
      node.append(body);
      return node;
    }

    place(entry) {
      if (!entry || !entry.node) return;
      entry.node.style.transform = 'translate(' + (entry.x - HALF) + 'px,' + (entry.y - HALF) + 'px)';
    }

    steer(entry) {
      const angle = this.random() * Math.PI * 2;
      const speed = SPEED * (0.8 + this.random() * 0.4);
      entry.vx = Math.cos(angle) * speed;
      entry.vy = Math.sin(angle) * speed;
      entry.turn = TURN_MIN + this.random() * (TURN_MAX - TURN_MIN);
    }

    tick(ts) {
      this.frame = null;
      if (this.reduced() || !this.doc || !this.layer) { this.lastTick = 0; return; }
      const movable = this.live.some(entry => !entry.dragging && !entry.eating);
      if (!movable) { this.lastTick = 0; return; }
      const view = this.doc.defaultView;
      if (!view || typeof view.requestAnimationFrame !== 'function') return;
      const now = typeof ts === 'number' ? ts : Date.now();
      const dt = this.lastTick ? Math.min(0.05, Math.max(0, (now - this.lastTick) / 1000)) : 0;
      this.lastTick = now;
      const box = this.bounds();
      for (const entry of this.live) {
        if (entry.dragging || entry.eating) continue;
        entry.turn -= dt * 1000;
        if (entry.turn <= 0) this.steer(entry);
        entry.x += entry.vx * dt;
        entry.y += entry.vy * dt;
        if (entry.x < box.minX) { entry.x = box.minX; entry.vx = Math.abs(entry.vx); }
        else if (entry.x > box.maxX) { entry.x = box.maxX; entry.vx = -Math.abs(entry.vx); }
        if (entry.y < box.minY) { entry.y = box.minY; entry.vy = Math.abs(entry.vy); }
        else if (entry.y > box.maxY) { entry.y = box.maxY; entry.vy = -Math.abs(entry.vy); }
        this.place(entry);
      }
      this.frame = view.requestAnimationFrame(t => this.tick(t));
    }

    startLoop() {
      if (this.frame || this.reduced()) return;
      const view = this.doc && this.doc.defaultView;
      if (!view || typeof view.requestAnimationFrame !== 'function') return;
      if (!this.live.some(entry => !entry.dragging && !entry.eating)) return;
      this.lastTick = 0;
      this.frame = view.requestAnimationFrame(ts => this.tick(ts));
    }

    stopLoop() {
      const view = this.doc && this.doc.defaultView;
      if (this.frame && view && typeof view.cancelAnimationFrame === 'function') {
        try { view.cancelAnimationFrame(this.frame); } catch (error) { /* кадр уже прошёл */ }
      }
      this.frame = null;
      this.lastTick = 0;
    }

    // --- закинуть корм ---

    spawn(foodId, x, y) {
      const item = this.shop.byId(foodId);
      if (!item || item.cat !== 'food') return null;
      const profile = this.profile();
      if (!profile || Model.ownedCount(profile.owned, foodId) <= 0) return null;
      if (!this.layer) return null;

      const box = this.bounds();
      const entry = {
        id: ++this.seq,
        foodId: foodId,
        item: item,
        x: clamp(Number.isFinite(Number(x)) ? Number(x) : box.width / 2, box.minX, box.maxX),
        y: clamp(Number.isFinite(Number(y)) ? Number(y) : box.height / 2, box.minY, box.maxY),
        vx: 0,
        vy: 0,
        turn: 0,
        targetHeroId: null,
        dragging: false,
        eating: false,
        eatTimer: null,
        flightTimer: null,
        node: null
      };

      const pushed = Model.addLiveFood(this.live, entry, Model.LIVE_FOOD_MAX);
      if (pushed.evicted) this.discard(pushed.evicted);   // самый старый возвращается в лоток без списания
      this.live = pushed.list;

      entry.node = this.makeNode(entry);
      this.layer.append(entry.node);
      this.steer(entry);
      this.place(entry);
      this.schedule(entry);
      this.startLoop();
      return entry;
    }

    // Тап по чипу: корм закидывается в центр комнаты.
    throwToCenter(foodId) {
      const box = this.bounds();
      return this.spawn(foodId, box.width / 2, box.height / 2);
    }

    // Чип еды перетащен в комнату и отпущен в точке (x, y) окна.
    throwAt(foodId, clientX, clientY) {
      const rect = this.roomRect();
      if (!rect.width || !rect.height) return null;
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
      const box = this.bounds();
      const x = clamp(clientX - rect.left, box.minX, box.maxX);
      const y = clamp(clientY - rect.top, box.minY, box.maxY);
      const heroId = this.heroUnder(clientX, clientY);
      const entry = this.spawn(foodId, x, y);
      if (entry) entry.targetHeroId = heroId || null;
      return entry;
    }

    liveMatching(foodId) {
      for (let i = this.live.length - 1; i >= 0; i--) {
        const entry = this.live[i];
        if (entry.foodId === foodId && !entry.eating && entry.targetHeroId == null) return entry;
      }
      for (let i = this.live.length - 1; i >= 0; i--) {
        const entry = this.live[i];
        if (entry.foodId === foodId && !entry.eating) return entry;
      }
      return null;
    }

    // Старый способ: тап по еде, затем по герою — корм летит к этому герою и его съедают.
    giveToHero(foodId, heroId) {
      const profile = this.profile();
      if (!profile) return { ok: false, reason: 'Нет профиля.' };
      const hero = Model.foodTarget(profile, heroId);
      const day = Model.today(this.now());

      if (Model.isFed(profile, hero, day)) {
        const match = this.liveMatching(foodId);
        if (match) this.returnEntry(match);
        this.say(FULL_TEXT, 'blocked');
        return { ok: false, code: 'full', reason: FULL_TEXT };
      }
      if (Model.ownedCount(profile.owned, foodId) <= 0) {
        this.say(NO_FOOD_TEXT, 'blocked');
        return { ok: false, code: 'no-food', reason: NO_FOOD_TEXT };
      }

      let entry = this.liveMatching(foodId);
      if (!entry) {
        const box = this.bounds();
        entry = this.spawn(foodId, box.width / 2, box.height / 2);
        if (!entry) {
          this.say(NO_FOOD_TEXT, 'blocked');
          return { ok: false, code: 'no-food', reason: NO_FOOD_TEXT };
        }
      }
      return this.startEating(entry, hero);
    }

    // --- таймеры и поедание ---

    schedule(entry, delay) {
      this.clearTimer(entry);
      const ms = delay === undefined ? Model.EAT_DELAY : Math.max(0, Number(delay) || 0);
      entry.eatAt = Date.now() + ms;
      entry.eatTimer = setTimeout(() => {
        entry.eatTimer = null;
        entry.eatAt = 0;
        this.onEatDue(entry);
      }, ms);
    }

    clearTimer(entry) {
      if (!entry) return;
      if (entry.eatTimer) { clearTimeout(entry.eatTimer); entry.eatTimer = null; }
      entry.eatAt = 0;
    }

    // Пауза таймера (корм схватили): возвращает, сколько осталось до поедания.
    pauseTimer(entry) {
      if (!entry) return 0;
      const remaining = entry.eatAt ? Math.max(0, entry.eatAt - Date.now()) : 0;
      this.clearTimer(entry);
      return remaining;
    }

    clearTimers(entry) {
      if (!entry) return;
      if (entry.eatTimer) { clearTimeout(entry.eatTimer); entry.eatTimer = null; }
      if (entry.flightTimer) { clearTimeout(entry.flightTimer); entry.flightTimer = null; }
      entry.eatAt = 0;
    }

    onEatDue(entry) {
      if (!entry || !this.live.includes(entry) || entry.dragging || entry.eating) return;
      this.startEating(entry, entry.targetHeroId);
    }

    startEating(entry, heroId) {
      const profile = this.profile();
      if (!profile) return { ok: false, reason: 'Нет профиля.' };
      const day = Model.today(this.now());
      const attempt = Model.eatLive(profile, entry.foodId, heroId, day);
      if (!attempt.ok) {
        this.returnEntry(entry);
        this.say(attempt.reason, 'blocked');
        return attempt;
      }

      if (entry.dragging) {
        entry.dragging = false;
        if (entry.node) entry.node.classList.remove('is-dragging');
        if (this.drag && this.drag.entry === entry) this.releaseDrag(this.drag);
      }
      this.clearTimers(entry);
      entry.eating = true;
      entry.targetHeroId = heroId;
      const point = this.heroPoint(attempt.heroId) || { x: entry.x, y: entry.y };
      if (entry.node) {
        entry.node.classList.add('is-flying');
        void entry.node.offsetWidth;
      }
      entry.x = point.x;
      entry.y = point.y;
      this.place(entry);
      entry.flightTimer = setTimeout(() => {
        entry.flightTimer = null;
        this.finishEating(entry);
      }, FLIGHT_MS);
      return { ok: true, heroId: attempt.heroId, code: '', reason: '' };
    }

    finishEating(entry) {
      if (!entry || !this.live.includes(entry)) return;
      const profile = this.profile();
      if (!profile) { this.removeEntry(entry); return; }
      const day = Model.today(this.now());
      const result = Model.eatLive(profile, entry.foodId, entry.targetHeroId, day);
      this.removeEntry(entry);
      if (!result.ok) {
        this.say(result.reason, 'blocked');
        return;
      }
      // Корм съеден — выбор чипа больше не нужен, если других таких кормов в комнате нет.
      if (this.base && this.base.selectedFood === entry.foodId && !this.liveMatching(entry.foodId)) {
        this.base.selectedFood = null;
      }
      if (this.store && typeof this.store.update === 'function') this.store.update(result.profile);
      if (this.base) {
        this.base.play('purchase');
        const card = this.base.heroCards && this.base.heroCards.get(result.heroId);
        if (card) {
          this.base.flash(card, ['react-jump']);
          this.base.flash(card.querySelector('.hero-token'), ['is-lit']);
        }
        this.base.emit('fed', { heroId: result.heroId });
        this.base.note(EAT_TEXT);
      }
    }

    // --- убрать из комнаты ---

    discard(entry) {
      if (!entry) return;
      this.clearTimers(entry);
      if (entry.node && entry.node.parentNode) entry.node.parentNode.removeChild(entry.node);
      if (this.drag && (this.drag.entry === entry || this.drag.node === entry.node)) this.releaseDrag(this.drag);
    }

    removeEntry(entry) {
      if (!entry) return;
      this.discard(entry);
      this.live = Model.dropLiveFood(this.live, entry.id).list;
    }

    // Вернуть в лоток без списания.
    returnEntry(entry) {
      this.removeEntry(entry);
    }

    // Уход с Базы / перезагрузка: все живые корма возвращаются в лоток без списания.
    returnAll() {
      const list = this.live.slice();
      if (this.drag) this.releaseDrag(this.drag);
      for (const entry of list) this.discard(entry);
      this.live = [];
      this.stopLoop();
    }

    // --- указатель: чип из лотка, живой корм в комнате ---

    onPointerDown(event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (this.drag) return;
      this.clickGuard = false;
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;

      const liveNode = target.closest('.live-food');
      if (liveNode && this.layer && this.layer.contains(liveNode)) {
        const entry = this.live.find(item => item.node === liveNode);
        if (!entry || entry.eating) return;
        this.drag = {
          type: 'food',
          pointerId: event.pointerId,
          entry: entry,
          node: liveNode,
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          remaining: this.pauseTimer(entry)
        };
        try { liveNode.setPointerCapture(event.pointerId); } catch (error) { /* указатель мог уже уйти */ }
        return;
      }

      const chip = target.closest('.tray-item.food[data-food-id]');
      if (chip && this.section && this.section.contains(chip)) {
        this.drag = {
          type: 'chip',
          pointerId: event.pointerId,
          node: chip,
          foodId: chip.dataset.foodId,
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          ghost: null
        };
        try { chip.setPointerCapture(event.pointerId); } catch (error) { /* указатель мог уже уйти */ }
      }
    }

    onPointerMove(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        drag.moved = true;
        if (drag.type === 'food') {
          drag.entry.dragging = true;
          this.clearTimer(drag.entry);
          if (drag.entry.node) drag.entry.node.classList.add('is-dragging');
        } else {          drag.node.classList.add('is-source');
          const ghost = this.doc.createElement('div');
          ghost.className = 'base-drag-ghost';
          ghost.setAttribute('aria-hidden', 'true');
          ghost.innerHTML = Model.artHtml(this.shop.byId(drag.foodId), this.icon);
          (this.doc.body || this.section).append(ghost);
          drag.ghost = ghost;
        }
      }
      if (drag.type === 'food') {
        const rect = this.roomRect();
        const box = this.bounds();
        const entry = drag.entry;
        entry.x = clamp(event.clientX - rect.left, box.minX, box.maxX);
        entry.y = clamp(event.clientY - rect.top, box.minY, box.maxY);
        this.place(entry);
      } else if (drag.ghost) {
        drag.ghost.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)';
      }
    }

    onPointerUp(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        // Короткий тап: чип кормит через click, живой корм — через click слоя; таймер продолжаем.
        if (drag.type === 'food' && drag.entry && this.live.includes(drag.entry)) {
          this.schedule(drag.entry, drag.remaining);
        }
        this.releaseDrag(drag);
        return;
      }
      if (drag.type === 'food') {
        const entry = drag.entry;
        const heroId = this.heroUnder(event.clientX, event.clientY);
        entry.dragging = false;
        if (entry.node) entry.node.classList.remove('is-dragging');
        entry.targetHeroId = heroId || null;
        const box = this.bounds();
        entry.x = clamp(entry.x, box.minX, box.maxX);
        entry.y = clamp(entry.y, box.minY, box.maxY);
        this.place(entry);
        this.releaseDrag(drag);
        this.clickGuard = true;
        setTimeout(() => { this.clickGuard = false; }, 100);
        this.schedule(entry);   // таймер запускается снова с момента последнего отпускания
        this.startLoop();
      } else {
        const foodId = drag.foodId;
        const x = event.clientX;
        const y = event.clientY;
        this.releaseDrag(drag);
        this.clickGuard = true;
        setTimeout(() => { this.clickGuard = false; }, 100);
        this.throwAt(foodId, x, y);
      }
    }

    onPointerCancel(event) {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (drag.type === 'food' && drag.moved) {
        const entry = drag.entry;
        entry.dragging = false;
        if (entry.node) entry.node.classList.remove('is-dragging');
        const box = this.bounds();
        entry.x = clamp(entry.x, box.minX, box.maxX);
        entry.y = clamp(entry.y, box.minY, box.maxY);
        this.place(entry);
        this.schedule(entry);
        this.startLoop();
      } else if (drag.type === 'food' && drag.entry && this.live.includes(drag.entry)) {
        this.schedule(drag.entry, drag.remaining);
      }
      this.releaseDrag(drag);
    }

    releaseDrag(drag) {
      if (!drag) return;
      if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
      if (drag.type === 'chip' && drag.node) drag.node.classList.remove('is-source');
      if (drag.type === 'food' && drag.entry && drag.entry.node) drag.entry.node.classList.remove('is-dragging');
      const node = drag.type === 'food' && drag.entry ? drag.entry.node : drag.node;
      if (node && typeof node.releasePointerCapture === 'function') {
        try { node.releasePointerCapture(drag.pointerId); } catch (error) { /* указатель уже отпущен */ }
      }
      if (this.drag === drag) this.drag = null;
    }

    onLayerClick(event) {
      if (this.clickGuard) return;
      const node = event.target && event.target.closest ? event.target.closest('.live-food') : null;
      if (!node || !this.layer || !this.layer.contains(node)) return;
      if (this.base && typeof this.base.play === 'function') this.base.play('tap');
    }
  }

  root.ChessKombat = root.ChessKombat || {};
  root.ChessKombat.LiveFood = LiveFood;
  if (typeof module !== 'undefined') module.exports = { LiveFood: LiveFood };
})(globalThis);
