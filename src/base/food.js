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
  const EAT_TEXT = 'Вкусно! +1 совет.';
  const FULL_TEXT = 'Уже сыт сегодня.';
  const ALL_FULL_TEXT = 'Уже сыты сегодня.';
  const NO_FOOD_TEXT = 'Такой еды нет.';
  const PRAISE = Object.freeze(['Как вкусно!', 'Объедение!', 'Ням-ням!', 'Вкуснотища!', 'Пальчики оближешь!']);
  // Расширенные блюда (после MVP): свои механики и подписи.
  const PIZZA_TEXT = 'Спасибо за пиццу!';
  const MANDARIN_TEXT = 'Мандаринки разлетелись!';
  const CANDY_TEXT = 'Конфетный фейерверк!';
  const BAGUETTE_TEXT = 'Самая вкусная часть — моя!';
  const WINGS_TEXT = 'Ведёрко пустое!';
  const MEAL_DIMS = Object.freeze({
    pizza: Object.freeze({ w: 96, h: 81 }),
    mandarins: Object.freeze({ w: 82, h: 99 }),
    candy: Object.freeze({ w: 62, h: 114 }),
    baguette: Object.freeze({ w: 56, h: 108 }),
    wings: Object.freeze({ w: 78, h: 102 })
  });
  const MANDARIN_R = 9;
  const CANDY_R = 8;
  const PIZZA_SPLIT_MS = 170;
  const BAGUETTE_MS = 3000;
  const WINGS_RUN_MS = 470;
  const WINGS_EAT_MS = 900;
  const WINGS_BACK_MS = 520;
  const CANDY_COLORS = Object.freeze(['#ff5a47', '#ffc23c', '#2f8ff0', '#27b376', '#ff7eb0']);

  function pizzaWedges(count) {
    const out = [];
    const cx = 50;
    const cy = 50;
    const r = 76;
    const steps = 8;
    for (let i = 0; i < count; i++) {
      const a0 = (-90 + i * 360 / count) * Math.PI / 180;
      const a1 = (-90 + (i + 1) * 360 / count) * Math.PI / 180;
      const pts = ['50% 50%'];
      for (let s = 0; s <= steps; s++) {
        const a = a0 + (a1 - a0) * s / steps;
        pts.push((cx + r * Math.cos(a)).toFixed(2) + '% ' + (cy + r * Math.sin(a)).toFixed(2) + '%');
      }
      out.push('polygon(' + pts.join(', ') + ')');
    }
    return out;
  }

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
      this.bubbles = [];
      this.mealGen = 0;
      this.lastMeal = null;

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

    // Настоящий центр героя в комнате (без ограничения «над рядом героев») — для перелётов блюд.
    heroAnchor(heroId) {
      const cards = this.base && this.base.heroCards;
      const card = cards ? cards.get(Number(heroId)) : null;
      if (!card || !this.room || typeof card.getBoundingClientRect !== 'function') return null;
      const token = (typeof card.querySelector === 'function' && card.querySelector('.hero-token')) || card;
      const box = token.getBoundingClientRect();
      const room = this.roomRect();
      if (!box.width && !box.height) return null;
      return {
        x: box.left + box.width / 2 - room.left,
        y: box.top + box.height / 2 - room.top
      };
    }

    heroAnchors() {
      const out = [];
      const size = this.roomSize();
      for (let id = 1; id <= Model.HERO_COUNT; id++) {
        const point = this.heroAnchor(id);
        if (point) out.push({ id: id, x: point.x, y: point.y });
        else out.push({ id: id, x: size.width * id / (Model.HERO_COUNT + 1), y: size.height - 60 });
      }
      return out;
    }

    // Размер комнаты целиком (включая ряд героев) — для траекторий и толпы.
    roomSize() {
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
      if (!width || !height) {
        const box = this.bounds();
        width = width || box.maxX + HALF + 4;
        height = height || Math.max(box.maxY + HALF + 4, 360);
      }
      return { width: width, height: height };
    }

    mealArea() {
      const size = this.roomSize();
      return { minX: 10, maxX: Math.max(20, size.width - 10), minY: 10, maxY: Math.max(20, size.height - 10) };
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
      const w = entry.w || FOOD_SIZE;
      const h = entry.h || FOOD_SIZE;
      entry.node.style.transform = 'translate(' + (entry.x - w / 2) + 'px,' + (entry.y - h / 2) + 'px)';
    }

    makeMealNode(entry) {
      const doc = this.doc;
      const node = doc.createElement('div');
      node.className = 'live-food meal meal-' + entry.kind;
      node.dataset.foodId = entry.foodId;
      node.dataset.liveId = String(entry.id);
      node.setAttribute('aria-hidden', 'true');
      node.style.width = entry.w + 'px';
      node.style.height = entry.h + 'px';
      const body = doc.createElement('span');
      body.className = 'live-food-body meal-body';
      body.innerHTML = Model.artHtml(entry.item, this.icon);
      node.append(body);
      return node;
    }

    // --- подписи и пузырьки над героями ---

    bubble(heroId, text, cls) {
      if (!this.layer || !this.doc || !text) return null;
      const anchor = this.heroAnchor(heroId);
      if (!anchor) return null;
      const node = this.doc.createElement('div');
      node.className = 'meal-bubble' + (cls ? ' ' + cls : '');
      node.textContent = text;
      node.style.top = (anchor.y - 30) + 'px';
      this.layer.append(node);
      const size = this.roomSize();
      const half = Math.max(40, (typeof node.offsetWidth === 'number' ? node.offsetWidth : 0) / 2);
      const left = clamp(anchor.x, half + 6, Math.max(half + 6, size.width - half - 6));
      node.style.left = left + 'px';
      this.bubbles.push(node);
      const timer = setTimeout(() => this.removeBubble(node), 1600);
      node._timer = timer;
      return node;
    }

    bubbleLater(heroId, text, delay, cls) {
      const gen = this.mealGen;
      const placeholder = { _timer: 0, parentNode: null, _pending: true };
      placeholder._timer = setTimeout(() => {
        this.bubbles = this.bubbles.filter(entry => entry !== placeholder);
        if (gen !== this.mealGen) return;
        this.bubble(heroId, text, cls);
      }, Math.max(0, Number(delay) || 0));
      this.bubbles.push(placeholder);
      return placeholder._timer;
    }

    removeBubble(node) {
      if (!node) return;
      if (node._timer) clearTimeout(node._timer);
      if (node.parentNode) node.parentNode.removeChild(node);
      this.bubbles = this.bubbles.filter(entry => entry !== node);
    }

    clearBubbles() {
      for (const entry of this.bubbles.slice()) this.removeBubble(entry);
      this.bubbles = [];
    }

    later(entry, fn, ms) {
      const id = setTimeout(() => {
        if (entry.timers) entry.timers = entry.timers.filter(timer => timer !== id);
        if (this.live.includes(entry)) fn();
      }, Math.max(0, Number(ms) || 0));
      if (!Array.isArray(entry.timers)) entry.timers = [];
      entry.timers.push(id);
      return id;
    }

    reactHero(heroId) {
      if (!this.base) return;
      const card = this.base.heroCards && this.base.heroCards.get(Number(heroId));
      if (!card) return;
      this.base.flash(card, ['react-jump']);
      this.base.flash(card.querySelector('.hero-token'), ['is-lit']);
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
      const px = clamp(Number.isFinite(Number(x)) ? Number(x) : box.width / 2, box.minX, box.maxX);
      const py = clamp(Number.isFinite(Number(y)) ? Number(y) : box.height / 2, box.minY, box.maxY);
      const kind = Model.foodKind(item);
      if (kind !== 'base') return this.spawnMeal(item, kind, px, py);

      const entry = {
        id: ++this.seq,
        foodId: foodId,
        item: item,
        x: px,
        y: py,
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

    // Расширенное блюдо: своя механика вместо гуляющего живого корма.
    spawnMeal(item, kind, x, y) {
      const dims = MEAL_DIMS[kind] || { w: FOOD_SIZE, h: FOOD_SIZE };
      const entry = {
        id: ++this.seq,
        foodId: item.id,
        item: item,
        kind: kind,
        x: x,
        y: y,
        w: dims.w,
        h: dims.h,
        vx: 0,
        vy: 0,
        turn: 0,
        targetHeroId: null,
        dragging: false,
        eating: true,
        special: true,
        eatTimer: null,
        flightTimer: null,
        timers: [],
        parts: [],
        raf: 0,
        cleanup: null,
        node: null
      };

      const pushed = Model.addLiveFood(this.live, entry, Model.LIVE_FOOD_MAX);
      if (pushed.evicted) this.discard(pushed.evicted);
      this.live = pushed.list;

      entry.node = this.makeMealNode(entry);
      this.layer.append(entry.node);
      this.place(entry);
      this.startMeal(entry);
      return entry;
    }

    addPart(entry, node) {
      if (!entry || !node) return node;
      if (!Array.isArray(entry.parts)) entry.parts = [];
      entry.parts.push(node);
      if (this.layer) this.layer.append(node);
      return node;
    }

    placePart(part, r) {
      if (!part || !part.node) return;
      const angle = part.angle ? ' rotate(' + part.angle.toFixed(1) + 'deg)' : '';
      part.node.style.transform = 'translate(' + (part.x - r) + 'px,' + (part.y - r) + 'px)' + angle;
    }

    // --- расширенные блюда: механики ---

    startMeal(entry) {
      const profile = this.profile();
      const day = Model.today(this.now());
      const hungry = profile ? Model.hungryHeroes(profile, day) : [];
      if (!hungry.length) {
        this.returnEntry(entry);
        this.say(ALL_FULL_TEXT, 'blocked');
        return;
      }
      if (entry.kind === 'pizza') this.startPizza(entry, hungry);
      else if (entry.kind === 'mandarins') this.startMandarins(entry, hungry);
      else if (entry.kind === 'candy') this.startCandy(entry, hungry);
      else if (entry.kind === 'baguette') this.startBaguette(entry, hungry);
      else if (entry.kind === 'wings') this.startWings(entry, hungry);
      else this.returnEntry(entry);
    }

    applyMeal(entry, heroIds, note, options) {
      const opts = options || {};
      const profile = this.profile();
      if (!profile) return { ok: false, code: 'no-profile', reason: 'Нет профиля.', fed: [], full: [], served: 0 };
      const day = Model.today(this.now());
      const result = Model.shareMeal(profile, entry.foodId, heroIds, day);
      const summary = {
        foodId: entry.foodId,
        kind: entry.kind,
        served: result.fed.slice(),
        full: result.full.slice(),
        note: result.ok ? (note || '') : result.reason
      };
      if (opts.counts) summary.counts = Object.assign({}, opts.counts);
      if (opts.points) summary.points = opts.points;
      this.lastMeal = summary;
      if (!result.ok) {
        this.say(result.reason, 'blocked');
        return result;
      }
      if (this.store && typeof this.store.update === 'function') this.store.update(result.profile);
      if (this.base) {
        this.base.play('purchase');
        const flash = opts.flash !== false;
        for (const id of result.fed) {
          if (flash) this.reactHero(id);
          if (typeof this.base.emit === 'function') this.base.emit('fed', { heroId: id });
        }
        if (note) this.base.note(note);
        if (typeof this.base.emit === 'function') {
          this.base.emit('mealServed', {
            foodId: entry.foodId, kind: entry.kind, heroIds: result.fed.slice(),
            full: result.full.slice(), counts: summary.counts || null
          });
        }
      }
      if (this.base && this.base.selectedFood === entry.foodId && !this.liveMatching(entry.foodId)) {
        this.base.selectedFood = null;
      }
      return result;
    }

    finishMeal(entry, heroIds, note, options) {
      const opts = options || {};
      const result = this.applyMeal(entry, heroIds, note, opts);
      this.removeEntry(entry);
      if (!result.ok) return result;
      const fed = result.fed;
      if (opts.counts) {
        fed.forEach((id, index) => {
          const count = Number(opts.counts[id]) || 0;
          if (count > 0) this.bubbleLater(id, '+' + count, 80 + index * 110, 'is-count');
        });
      }
      if (Array.isArray(opts.bubbles)) {
        for (const item of opts.bubbles) {
          if (!item || !item.heroId || fed.indexOf(Number(item.heroId)) < 0) continue;
          this.bubbleLater(Number(item.heroId), item.text, item.delay || 0, item.cls || '');
        }
      }
      return result;
    }

    // Пицца: целая пицца на миг появляется и разлетается кусками каждому голодному герою
    // вразнобой; последний поймавший благодарит за вкусную пиццу.
    startPizza(entry, hungry) {
      const anchors = this.heroAnchors();
      const targets = [];
      for (const id of hungry) {
        const point = anchors.find(anchor => anchor.id === id);
        if (point) targets.push({ id: id, x: point.x, y: point.y });
      }
      if (!targets.length) { this.returnEntry(entry); return; }
      if (entry.node) entry.node.classList.add('is-whole');
      this.later(entry, () => {
        if (!this.live.includes(entry)) return;
        const originX = entry.x;
        const originY = entry.y;
        const W = entry.w;
        const H = entry.h;
        if (entry.node && entry.node.parentNode) entry.node.parentNode.removeChild(entry.node);
        entry.node = null;
        const wedges = pizzaWedges(Math.max(1, targets.length));
        const delays = [150, 0, 240, 80, 200];
        const durations = [430, 500, 460, 540, 400];
        const art = Model.artHtml(entry.item, this.icon);
        const slices = [];
        let lastIndex = 0;
        let lastArrival = -1;
        for (let i = 0; i < targets.length; i++) {
          const delay = delays[i % delays.length];
          const duration = durations[i % durations.length];
          if (delay + duration > lastArrival) { lastArrival = delay + duration; lastIndex = i; }
          const node = this.doc.createElement('div');
          node.className = 'meal-slice';
          node.style.width = W + 'px';
          node.style.height = H + 'px';
          node.style.clipPath = wedges[i];
          node.innerHTML = art;
          this.addPart(entry, node);
          slices.push({ node: node, delay: delay, duration: duration, target: targets[i] });
        }
        const thankerId = targets[lastIndex].id;
        let remaining = slices.length;
        const arrived = () => {
          if (!this.live.includes(entry)) return;
          remaining -= 1;
          if (remaining > 0) return;
          this.finishMeal(entry, targets.map(target => target.id), PIZZA_TEXT, {
            flash: false,
            bubbles: [{ heroId: thankerId, text: PIZZA_TEXT, cls: 'is-say', delay: 60 }]
          });
        };
        for (let i = 0; i < slices.length; i++) {
          const slice = slices[i];
          const target = slice.target;
          const startT = 'translate(' + (originX - W / 2) + 'px,' + (originY - H / 2) + 'px) rotate(0deg) scale(1)';
          const midT = 'translate(' + ((originX + target.x) / 2 - W / 2) + 'px,' + ((originY + target.y) / 2 - H / 2 - 34) + 'px) rotate(' + (i % 2 ? 120 : -120) + 'deg) scale(1.04)';
          const endT = 'translate(' + (target.x - W / 2) + 'px,' + (target.y - H / 2) + 'px) rotate(' + (i % 2 ? 260 : -240) + 'deg) scale(.7)';
          slice.node.style.transform = startT;
          const onArrive = () => {
            if (!this.live.includes(entry)) return;
            if (slice.node && slice.node.parentNode) slice.node.parentNode.removeChild(slice.node);
            this.reactHero(target.id);
            arrived();
          };
          if (typeof slice.node.animate === 'function') {
            const animation = slice.node.animate([
              { transform: startT },
              { transform: midT, offset: 0.55 },
              { transform: endT }
            ], { duration: slice.duration, delay: slice.delay, easing: 'cubic-bezier(.25,.6,.35,1)', fill: 'both' });
            animation.onfinish = onArrive;
          } else {
            this.later(entry, onArrive, slice.delay + slice.duration);
          }
        }
      }, PIZZA_SPLIT_MS);
    }

    // Общий полёт частиц (мандаринки, конфеты): rAF-физика с отражением от стен и полом.
    runParticles(entry, parts, area, physics, maxMs, onDone) {
      const view = this.doc && this.doc.defaultView;
      const simulate = (steps) => {
        for (let s = 0; s < steps; s++) {
          for (const part of parts) {
            if (part.rest) continue;
            Model.stepBallistic(part, 1 / 60, area, physics);
            part.angle = (part.angle || 0) + (part.spin || 0) / 60;
          }
        }
        for (const part of parts) this.placePart(part, part.r);
      };
      if (!view || typeof view.requestAnimationFrame !== 'function') {
        simulate(150);
        onDone();
        return;
      }
      let last = 0;
      let start = 0;
      const frame = ts => {
        if (!this.live.includes(entry)) return;
        const now = typeof ts === 'number' ? ts : (last + 16);
        if (!start) start = now;
        const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0.016;
        last = now;
        let resting = 0;
        for (const part of parts) {
          if (part.rest) { resting += 1; continue; }
          Model.stepBallistic(part, dt, area, physics);
          part.angle = (part.angle || 0) + (part.spin || 0) * dt;
          this.placePart(part, part.r);
          if (part.rest) resting += 1;
        }
        if (resting >= parts.length || now - start > maxMs) {
          entry.raf = 0;
          onDone();
          return;
        }
        entry.raf = view.requestAnimationFrame(frame);
      };
      entry.raf = view.requestAnimationFrame(frame);
    }

    flyPartsToHeroes(entry, parts, anchors, hungry, onDone) {
      const served = {};
      let remaining = parts.length;
      if (!remaining) { onDone(); return; }
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const heroId = Model.nearestHero(part, anchors, hungry);
        if (heroId) served[heroId] = (served[heroId] || 0) + 1;
        const anchor = anchors.find(entryPoint => entryPoint.id === heroId) || { x: part.x, y: part.y };
        const fromT = 'translate(' + (part.x - part.r) + 'px,' + (part.y - part.r) + 'px)' + (part.angle ? ' rotate(' + part.angle.toFixed(1) + 'deg)' : '');
        const toT = 'translate(' + (anchor.x - part.r) + 'px,' + (anchor.y - part.r) + 'px) scale(.4)';
        const done = () => {
          if (!this.live.includes(entry)) return;
          if (part.node && part.node.parentNode) part.node.parentNode.removeChild(part.node);
          remaining -= 1;
          if (remaining <= 0) onDone(served);
        };
        if (part.node && typeof part.node.animate === 'function') {
          const animation = part.node.animate([
            { transform: fromT },
            { transform: toT }
          ], { duration: 260, delay: i * 18, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' });
          animation.onfinish = done;
        } else {
          this.later(entry, done, 260 + i * 18);
        }
      }
    }

    // Ведро мандаринок: где отпустили — там высыпается 12–15 мандаринок, они разлетаются
    // и достаются ближайшим к месту приземления героям (кому-то много, кому-то мало).
    startMandarins(entry, hungry) {
      const count = Model.mandarinCount(this.random);
      const area = this.mealArea();
      const anchors = this.heroAnchors();
      if (entry.node) entry.node.classList.add('is-tipping');
      const originX = entry.x;
      const originY = Math.max(area.minY + MANDARIN_R, entry.y - entry.h * 0.18);
      const parts = [];
      for (let i = 0; i < count; i++) {
        const node = this.doc.createElement('span');
        node.className = 'meal-mandarin';
        node.dataset.tone = String(i % 3);
        this.addPart(entry, node);
        const spread = (this.random() - 0.5) * 2;
        const part = {
          node: node, r: MANDARIN_R,
          x: originX + (this.random() - 0.5) * 26,
          y: originY + (this.random() - 0.5) * 8,
          vx: spread * (150 + this.random() * 190),
          vy: -(170 + this.random() * 230),
          angle: 0, spin: (this.random() - 0.5) * 240,
          bounced: false, rest: false
        };
        this.placePart(part, part.r);
        parts.push(part);
      }
      this.later(entry, () => { if (entry.node) entry.node.classList.add('is-spilled'); }, 360);
      this.runParticles(entry, parts, area, { gravity: 1150, wallRest: 0.55, floorRest: 0.25 }, 2600, () => {
        if (!this.live.includes(entry)) return;
        const points = parts.map(part => ({ x: Math.round(part.x), y: Math.round(part.y), bounced: !!part.bounced }));
        const counts = Model.assignMeal(points, anchors, hungry);
        const served = Object.keys(counts).map(Number).filter(id => counts[id] > 0);
        if (!served.length) { this.returnEntry(entry); this.say(ALL_FULL_TEXT, 'blocked'); return; }
        this.flyPartsToHeroes(entry, parts, anchors, hungry, () => {
          this.finishMeal(entry, served, MANDARIN_TEXT, { counts: counts, points: points });
        });
      });
    }

    // Конфетный фейерверк: 9 конфет взлетают из точки по баллистическим траекториям,
    // отражаются от стен и достаются тем, к кому приземлились ближе всего.
    startCandy(entry, hungry) {
      const count = Model.CANDY_COUNT;
      const area = this.mealArea();
      const anchors = this.heroAnchors();
      if (entry.node) entry.node.classList.add('is-popping');
      const originX = entry.x;
      const originY = Math.max(area.minY + CANDY_R, entry.y - entry.h * 0.28);
      const parts = [];
      for (let i = 0; i < count; i++) {
        const node = this.doc.createElement('span');
        node.className = 'meal-candy';
        node.dataset.tone = String(i % CANDY_COLORS.length);
        node.style.setProperty('--candy', CANDY_COLORS[i % CANDY_COLORS.length]);
        this.addPart(entry, node);
        const dir = i % 2 === 0 ? -1 : 1;
        const part = {
          node: node, r: CANDY_R,
          x: originX + (dir * (2 + this.random() * 6)),
          y: originY + (this.random() - 0.5) * 6,
          vx: dir * (220 + this.random() * 300),
          vy: -(280 + this.random() * 260),
          angle: 0, spin: dir * (160 + this.random() * 240),
          bounced: false, rest: false
        };
        this.placePart(part, part.r);
        parts.push(part);
      }
      this.later(entry, () => { if (entry.node) entry.node.classList.add('is-spilled'); }, 320);
      this.runParticles(entry, parts, area, { gravity: 1250, wallRest: 0.65, floorRest: 0.35 }, 3200, () => {
        if (!this.live.includes(entry)) return;
        const points = parts.map(part => ({ x: Math.round(part.x), y: Math.round(part.y), bounced: !!part.bounced, wall: !!part.wall }));
        const counts = Model.assignMeal(points, anchors, hungry);
        const served = Object.keys(counts).map(Number).filter(id => counts[id] > 0);
        if (!served.length) { this.returnEntry(entry); this.say(ALL_FULL_TEXT, 'blocked'); return; }
        this.flyPartsToHeroes(entry, parts, anchors, hungry, () => {
          this.finishMeal(entry, served, CANDY_TEXT, { counts: counts, points: points });
        });
      });
    }

    // Французский батон: пролетает горизонтально, каждый герой откусывает,
    // а последний говорит, что самая вкусная часть досталась ему.
    startBaguette(entry, hungry) {
      const area = this.mealArea();
      const anchors = this.heroAnchors().slice().sort((a, b) => a.x - b.x);
      const targets = anchors.filter(anchor => hungry.indexOf(anchor.id) >= 0);
      if (!targets.length) { this.returnEntry(entry); return; }
      const height = targets.reduce((sum, anchor) => sum + anchor.y, 0) / targets.length - 6;
      const startX = area.minX - entry.w;
      const endX = area.maxX + entry.h;
      const W = entry.w;
      const H = entry.h;
      let bites = 0;
      let next = 0;
      let elapsed = 0;
      let last = 0;
      let node = entry.node;
      const applyTransform = (x) => {
        if (!node) return;
        const fraction = Math.max(0.24, 1 - (bites / targets.length) * 0.76);
        node.style.transform = 'translate(' + (x - W / 2) + 'px,' + (height - H / 2) + 'px) rotate(-90deg) scaleY(' + fraction.toFixed(3) + ')';
      };
      applyTransform(startX);
      const biteAt = (x) => {
        while (next < targets.length && x >= targets[next].x - 10) {
          const target = targets[next];
          bites += 1;
          next += 1;
          this.reactHero(target.id);
        }
      };
      const finish = () => {
        if (!this.live.includes(entry)) return;
        while (next < targets.length) { this.reactHero(targets[next].id); next += 1; }
        if (node && node.parentNode) node.parentNode.removeChild(node);
        entry.node = null;
        const lastHero = targets[targets.length - 1].id;
        this.finishMeal(entry, targets.map(target => target.id), BAGUETTE_TEXT, {
          flash: false,
          bubbles: [{ heroId: lastHero, text: BAGUETTE_TEXT, cls: 'is-say', delay: 60 }]
        });
      };
      const view = this.doc && this.doc.defaultView;
      if (!view || typeof view.requestAnimationFrame !== 'function') {
        finish();
        return;
      }
      const frame = ts => {
        if (!this.live.includes(entry)) return;
        const now = typeof ts === 'number' ? ts : (last + 16);
        const dt = last ? Math.max(0, Math.min(0.05, (now - last) / 1000)) : 0.016;
        last = now;
        elapsed = Math.min(1, elapsed + (dt * 1000) / BAGUETTE_MS);
        const x = startX + (endX - startX) * elapsed;
        biteAt(x);
        applyTransform(x);
        if (elapsed >= 1 || x >= endX) { finish(); return; }
        entry.raf = view.requestAnimationFrame(frame);
      };
      entry.raf = view.requestAnimationFrame(frame);
    }

    // Ведро куриных крылышек: куда поставили — туда все герои сбегаются толпой,
    // едят, разбегаются обратно, а ведро остаётся пустым.
    startWings(entry, hungry) {
      const size = this.roomSize();
      const area = this.mealArea();
      const anchors = this.heroAnchors();
      const bucketX = entry.x;
      const bucketY = entry.y;
      const radius = 58;
      const moves = [];
      const cards = this.base && this.base.heroCards ? this.base.heroCards : null;
      if (cards) {
        for (let i = 0; i < anchors.length; i++) {
          const anchor = anchors[i];
          const card = cards.get(anchor.id);
          const token = card && typeof card.querySelector === 'function' ? card.querySelector('.hero-token') : null;
          if (!token) continue;
          const saved = { token: token, transform: token.style.transform, transition: token.style.transition, zIndex: token.style.zIndex };
          moves.push(saved);
          const angle = (90 + i * 72) * Math.PI / 180;
          const targetX = clamp(bucketX + Math.cos(angle) * radius, area.minX + 16, area.maxX - 16);
          const targetY = clamp(bucketY + Math.sin(angle) * radius * 0.8, area.minY + 16, area.maxY - 16);
          const dx = targetX - anchor.x;
          const dy = targetY - anchor.y;
          saved.token.style.transition = 'transform ' + WINGS_RUN_MS + 'ms cubic-bezier(.3,.75,.35,1) ' + (i * 35) + 'ms';
          saved.token.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
        }
      }
      entry.cleanup = () => {
        for (const saved of moves) {
          if (!saved.token) continue;
          saved.token.style.transform = saved.transform || '';
          saved.token.style.transition = saved.transition || '';
          saved.token.style.zIndex = saved.zIndex || '';
        }
        moves.length = 0;
      };
      if (entry.node) entry.node.classList.add('is-arriving');
      this.later(entry, () => {
        if (!this.live.includes(entry)) return;
        if (entry.node) entry.node.classList.add('is-munching');
        for (const anchor of anchors) this.reactHero(anchor.id);
      }, WINGS_RUN_MS + 40);
      this.later(entry, () => {
        if (!this.live.includes(entry)) return;
        this.applyMeal(entry, hungry, '', { flash: false });
        if (entry.node) {
          entry.node.classList.remove('is-munching');
          entry.node.classList.add('is-empty');
        }
        for (const saved of moves) {
          if (!saved.token) continue;
          saved.token.style.transition = 'transform ' + WINGS_BACK_MS + 'ms cubic-bezier(.3,.7,.4,1)';
          saved.token.style.transform = '';
        }
        this.bubble(anchors[0] ? anchors[0].id : 1, 'Вкусные крылышки!', 'is-say');
      }, WINGS_RUN_MS + WINGS_EAT_MS);
      this.later(entry, () => {
        if (!this.live.includes(entry)) return;
        if (this.base) this.base.note(WINGS_TEXT);
        if (this.lastMeal && this.lastMeal.kind === 'wings') this.lastMeal.note = WINGS_TEXT;
        this.removeEntry(entry);
      }, WINGS_RUN_MS + WINGS_EAT_MS + WINGS_BACK_MS + 300);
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
      const item = this.shop.byId(foodId);
      if (item && item.cat === 'food' && Model.foodKind(item) !== 'base') {
        if (Model.ownedCount(profile.owned, foodId) <= 0) {
          this.say(NO_FOOD_TEXT, 'blocked');
          return { ok: false, code: 'no-food', reason: NO_FOOD_TEXT };
        }
        const anchor = this.heroAnchor(hero) || { x: this.roomSize().width / 2, y: this.roomSize().height / 2 };
        const entry = this.spawn(foodId, anchor.x, anchor.y);
        if (!entry) {
          this.say(NO_FOOD_TEXT, 'blocked');
          return { ok: false, code: 'no-food', reason: NO_FOOD_TEXT };
        }
        return { ok: true, heroId: hero, code: '', reason: '' };
      }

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
      if (Array.isArray(entry.timers)) {
        for (const id of entry.timers) clearTimeout(id);
        entry.timers = [];
      }
      if (entry.raf) {
        const view = this.doc && this.doc.defaultView;
        if (view && typeof view.cancelAnimationFrame === 'function') {
          try { view.cancelAnimationFrame(entry.raf); } catch (error) { /* кадр уже прошёл */ }
        }
        entry.raf = 0;
      }
      if (typeof entry.cleanup === 'function') {
        try { entry.cleanup(); } catch (error) { /* уже убрано */ }
        entry.cleanup = null;
      }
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
        this.bubble(result.heroId, PRAISE[(result.heroId - 1) % PRAISE.length], 'is-say');
      }
    }

    // --- убрать из комнаты ---

    discard(entry) {
      if (!entry) return;
      this.clearTimers(entry);
      if (Array.isArray(entry.parts)) {
        for (const part of entry.parts) {
          const node = part && part.node ? part.node : part;
          if (node && node.parentNode) node.parentNode.removeChild(node);
        }
        entry.parts = [];
      }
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
      this.mealGen += 1;
      this.clearBubbles();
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
